import { DrunixLedgerState } from '../../chaincode/src/fabricShim.ts';
import { utf8ToBytes } from '../../chaincode/src/isoCrypto.ts';
import { ReceivableTokenContract } from '../../chaincode/src/receivableToken.ts';
import {
  ArbitrationOutcome,
  LedgerEventRecord,
  LenderReputationProfile,
  OrgMsp,
  ReceivableTokenPrivate,
  ReceivableTokenPublic,
  TokenStatus,
  WaterfallSettlement,
} from '../../chaincode/src/types.ts';
import {
  EInvoiceDocumentInput,
  EInvoiceVerifier,
  MockEInvoiceVerifier,
} from './adapters/eInvoiceVerifier.ts';
import {
  MockUpiAdapter,
  NpciSandboxAdapter,
  PaymentAdapter,
  PaymentRail,
  PaymentReceipt,
  executeWithRetryAndReconcile,
} from './adapters/paymentAdapter.ts';
import { OffChainEInvoiceRecord, OffChainStore } from './offChainStore.ts';

export type RoleView = 'SELLER' | 'BUYER' | 'LENDER_1' | 'LENDER_2' | 'OPERATOR' | 'ARBITRATOR';

export interface RoleScopedInvoiceDTO {
  publicState: ReceivableTokenPublic;
  privateDetails: ReceivableTokenPrivate | null;
  offChainDocument: OffChainEInvoiceRecord | null;
  settlements: PaymentReceipt[];
  pdcAccessGranted: boolean;
}

export interface BuyerExposureSummary {
  buyerGstin: string;
  buyerName: string;
  buyerOrg: string;
  activeInvoiceCount: number;
  settledInvoiceCount: number;
  lender1PrincipalExposurePaise: number;
  lender1DiscountExposurePaise: number;
  lender2PrincipalExposurePaise: number;
  lender2DiscountExposurePaise: number;
  totalActiveExposurePaise: number;
  totalSettledVolumePaise: number;
  invoices: Array<{
    tokenId: string;
    invoiceNumber: string;
    status: TokenStatus;
    dueDate: string;
    faceValuePaise: number;
    lender1ExposurePaise: number;
    lender2ExposurePaise: number;
  }>;
}

export class RasidOrchestrator {
  public readonly ledger: DrunixLedgerState;
  public readonly contract: ReceivableTokenContract;
  public readonly offChainStore: OffChainStore;
  public readonly eInvoiceVerifier: EInvoiceVerifier;
  public readonly mockUpiAdapter: MockUpiAdapter;
  public readonly npciSandboxAdapter: NpciSandboxAdapter;
  private activeAdapterKey: 'mock_upi' | 'npci_sandbox' = 'mock_upi';

  constructor() {
    this.ledger = new DrunixLedgerState();
    this.contract = new ReceivableTokenContract();
    this.offChainStore = new OffChainStore();
    this.eInvoiceVerifier = new MockEInvoiceVerifier();
    this.mockUpiAdapter = new MockUpiAdapter({ simulatedLatencyMs: 25 });
    this.npciSandboxAdapter = new NpciSandboxAdapter();
  }

  public get activePaymentAdapter(): PaymentAdapter {
    return this.activeAdapterKey === 'mock_upi' ? this.mockUpiAdapter : this.npciSandboxAdapter;
  }

  public getActiveAdapterKey(): 'mock_upi' | 'npci_sandbox' {
    return this.activeAdapterKey;
  }

  public setPaymentAdapter(key: 'mock_upi' | 'npci_sandbox'): void {
    this.activeAdapterKey = key;
  }

  public armTransientFailureForDemo(count = 1): void {
    this.mockUpiAdapter.armTransientFailures(count);
  }

  public roleToMsp(role: RoleView): string {
    switch (role) {
      case 'SELLER':
        return OrgMsp.SELLER;
      case 'BUYER':
        return OrgMsp.BUYER;
      case 'LENDER_1':
        return OrgMsp.LENDER_1;
      case 'LENDER_2':
        return OrgMsp.LENDER_2;
      case 'OPERATOR':
        return OrgMsp.OPERATOR;
      case 'ARBITRATOR':
        return OrgMsp.ARBITRATOR;
    }
  }

  /**
   * POST /invoices
   * 1. Verifies E-Invoice payload via EInvoiceVerifier (blocks real PAN/Aadhaar PII).
   * 2. Computes SHA-256 docHash and stores full E-Invoice JSON off-chain in OffChainStore.
   * 3. Invokes `mintFromEInvoice` on Drunix chaincode as SellerOrgMSP.
   */
  public async createInvoice(input: EInvoiceDocumentInput): Promise<RoleScopedInvoiceDTO> {
    const verified = await this.eInvoiceVerifier.verifyAndHash(input);

    const sellerCtx = this.ledger.createContextForMsp(OrgMsp.SELLER);
    const publicState = await this.contract.mintFromEInvoice(
      sellerCtx,
      verified.irn,
      input.sellerGstin,
      input.buyerGstin,
      input.faceValuePaise,
      input.dueDate,
      verified.docHash,
      JSON.stringify({
        invoiceNumber: input.invoiceNumber,
        sellerName: input.sellerName,
        sellerVpa: input.sellerVpa,
        buyerName: input.buyerName,
        buyerVpa: input.buyerVpa,
        lineItemsSummary: input.lineItemsSummary,
        advanceRatioBps: input.advanceRatioBps ?? 9000,
        maxDiscountBps: input.maxDiscountBps ?? 250,
      })
    );

    const offChainRecord: OffChainEInvoiceRecord = {
      docHash: verified.docHash,
      irn: verified.irn,
      irnHash: verified.irnHash,
      tokenId: publicState.id,
      invoiceNumber: input.invoiceNumber,
      sellerGstin: input.sellerGstin.trim().toUpperCase(),
      sellerName: input.sellerName.trim(),
      buyerGstin: input.buyerGstin.trim().toUpperCase(),
      buyerName: input.buyerName.trim(),
      faceValuePaise: input.faceValuePaise,
      dueDate: input.dueDate,
      nicAckNo: verified.nicAckNo,
      nicAckDate: verified.nicAckDate,
      canonicalDocumentJson: verified.canonicalDocumentJson,
      storedAt: new Date().toISOString(),
    };

    this.offChainStore.saveEInvoice(offChainRecord);
    return this.getInvoiceById(publicState.id, 'SELLER');
  }

  /**
   * POST /invoices/:id/accept
   * Invokes `acceptInvoice` as BuyerOrgMSP, then automatically offers token for funding
   * unless `autoOffer` is explicitly false.
   */
  public async acceptInvoice(
    tokenId: string,
    options?: { autoOffer?: boolean; maxDiscountBps?: number; callerRole?: RoleView }
  ): Promise<RoleScopedInvoiceDTO> {
    const callerMsp = this.roleToMsp(options?.callerRole ?? 'BUYER');
    const buyerCtx = this.ledger.createContextForMsp(callerMsp);
    await this.contract.acceptInvoice(buyerCtx, tokenId);

    if (options?.autoOffer !== false) {
      const sellerCtx = this.ledger.createContextForMsp(OrgMsp.SELLER);
      await this.contract.offerForFunding(sellerCtx, tokenId, options?.maxDiscountBps ?? 250);
    }

    return this.getInvoiceById(tokenId, options?.callerRole ?? 'BUYER');
  }

  /**
   * POST /invoices/:id/offer
   * Explicitly offers an ACCEPTED token for funding as SellerOrgMSP.
   */
  public async offerInvoice(tokenId: string, maxDiscountBps = 250): Promise<RoleScopedInvoiceDTO> {
    const sellerCtx = this.ledger.createContextForMsp(OrgMsp.SELLER);
    await this.contract.offerForFunding(sellerCtx, tokenId, maxDiscountBps);
    return this.getInvoiceById(tokenId, 'SELLER');
  }

  /**
   * Stretch Goal: POST /invoices/:id/carve-child
   * Carves a child token from an accepted/offered receivable so a sub-tier supplier
   * is paid directly in the same atomic waterfall upon buyer repayment.
   */
  public async carveChildToken(params: {
    parentTokenId: string;
    subSupplierGstin: string;
    subSupplierName: string;
    amountPaise: number;
    subSupplierVpa?: string;
  }): Promise<{ parent: RoleScopedInvoiceDTO; childToken: ReceivableTokenPublic }> {
    const sellerCtx = this.ledger.createContextForMsp(OrgMsp.SELLER);
    const childToken = await this.contract.carveChildToken(
      sellerCtx,
      params.parentTokenId,
      params.subSupplierGstin,
      params.subSupplierName,
      params.amountPaise,
      params.subSupplierVpa ?? 'kaverialloys.tier2@mockupi'
    );
    const parent = await this.getInvoiceById(params.parentTokenId, 'SELLER');
    return { parent, childToken };
  }

  /**
   * POST /fund
   * 1. Lender (`LENDER_1` or `LENDER_2`) funds a slice via `fundSlice` on chaincode.
   * 2. Orchestrator checks if the token is now `FUNDED` (100% funded).
   * 3. If `FUNDED`, Orchestrator automatically calls `PaymentAdapter.disbursePayout`
   *    (with idempotency key, retry-with-backoff, and UTR reconciliation), then calls
   *    `markPaidOut(operatorCtx, tokenId, payoutReceipt.utr)` on the chaincode!
   */
  public async fundSliceAndOrchestratePayout(params: {
    tokenId: string;
    lenderRole: 'LENDER_1' | 'LENDER_2';
    amountPaise: number;
    discountBps: number;
    rail?: PaymentRail;
    idempotencyKey?: string;
  }): Promise<{
    invoice: RoleScopedInvoiceDTO;
    autoPayoutReceipt: PaymentReceipt | null;
  }> {
    const lenderMsp = this.roleToMsp(params.lenderRole);
    const lenderCtx = this.ledger.createContextForMsp(lenderMsp);

    const updatedPublic = await this.contract.fundSlice(
      lenderCtx,
      params.tokenId,
      params.amountPaise,
      params.discountBps
    );

    let autoPayoutReceipt: PaymentReceipt | null = null;

    if (updatedPublic.status === TokenStatus.FUNDED) {
      const operatorCtx = this.ledger.createContextForMsp(OrgMsp.OPERATOR);
      const privateData = await this.contract.readPrivateInvoice(operatorCtx, params.tokenId);
      const rail: PaymentRail = params.rail ?? 'UPI';
      const idempotencyKey =
        params.idempotencyKey ?? `IDEMP-SELLER-PAYOUT-${params.tokenId}`;

      autoPayoutReceipt = await executeWithRetryAndReconcile(
        this.activePaymentAdapter,
        () =>
          this.activePaymentAdapter.disbursePayout({
            idempotencyKey,
            tokenId: params.tokenId,
            legType: 'SELLER_PAYOUT',
            payerVpa: 'rasid.escrow@npci',
            payeeVpa: privateData.sellerVpa,
            amountPaise: privateData.fundedPrincipalPaise,
            rail,
            narration: `Rasid Upfront Principal Payout for ${privateData.invoiceNumber}`,
          }),
        { maxRetries: 3, baseDelayMs: 25 }
      );

      this.offChainStore.recordSettlement(autoPayoutReceipt);

      const markPaidCtx = this.ledger.createContextForMsp(OrgMsp.OPERATOR);
      await this.contract.markPaidOut(markPaidCtx, params.tokenId, autoPayoutReceipt.utr);
    }

    const invoice = await this.getInvoiceById(params.tokenId, params.lenderRole);
    return { invoice, autoPayoutReceipt };
  }

  /**
   * POST /repay
   * 1. Verifies Buyer repayment collection via `PaymentAdapter.verifyCollection` (with idempotency key + UTR check).
   * 2. Calls `recordRepayment` on chaincode to compute the exact integer-paise waterfall.
   * 3. Disburses each Lender's principal + discount via `PaymentAdapter.disbursePayout`.
   * 4. Disburses each Sub-Tier Child Token supplier's allocation via `PaymentAdapter.disbursePayout`.
   * 5. Disburses Seller's remainder via `PaymentAdapter.disbursePayout`.
   * 6. Optionally closes the token (`closeToken`) if `autoClose` is true.
   */
  public async repayAndOrchestrateWaterfall(params: {
    tokenId: string;
    repaymentAmountPaise?: number;
    rail?: PaymentRail;
    idempotencyKey?: string;
    autoClose?: boolean;
  }): Promise<{
    invoice: RoleScopedInvoiceDTO;
    waterfall: WaterfallSettlement;
    collectionReceipt: PaymentReceipt;
    payoutReceipts: PaymentReceipt[];
  }> {
    const operatorCtx = this.ledger.createContextForMsp(OrgMsp.OPERATOR);
    const privateData = await this.contract.readPrivateInvoice(operatorCtx, params.tokenId);
    const repaymentAmountPaise = params.repaymentAmountPaise ?? privateData.faceValuePaise;
    const rail: PaymentRail = params.rail ?? 'UPI';
    const collectIdempKey =
      params.idempotencyKey ?? `IDEMP-BUYER-COLLECT-${params.tokenId}`;

    // Step 1: Verify buyer collection & reconcile UTR
    const collectionReceipt = await executeWithRetryAndReconcile(
      this.activePaymentAdapter,
      () =>
        this.activePaymentAdapter.verifyCollection({
          idempotencyKey: collectIdempKey,
          tokenId: params.tokenId,
          payerVpa: privateData.buyerVpa,
          payeeVpa: 'rasid.escrow@npci',
          amountPaise: repaymentAmountPaise,
          rail,
        }),
      { maxRetries: 3, baseDelayMs: 25 }
    );
    this.offChainStore.recordSettlement(collectionReceipt);

    // Step 2: Record repayment on-chain & calculate waterfall
    const repayCtx = this.ledger.createContextForMsp(OrgMsp.OPERATOR);
    const waterfall = await this.contract.recordRepayment(
      repayCtx,
      params.tokenId,
      repaymentAmountPaise,
      collectionReceipt.utr
    );

    const payoutReceipts: PaymentReceipt[] = [];

    // Step 3: Pay each lender slice (pro-rata principal + discount)
    for (const lenderLeg of waterfall.lenderPayouts) {
      if (lenderLeg.totalPaidPaise > 0) {
        const lenderReceipt = await executeWithRetryAndReconcile(
          this.activePaymentAdapter,
          () =>
            this.activePaymentAdapter.disbursePayout({
              idempotencyKey: `IDEMP-WATERFALL-LENDER-${params.tokenId}-${lenderLeg.sliceId}`,
              tokenId: params.tokenId,
              legType: 'LENDER_SETTLEMENT',
              payerVpa: 'rasid.escrow@npci',
              payeeVpa: lenderLeg.lenderVpa,
              amountPaise: lenderLeg.totalPaidPaise,
              rail,
              narration: `Waterfall Lender Settlement (${lenderLeg.sliceId})`,
            }),
          { maxRetries: 3, baseDelayMs: 25 }
        );
        lenderLeg.settlementUtr = lenderReceipt.utr;
        this.offChainStore.recordSettlement(lenderReceipt);
        payoutReceipts.push(lenderReceipt);
      }
    }

    // Step 4: Pay each sub-tier child token supplier in the same waterfall
    for (const childLeg of waterfall.childTokenPayouts) {
      if (childLeg.paidPaise > 0) {
        const childReceipt = await executeWithRetryAndReconcile(
          this.activePaymentAdapter,
          () =>
            this.activePaymentAdapter.disbursePayout({
              idempotencyKey: `IDEMP-WATERFALL-CHILD-${params.tokenId}-${childLeg.childTokenId}`,
              tokenId: params.tokenId,
              legType: 'CHILD_SUPPLIER_SETTLEMENT',
              payerVpa: 'rasid.escrow@npci',
              payeeVpa: childLeg.subSupplierVpa,
              amountPaise: childLeg.paidPaise,
              rail,
              narration: `Waterfall Child Token Sub-Supplier Settlement (${childLeg.childTokenId})`,
            }),
          { maxRetries: 3, baseDelayMs: 25 }
        );
        childLeg.settlementUtr = childReceipt.utr;
        this.offChainStore.recordSettlement(childReceipt);
        payoutReceipts.push(childReceipt);
      }
    }

    // Step 5: Pay Seller remainder
    if (waterfall.sellerRemainderPaise > 0) {
      const sellerRemReceipt = await executeWithRetryAndReconcile(
        this.activePaymentAdapter,
        () =>
          this.activePaymentAdapter.disbursePayout({
            idempotencyKey: `IDEMP-WATERFALL-SELLER-REM-${params.tokenId}`,
            tokenId: params.tokenId,
            legType: 'SELLER_REMAINDER',
            payerVpa: 'rasid.escrow@npci',
            payeeVpa: privateData.sellerVpa,
            amountPaise: waterfall.sellerRemainderPaise,
            rail,
            narration: `Waterfall Seller Remainder Settlement`,
          }),
        { maxRetries: 3, baseDelayMs: 25 }
      );
      waterfall.sellerRemainderUtr = sellerRemReceipt.utr;
      this.offChainStore.recordSettlement(sellerRemReceipt);
      payoutReceipts.push(sellerRemReceipt);
    }

    // Persist settlement UTRs back into private data collection
    const updatedPrivate = await this.contract.readPrivateInvoice(operatorCtx, params.tokenId);
    updatedPrivate.waterfall = waterfall;
    await operatorCtx.stub.putPrivateData(
      'pdc_invoice_details',
      `PDC_${params.tokenId}`,
      utf8ToBytes(JSON.stringify(updatedPrivate))
    );

    if (params.autoClose) {
      const closeCtx = this.ledger.createContextForMsp(OrgMsp.OPERATOR);
      await this.contract.closeToken(closeCtx, params.tokenId);
    }

    const invoice = await this.getInvoiceById(params.tokenId, 'BUYER');
    return {
      invoice,
      waterfall,
      collectionReceipt,
      payoutReceipts,
    };
  }

  public async closeToken(tokenId: string, role: RoleView = 'OPERATOR'): Promise<RoleScopedInvoiceDTO> {
    const ctx = this.ledger.createContextForMsp(this.roleToMsp(role));
    await this.contract.closeToken(ctx, tokenId);
    return this.getInvoiceById(tokenId, role);
  }

  public async raiseDispute(
    tokenId: string,
    reason: string,
    role: RoleView = 'BUYER',
    category: 'QUALITY_DEFECT' | 'SHORT_DELIVERY' | 'PRICING_VARIANCE' | 'DELIVERY_DELAY' = 'QUALITY_DEFECT',
    claimedDeductionPaise = 0
  ): Promise<RoleScopedInvoiceDTO> {
    const ctx = this.ledger.createContextForMsp(this.roleToMsp(role));
    await this.contract.raiseDispute(ctx, tokenId, reason, category, claimedDeductionPaise);
    return this.getInvoiceById(tokenId, role);
  }

  public async submitDisputeEvidence(params: {
    tokenId: string;
    statement: string;
    docHash?: string;
    role?: RoleView;
  }): Promise<RoleScopedInvoiceDTO> {
    const role = params.role ?? 'SELLER';
    const ctx = this.ledger.createContextForMsp(this.roleToMsp(role));
    await this.contract.submitDisputeEvidence(
      ctx,
      params.tokenId,
      params.statement,
      params.docHash
    );
    return this.getInvoiceById(params.tokenId, role);
  }

  public async openArbitrationInvestigation(params: {
    tokenId: string;
    investigationNotes: string;
    role?: RoleView;
  }): Promise<RoleScopedInvoiceDTO> {
    const role = params.role ?? 'ARBITRATOR';
    const ctx = this.ledger.createContextForMsp(this.roleToMsp(role));
    await this.contract.openArbitrationInvestigation(
      ctx,
      params.tokenId,
      params.investigationNotes
    );
    return this.getInvoiceById(params.tokenId, role);
  }

  public async ruleOnDispute(params: {
    tokenId: string;
    outcome: ArbitrationOutcome;
    adjustedFaceValuePaise: number;
    rulingSummary: string;
    role?: RoleView;
  }): Promise<RoleScopedInvoiceDTO> {
    const role = params.role ?? 'ARBITRATOR';
    const ctx = this.ledger.createContextForMsp(this.roleToMsp(role));
    await this.contract.ruleOnDispute(
      ctx,
      params.tokenId,
      params.outcome,
      params.adjustedFaceValuePaise,
      params.rulingSummary
    );
    return this.getInvoiceById(params.tokenId, role);
  }

  public async getInvoiceById(tokenId: string, role: RoleView): Promise<RoleScopedInvoiceDTO> {
    const msp = this.roleToMsp(role);
    const ctx = this.ledger.createContextForMsp(msp);
    const publicState = await this.contract.readPublicToken(ctx, tokenId);

    let privateDetails: ReceivableTokenPrivate | null = null;
    let pdcAccessGranted = false;
    try {
      privateDetails = await this.contract.readPrivateInvoice(ctx, tokenId);
      pdcAccessGranted = true;
    } catch {
      privateDetails = null;
      pdcAccessGranted = false;
    }

    return {
      publicState,
      privateDetails,
      offChainDocument: this.offChainStore.getEInvoiceByTokenId(tokenId) ?? null,
      settlements: this.offChainStore.getSettlements(tokenId),
      pdcAccessGranted,
    };
  }

  /**
   * GET /invoices (role-scoped)
   */
  public async listInvoicesForRole(role: RoleView): Promise<RoleScopedInvoiceDTO[]> {
    const msp = this.roleToMsp(role);
    const ctx = this.ledger.createContextForMsp(msp);
    const publicTokens = await this.contract.listAllPublicTokens(ctx);

    const results: RoleScopedInvoiceDTO[] = [];
    for (const pub of publicTokens) {
      const dto = await this.getInvoiceById(pub.id, role);
      results.push(dto);
    }
    return results;
  }

  /**
   * GET /exposure (lender exposure by buyer)
   */
  public async getLenderExposureByBuyer(): Promise<BuyerExposureSummary[]> {
    const ctx = this.ledger.createContextForMsp(OrgMsp.OPERATOR);
    const publicTokens = await this.contract.listAllPublicTokens(ctx);

    const byBuyer = new Map<string, BuyerExposureSummary>();

    for (const pub of publicTokens) {
      if (pub.isChildToken) continue;
      const priv = await this.contract.readPrivateInvoice(ctx, pub.id);
      const key = priv.buyerGstin;

      let summary = byBuyer.get(key);
      if (!summary) {
        summary = {
          buyerGstin: priv.buyerGstin,
          buyerName: priv.buyerName,
          buyerOrg: pub.buyerOrg,
          activeInvoiceCount: 0,
          settledInvoiceCount: 0,
          lender1PrincipalExposurePaise: 0,
          lender1DiscountExposurePaise: 0,
          lender2PrincipalExposurePaise: 0,
          lender2DiscountExposurePaise: 0,
          totalActiveExposurePaise: 0,
          totalSettledVolumePaise: 0,
          invoices: [],
        };
        byBuyer.set(key, summary);
      }

      const isSettled = pub.status === TokenStatus.REPAID || pub.status === TokenStatus.CLOSED;
      let invLender1Exposure = 0;
      let invLender2Exposure = 0;

      for (const slice of priv.slices) {
        const sliceExposure = slice.principalPaise + slice.discountPaise;
        if (slice.lenderOrg === OrgMsp.LENDER_1) {
          invLender1Exposure += sliceExposure;
          if (!isSettled) {
            summary.lender1PrincipalExposurePaise += slice.principalPaise;
            summary.lender1DiscountExposurePaise += slice.discountPaise;
          }
        } else if (slice.lenderOrg === OrgMsp.LENDER_2) {
          invLender2Exposure += sliceExposure;
          if (!isSettled) {
            summary.lender2PrincipalExposurePaise += slice.principalPaise;
            summary.lender2DiscountExposurePaise += slice.discountPaise;
          }
        }
      }

      if (isSettled) {
        summary.settledInvoiceCount += 1;
        summary.totalSettledVolumePaise += invLender1Exposure + invLender2Exposure;
      } else {
        summary.activeInvoiceCount += 1;
        summary.totalActiveExposurePaise += invLender1Exposure + invLender2Exposure;
      }

      summary.invoices.push({
        tokenId: pub.id,
        invoiceNumber: priv.invoiceNumber,
        status: pub.status,
        dueDate: pub.dueDate,
        faceValuePaise: priv.faceValuePaise,
        lender1ExposurePaise: invLender1Exposure,
        lender2ExposurePaise: invLender2Exposure,
      });
    }

    return Array.from(byBuyer.values()).sort(
      (a, b) => b.totalActiveExposurePaise - a.totalActiveExposurePaise
    );
  }

  public async getLenderReputations(): Promise<LenderReputationProfile[]> {
    const ctx = this.ledger.createContextForMsp(OrgMsp.OPERATOR);
    return this.contract.listLenderReputations(ctx);
  }

  public getEvents(): LedgerEventRecord[] {
    return this.ledger.getEvents();
  }

  public exportSnapshot() {
    return {
      version: 1,
      activeAdapterKey: this.activeAdapterKey,
      ledger: this.ledger.exportSnapshot(),
      offChainStore: this.offChainStore.exportSnapshot(),
      mockUpiAdapter: this.mockUpiAdapter.exportSnapshot(),
    };
  }

  public importSnapshot(snapshot: {
    version?: number;
    activeAdapterKey?: 'mock_upi' | 'npci_sandbox';
    ledger: ReturnType<DrunixLedgerState['exportSnapshot']>;
    offChainStore: ReturnType<OffChainStore['exportSnapshot']>;
    mockUpiAdapter: ReturnType<MockUpiAdapter['exportSnapshot']>;
  }): void {
    if (snapshot.activeAdapterKey === 'mock_upi' || snapshot.activeAdapterKey === 'npci_sandbox') {
      this.activeAdapterKey = snapshot.activeAdapterKey;
    }
    this.ledger.importSnapshot(snapshot.ledger);
    this.offChainStore.importSnapshot(snapshot.offChainStore);
    this.mockUpiAdapter.importSnapshot(snapshot.mockUpiAdapter);
  }
}
