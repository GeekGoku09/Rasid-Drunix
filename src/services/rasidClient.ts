import { PaymentRail } from '../backend/adapters/paymentAdapter.ts';
import { RasidOrchestrator } from '../backend/orchestrator.ts';
import { seedInitialLedgerData } from '../backend/seedData.ts';
import type {
  ArbitrationOutcome,
  BuyerExposureSummary,
  LedgerEventRecord,
  LenderReputationProfile,
  PaymentReceipt,
  RoleScopedInvoiceDTO,
  RoleView,
} from '../types/rasid.ts';

const STORAGE_KEY = 'rasid_drunix_ledger_snapshot_v1';

type RuntimeMode = 'server' | 'browser';

let detectedModePromise: Promise<RuntimeMode> | null = null;
let browserOrchestratorPromise: Promise<RasidOrchestrator> | null = null;

async function detectRuntimeMode(): Promise<RuntimeMode> {
  if (import.meta.env.VITE_RASID_RUNTIME === 'browser') {
    return 'browser';
  }
  if (!detectedModePromise) {
    detectedModePromise = (async () => {
      try {
        const res = await fetch('/api/health', {
          headers: { Accept: 'application/json' },
        });
        const contentType = res.headers.get('content-type') ?? '';
        if (res.ok && contentType.includes('application/json')) {
          const data = (await res.json()) as { status?: string };
          if (data?.status === 'ok') {
            return 'server';
          }
        }
      } catch {
        // Static CDN (Netlify / Vite preview) has no Express backend — run in-browser
      }
      return 'browser';
    })();
  }
  return detectedModePromise;
}

function saveSnapshotToLocalStorage(orchestrator: RasidOrchestrator): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const snapshot = orchestrator.exportSnapshot();
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
  } catch (err) {
    console.warn('Unable to persist Rasid snapshot to localStorage:', err);
  }
}

async function getBrowserOrchestrator(): Promise<RasidOrchestrator> {
  if (!browserOrchestratorPromise) {
    browserOrchestratorPromise = (async () => {
      const orch = new RasidOrchestrator();
      let hydrated = false;

      if (typeof window !== 'undefined' && window.localStorage) {
        try {
          const raw = window.localStorage.getItem(STORAGE_KEY);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && parsed.version === 1 && parsed.ledger && parsed.offChainStore) {
              orch.importSnapshot(parsed);
              hydrated = true;
            }
          }
        } catch (err) {
          console.warn('Corrupted localStorage snapshot, re-seeding Rasid ledger:', err);
        }
      }

      if (!hydrated) {
        await seedInitialLedgerData(orch);
        saveSnapshotToLocalStorage(orch);
      }

      return orch;
    })();
  }
  return browserOrchestratorPromise;
}

async function serverFetch<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options?.headers ?? {}),
    },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `Request failed with status ${res.status}`);
  }
  return data as T;
}

export async function getRuntimeMode(): Promise<RuntimeMode> {
  return detectRuntimeMode();
}

export async function fetchInvoices(role: RoleView): Promise<{
  role: RoleView;
  mspId: string;
  blockHeight: number;
  activePaymentAdapter: string;
  activeAdapterKey: 'mock_upi' | 'npci_sandbox';
  invoices: RoleScopedInvoiceDTO[];
}> {
  const mode = await detectRuntimeMode();
  if (mode === 'server') {
    return serverFetch(`/api/invoices?role=${role}`);
  }
  const orch = await getBrowserOrchestrator();
  const invoices = (await orch.listInvoicesForRole(role)) as unknown as RoleScopedInvoiceDTO[];
  return {
    role,
    mspId: orch.roleToMsp(role),
    blockHeight: orch.ledger.getBlockHeight(),
    activePaymentAdapter: orch.activePaymentAdapter.name,
    activeAdapterKey: orch.getActiveAdapterKey(),
    invoices,
  };
}

export async function fetchExposure(): Promise<{
  exposure: BuyerExposureSummary[];
  reputations: LenderReputationProfile[];
}> {
  const mode = await detectRuntimeMode();
  if (mode === 'server') {
    return serverFetch('/api/exposure');
  }
  const orch = await getBrowserOrchestrator();
  const [exposure, reputations] = await Promise.all([
    orch.getLenderExposureByBuyer(),
    orch.getLenderReputations(),
  ]);
  return {
    exposure: exposure as BuyerExposureSummary[],
    reputations: reputations as unknown as LenderReputationProfile[],
  };
}

export async function fetchEvents(): Promise<{
  blockHeight: number;
  events: LedgerEventRecord[];
  settlements: PaymentReceipt[];
  activePaymentAdapter: string;
  activeAdapterKey: 'mock_upi' | 'npci_sandbox';
}> {
  const mode = await detectRuntimeMode();
  if (mode === 'server') {
    return serverFetch('/api/events');
  }
  const orch = await getBrowserOrchestrator();
  return {
    blockHeight: orch.ledger.getBlockHeight(),
    events: orch.getEvents() as LedgerEventRecord[],
    settlements: orch.offChainStore.getSettlements() as PaymentReceipt[],
    activePaymentAdapter: orch.activePaymentAdapter.name,
    activeAdapterKey: orch.getActiveAdapterKey(),
  };
}

export async function createInvoice(payload: {
  irn: string;
  invoiceNumber: string;
  sellerGstin: string;
  sellerName: string;
  sellerVpa: string;
  buyerGstin: string;
  buyerName: string;
  buyerVpa: string;
  lineItemsSummary: string;
  faceValuePaise: number;
  advanceRatioBps?: number;
  maxDiscountBps?: number;
  dueDate: string;
}): Promise<RoleScopedInvoiceDTO> {
  const mode = await detectRuntimeMode();
  if (mode === 'server') {
    return serverFetch('/api/invoices', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }
  const orch = await getBrowserOrchestrator();
  try {
    const created = await orch.createInvoice({
      ...payload,
      advanceRatioBps: payload.advanceRatioBps ?? 9000,
      maxDiscountBps: payload.maxDiscountBps ?? 250,
    });
    return created as unknown as RoleScopedInvoiceDTO;
  } finally {
    saveSnapshotToLocalStorage(orch);
  }
}

export async function acceptInvoice(
  tokenId: string,
  options?: { autoOffer?: boolean; maxDiscountBps?: number; callerRole?: RoleView }
): Promise<RoleScopedInvoiceDTO> {
  const mode = await detectRuntimeMode();
  if (mode === 'server') {
    return serverFetch(`/api/invoices/${tokenId}/accept`, {
      method: 'POST',
      body: JSON.stringify(options ?? { autoOffer: true }),
    });
  }
  const orch = await getBrowserOrchestrator();
  try {
    const updated = await orch.acceptInvoice(tokenId, {
      autoOffer: options?.autoOffer !== false,
      maxDiscountBps: options?.maxDiscountBps ?? 250,
      callerRole: options?.callerRole ?? 'BUYER',
    });
    return updated as unknown as RoleScopedInvoiceDTO;
  } finally {
    saveSnapshotToLocalStorage(orch);
  }
}

export async function carveChildToken(params: {
  parentTokenId: string;
  subSupplierGstin: string;
  subSupplierName: string;
  amountPaise: number;
  subSupplierVpa: string;
}): Promise<unknown> {
  const mode = await detectRuntimeMode();
  if (mode === 'server') {
    return serverFetch(`/api/invoices/${params.parentTokenId}/carve-child`, {
      method: 'POST',
      body: JSON.stringify(params),
    });
  }
  const orch = await getBrowserOrchestrator();
  try {
    return await orch.carveChildToken(params);
  } finally {
    saveSnapshotToLocalStorage(orch);
  }
}

export async function fundSlice(params: {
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
  const mode = await detectRuntimeMode();
  if (mode === 'server') {
    return serverFetch('/api/fund', {
      method: 'POST',
      body: JSON.stringify(params),
    });
  }
  const orch = await getBrowserOrchestrator();
  try {
    const res = await orch.fundSliceAndOrchestratePayout(params);
    return res as unknown as {
      invoice: RoleScopedInvoiceDTO;
      autoPayoutReceipt: PaymentReceipt | null;
    };
  } finally {
    saveSnapshotToLocalStorage(orch);
  }
}

export async function repayInvoice(params: {
  tokenId: string;
  repaymentAmountPaise?: number;
  rail?: PaymentRail;
  idempotencyKey?: string;
  autoClose?: boolean;
}): Promise<{
  invoice: RoleScopedInvoiceDTO;
  collectionReceipt: PaymentReceipt;
  payoutReceipts: PaymentReceipt[];
}> {
  const mode = await detectRuntimeMode();
  if (mode === 'server') {
    return serverFetch('/api/repay', {
      method: 'POST',
      body: JSON.stringify(params),
    });
  }
  const orch = await getBrowserOrchestrator();
  try {
    const res = await orch.repayAndOrchestrateWaterfall(params);
    return res as unknown as {
      invoice: RoleScopedInvoiceDTO;
      collectionReceipt: PaymentReceipt;
      payoutReceipts: PaymentReceipt[];
    };
  } finally {
    saveSnapshotToLocalStorage(orch);
  }
}

export async function closeToken(tokenId: string, role: RoleView): Promise<RoleScopedInvoiceDTO> {
  const mode = await detectRuntimeMode();
  if (mode === 'server') {
    return serverFetch(`/api/invoices/${tokenId}/close`, {
      method: 'POST',
      body: JSON.stringify({ role }),
    });
  }
  const orch = await getBrowserOrchestrator();
  try {
    const updated = await orch.closeToken(tokenId, role);
    return updated as unknown as RoleScopedInvoiceDTO;
  } finally {
    saveSnapshotToLocalStorage(orch);
  }
}

export async function raiseDispute(params: {
  tokenId: string;
  reason: string;
  role: RoleView;
}): Promise<RoleScopedInvoiceDTO> {
  const mode = await detectRuntimeMode();
  if (mode === 'server') {
    return serverFetch(`/api/invoices/${params.tokenId}/dispute`, {
      method: 'POST',
      body: JSON.stringify({ reason: params.reason, role: params.role }),
    });
  }
  const orch = await getBrowserOrchestrator();
  try {
    const updated = await orch.raiseDispute(params.tokenId, params.reason, params.role);
    return updated as unknown as RoleScopedInvoiceDTO;
  } finally {
    saveSnapshotToLocalStorage(orch);
  }
}

export async function submitDisputeEvidence(params: {
  tokenId: string;
  statement: string;
  role: RoleView;
}): Promise<RoleScopedInvoiceDTO> {
  const mode = await detectRuntimeMode();
  if (mode === 'server') {
    return serverFetch(`/api/invoices/${params.tokenId}/dispute/evidence`, {
      method: 'POST',
      body: JSON.stringify({ statement: params.statement, role: params.role }),
    });
  }
  const orch = await getBrowserOrchestrator();
  try {
    const updated = await orch.submitDisputeEvidence(params);
    return updated as unknown as RoleScopedInvoiceDTO;
  } finally {
    saveSnapshotToLocalStorage(orch);
  }
}

export async function openArbitrationInvestigation(params: {
  tokenId: string;
  investigationNotes: string;
}): Promise<RoleScopedInvoiceDTO> {
  const mode = await detectRuntimeMode();
  if (mode === 'server') {
    return serverFetch(`/api/invoices/${params.tokenId}/dispute/investigate`, {
      method: 'POST',
      body: JSON.stringify({
        investigationNotes: params.investigationNotes,
        role: 'ARBITRATOR',
      }),
    });
  }
  const orch = await getBrowserOrchestrator();
  try {
    const updated = await orch.openArbitrationInvestigation({
      tokenId: params.tokenId,
      investigationNotes: params.investigationNotes,
      role: 'ARBITRATOR',
    });
    return updated as unknown as RoleScopedInvoiceDTO;
  } finally {
    saveSnapshotToLocalStorage(orch);
  }
}

export async function ruleOnDispute(params: {
  tokenId: string;
  outcome: ArbitrationOutcome;
  adjustedFaceValuePaise: number;
  rulingSummary: string;
}): Promise<RoleScopedInvoiceDTO> {
  const mode = await detectRuntimeMode();
  if (mode === 'server') {
    return serverFetch(`/api/invoices/${params.tokenId}/dispute/rule`, {
      method: 'POST',
      body: JSON.stringify({ ...params, role: 'ARBITRATOR' }),
    });
  }
  const orch = await getBrowserOrchestrator();
  try {
    const updated = await orch.ruleOnDispute({
      ...params,
      role: 'ARBITRATOR',
    });
    return updated as unknown as RoleScopedInvoiceDTO;
  } finally {
    saveSnapshotToLocalStorage(orch);
  }
}

export async function updatePaymentAdapter(params: {
  adapterKey?: 'mock_upi' | 'npci_sandbox';
  armTransientFailures?: number;
}): Promise<{
  activePaymentAdapter: string;
  activeAdapterKey: 'mock_upi' | 'npci_sandbox';
}> {
  const mode = await detectRuntimeMode();
  if (mode === 'server') {
    return serverFetch('/api/adapter', {
      method: 'POST',
      body: JSON.stringify(params),
    });
  }
  const orch = await getBrowserOrchestrator();
  if (params.adapterKey === 'mock_upi' || params.adapterKey === 'npci_sandbox') {
    orch.setPaymentAdapter(params.adapterKey);
  }
  if (typeof params.armTransientFailures === 'number' && params.armTransientFailures > 0) {
    orch.armTransientFailureForDemo(params.armTransientFailures);
  }
  saveSnapshotToLocalStorage(orch);
  return {
    activePaymentAdapter: orch.activePaymentAdapter.name,
    activeAdapterKey: orch.getActiveAdapterKey(),
  };
}

export async function resetSeedData(): Promise<void> {
  const mode = await detectRuntimeMode();
  if (mode === 'server') {
    await serverFetch('/api/demo/reset', { method: 'POST' });
    return;
  }
  const orch = await getBrowserOrchestrator();
  await seedInitialLedgerData(orch);
  saveSnapshotToLocalStorage(orch);
}
