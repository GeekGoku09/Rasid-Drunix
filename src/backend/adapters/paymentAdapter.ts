import { sha256Hex } from '../../../chaincode/src/isoCrypto.ts';

export type PaymentRail = 'UPI' | 'IMPS';

export type PaymentLegType =
  | 'SELLER_PAYOUT'
  | 'BUYER_COLLECTION'
  | 'LENDER_SETTLEMENT'
  | 'CHILD_SUPPLIER_SETTLEMENT'
  | 'SELLER_REMAINDER';

export interface PaymentRequest {
  idempotencyKey: string;
  tokenId: string;
  legType: PaymentLegType;
  payerVpa: string;
  payeeVpa: string;
  amountPaise: number;
  rail: PaymentRail;
  narration: string;
}

export interface CollectionVerifyRequest {
  idempotencyKey: string;
  tokenId: string;
  payerVpa: string;
  payeeVpa: string;
  amountPaise: number;
  rail: PaymentRail;
  clientProvidedUtr?: string;
}

export interface PaymentReceipt {
  utr: string;
  idempotencyKey: string;
  tokenId: string;
  legType: PaymentLegType;
  payerVpa: string;
  payeeVpa: string;
  amountPaise: number;
  rail: PaymentRail;
  adapterName: string;
  status: 'SUCCESS';
  latencyMs: number;
  retryCount: number;
  settledAt: string;
  isMock: boolean;
}

export interface UtrReconciliationRecord {
  utr: string;
  idempotencyKey: string;
  amountPaise: number;
  payerVpa: string;
  payeeVpa: string;
  rail: PaymentRail;
  reconciled: boolean;
  settledAt: string;
  adapterName: string;
}

export interface PaymentAdapter {
  readonly name: string;
  readonly isMock: boolean;
  disbursePayout(req: PaymentRequest): Promise<PaymentReceipt>;
  verifyCollection(req: CollectionVerifyRequest): Promise<PaymentReceipt>;
  reconcileByUtr(utr: string): Promise<UtrReconciliationRecord | null>;
}

/**
 * Default Swappable Adapter: MockUpiAdapter
 * Generates realistic NPCI UPI/IMPS UTR references, simulates network latency,
 * enforces idempotency keys, supports UTR reconciliation, and can simulate transient
 * bank switch timeouts to exercise Orchestrator exponential-backoff retries.
 */
export class MockUpiAdapter implements PaymentAdapter {
  public readonly name = 'MockUpiAdapter (Simulated NPCI UPI 2.0 / IMPS Switch)';
  public readonly isMock = true;

  private idempotencyStore = new Map<string, PaymentReceipt>();
  private utrLedger = new Map<string, UtrReconciliationRecord>();
  private transientFailuresRemaining = 0;
  private simulatedLatencyMs: number;

  constructor(options?: { simulatedLatencyMs?: number }) {
    this.simulatedLatencyMs = options?.simulatedLatencyMs ?? 35;
  }

  /**
   * Arms N transient NPCI switch timeouts on upcoming non-cached requests
   * so tests and live demos can verify retry-with-backoff resilience.
   */
  public armTransientFailures(count = 1): void {
    this.transientFailuresRemaining = count;
  }

  public getIdempotencyRecords(): PaymentReceipt[] {
    return Array.from(this.idempotencyStore.values()).sort((a, b) =>
      b.settledAt.localeCompare(a.settledAt)
    );
  }

  public clear(): void {
    this.idempotencyStore.clear();
    this.utrLedger.clear();
    this.transientFailuresRemaining = 0;
  }

  public exportSnapshot(): {
    idempotencyRecords: PaymentReceipt[];
    utrRecords: UtrReconciliationRecord[];
    transientFailuresRemaining: number;
  } {
    return {
      idempotencyRecords: Array.from(this.idempotencyStore.values()),
      utrRecords: Array.from(this.utrLedger.values()),
      transientFailuresRemaining: this.transientFailuresRemaining,
    };
  }

  public importSnapshot(snapshot: {
    idempotencyRecords: PaymentReceipt[];
    utrRecords: UtrReconciliationRecord[];
    transientFailuresRemaining: number;
  }): void {
    this.clear();
    for (const rec of snapshot.idempotencyRecords) {
      this.idempotencyStore.set(rec.idempotencyKey, rec);
    }
    for (const utrRec of snapshot.utrRecords) {
      this.utrLedger.set(utrRec.utr, utrRec);
    }
    this.transientFailuresRemaining = snapshot.transientFailuresRemaining ?? 0;
  }

  private async delay(ms: number): Promise<void> {
    if (ms <= 0) return;
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  private generateUtr(rail: PaymentRail, seed: string): string {
    const hash = sha256Hex(seed);
    const numericDigits = BigInt(`0x${hash.slice(0, 12)}`)
      .toString()
      .padStart(12, '0')
      .slice(0, 12);
    return `${rail}${numericDigits}`;
  }

  public async disbursePayout(req: PaymentRequest): Promise<PaymentReceipt> {
    const existing = this.idempotencyStore.get(req.idempotencyKey);
    if (existing) {
      return existing;
    }

    const start = Date.now();
    await this.delay(this.simulatedLatencyMs);

    if (this.transientFailuresRemaining > 0) {
      this.transientFailuresRemaining -= 1;
      throw new Error(
        `NPCI_SWITCH_TIMEOUT (U28): Transient PSP bank timeout on ${req.rail} leg ${req.legType} [key=${req.idempotencyKey}]`
      );
    }

    const settledAt = new Date().toISOString();
    const utr = this.generateUtr(req.rail, `${req.idempotencyKey}:${req.amountPaise}:${settledAt}`);
    const latencyMs = Math.max(12, Date.now() - start);

    const receipt: PaymentReceipt = {
      utr,
      idempotencyKey: req.idempotencyKey,
      tokenId: req.tokenId,
      legType: req.legType,
      payerVpa: req.payerVpa,
      payeeVpa: req.payeeVpa,
      amountPaise: req.amountPaise,
      rail: req.rail,
      adapterName: 'MockUpiAdapter',
      status: 'SUCCESS',
      latencyMs,
      retryCount: 0,
      settledAt,
      isMock: true,
    };

    this.idempotencyStore.set(req.idempotencyKey, receipt);
    this.utrLedger.set(utr, {
      utr,
      idempotencyKey: req.idempotencyKey,
      amountPaise: req.amountPaise,
      payerVpa: req.payerVpa,
      payeeVpa: req.payeeVpa,
      rail: req.rail,
      reconciled: true,
      settledAt,
      adapterName: 'MockUpiAdapter',
    });

    return receipt;
  }

  public async verifyCollection(req: CollectionVerifyRequest): Promise<PaymentReceipt> {
    const existing = this.idempotencyStore.get(req.idempotencyKey);
    if (existing) {
      return existing;
    }

    const start = Date.now();
    await this.delay(this.simulatedLatencyMs);

    if (this.transientFailuresRemaining > 0) {
      this.transientFailuresRemaining -= 1;
      throw new Error(
        `NPCI_COLLECT_TIMEOUT (U69): Transient collect verification failure [key=${req.idempotencyKey}]`
      );
    }

    const settledAt = new Date().toISOString();
    const utr =
      req.clientProvidedUtr && req.clientProvidedUtr.trim().length >= 6
        ? req.clientProvidedUtr.trim().toUpperCase()
        : this.generateUtr(req.rail, `COLLECT:${req.idempotencyKey}:${req.amountPaise}`);
    const latencyMs = Math.max(10, Date.now() - start);

    const receipt: PaymentReceipt = {
      utr,
      idempotencyKey: req.idempotencyKey,
      tokenId: req.tokenId,
      legType: 'BUYER_COLLECTION',
      payerVpa: req.payerVpa,
      payeeVpa: req.payeeVpa,
      amountPaise: req.amountPaise,
      rail: req.rail,
      adapterName: 'MockUpiAdapter',
      status: 'SUCCESS',
      latencyMs,
      retryCount: 0,
      settledAt,
      isMock: true,
    };

    this.idempotencyStore.set(req.idempotencyKey, receipt);
    this.utrLedger.set(utr, {
      utr,
      idempotencyKey: req.idempotencyKey,
      amountPaise: req.amountPaise,
      payerVpa: req.payerVpa,
      payeeVpa: req.payeeVpa,
      rail: req.rail,
      reconciled: true,
      settledAt,
      adapterName: 'MockUpiAdapter',
    });

    return receipt;
  }

  public async reconcileByUtr(utr: string): Promise<UtrReconciliationRecord | null> {
    return this.utrLedger.get(utr.trim().toUpperCase()) ?? this.utrLedger.get(utr.trim()) ?? null;
  }
}

/**
 * Stub Adapter: NpciSandboxAdapter
 * Ready to connect to NPCI API Setu / UPI 2.0 Sandbox (`ReqPay`, `ReqChkTxn`) once
 * partner PSP certificates and JWS signing keys are provisioned.
 */
export class NpciSandboxAdapter implements PaymentAdapter {
  public readonly name = 'NpciSandboxAdapter (NPCI UPI 2.0 / IMPS Partner API Stub)';
  public readonly isMock = false;

  private readonly endpointUrl: string;
  private readonly pspOrgId: string;

  constructor(options?: { endpointUrl?: string; pspOrgId?: string }) {
    const env = typeof process !== 'undefined' && process.env ? process.env : {};
    this.endpointUrl = options?.endpointUrl ?? env.NPCI_SANDBOX_URL ?? 'https://sandbox.npci.org.in/upi/v2.0';
    this.pspOrgId = options?.pspOrgId ?? env.NPCI_PSP_ORG_ID ?? 'UNCONFIGURED_PSP_ORG';
  }

  public async disbursePayout(req: PaymentRequest): Promise<PaymentReceipt> {
    throw new Error(
      `NPCI_SANDBOX_CREDENTIALS_REQUIRED: NpciSandboxAdapter (${this.endpointUrl}, org=${this.pspOrgId}) is a stub awaiting NPCI mTLS + JWS keys. Switch adapter to MockUpiAdapter for demo execution. [idempotencyKey=${req.idempotencyKey}]`
    );
  }

  public async verifyCollection(req: CollectionVerifyRequest): Promise<PaymentReceipt> {
    throw new Error(
      `NPCI_SANDBOX_CREDENTIALS_REQUIRED: NpciSandboxAdapter cannot verify ReqChkTxn without NPCI Partner API credentials. [idempotencyKey=${req.idempotencyKey}]`
    );
  }

  public async reconcileByUtr(_utr: string): Promise<UtrReconciliationRecord | null> {
    throw new Error('NPCI_SANDBOX_CREDENTIALS_REQUIRED: Cannot reconcile UTR without live NPCI sandbox access');
  }
}

/**
 * Executes a payment operation with idempotency key preservation, exponential backoff retries,
 * and automatic UTR reconciliation check.
 */
export async function executeWithRetryAndReconcile(
  adapter: PaymentAdapter,
  operation: () => Promise<PaymentReceipt>,
  options?: { maxRetries?: number; baseDelayMs?: number }
): Promise<PaymentReceipt> {
  const maxRetries = options?.maxRetries ?? 3;
  const baseDelayMs = options?.baseDelayMs ?? 30;

  let attempt = 0;
  let lastError: Error | null = null;

  while (attempt <= maxRetries) {
    try {
      const receipt = await operation();
      receipt.retryCount = attempt;

      // Reconcile by UTR immediately
      const reconciliation = await adapter.reconcileByUtr(receipt.utr);
      if (!reconciliation || !reconciliation.reconciled || reconciliation.amountPaise !== receipt.amountPaise) {
        throw new Error(`UTR_RECONCILIATION_MISMATCH: UTR ${receipt.utr} failed ledger verification`);
      }

      return receipt;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      attempt += 1;
      if (attempt > maxRetries) {
        break;
      }
      const backoffMs = baseDelayMs * Math.pow(2, attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
    }
  }

  throw new Error(
    `PAYMENT_EXECUTION_FAILED_AFTER_${maxRetries}_RETRIES: ${lastError?.message ?? 'Unknown error'}`
  );
}
