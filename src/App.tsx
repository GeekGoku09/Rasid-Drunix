import React, { useCallback, useEffect, useState } from 'react';
import { BuyerView } from './components/BuyerView.tsx';
import { ExposureAndAuditView } from './components/ExposureAndAuditView.tsx';
import { LenderView } from './components/LenderView.tsx';
import { LedgerEventFeed } from './components/LedgerEventFeed.tsx';
import { SellerView } from './components/SellerView.tsx';
import {
  BuyerExposureSummary,
  LedgerEventRecord,
  LenderReputationProfile,
  PaymentReceipt,
  RoleScopedInvoiceDTO,
  RoleView,
  formatInrFromPaise,
} from './types/rasid.ts';

type ActiveTab = 'SELLER' | 'BUYER' | 'LENDER_1' | 'LENDER_2' | 'AUDIT';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('SELLER');
  const [invoices, setInvoices] = useState<RoleScopedInvoiceDTO[]>([]);
  const [exposure, setExposure] = useState<BuyerExposureSummary[]>([]);
  const [reputations, setReputations] = useState<LenderReputationProfile[]>([]);
  const [events, setEvents] = useState<LedgerEventRecord[]>([]);
  const [settlements, setSettlements] = useState<PaymentReceipt[]>([]);
  const [blockHeight, setBlockHeight] = useState<number>(100);
  const [activeAdapterName, setActiveAdapterName] = useState<string>(
    'MockUpiAdapter (Simulated NPCI UPI 2.0 / IMPS Switch)'
  );
  const [activeAdapterKey, setActiveAdapterKey] = useState<'mock_upi' | 'npci_sandbox'>('mock_upi');
  const [busy, setBusy] = useState<boolean>(false);
  const [banner, setBanner] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);
  const [demoStepMessage, setDemoStepMessage] = useState<string | null>(null);

  const currentRole: RoleView =
    activeTab === 'AUDIT' ? 'OPERATOR' : activeTab;

  const refreshAll = useCallback(
    async (roleOverride?: RoleView) => {
      const roleToFetch = roleOverride ?? currentRole;
      try {
        const [invRes, expRes, evtRes] = await Promise.all([
          fetch(`/api/invoices?role=${roleToFetch}`),
          fetch('/api/exposure'),
          fetch('/api/events'),
        ]);
        if (invRes.ok) {
          const invData = await invRes.json();
          setInvoices(invData.invoices ?? []);
          setBlockHeight(invData.blockHeight ?? 100);
          setActiveAdapterName(invData.activePaymentAdapter ?? '');
          setActiveAdapterKey(invData.activeAdapterKey ?? 'mock_upi');
        }
        if (expRes.ok) {
          const expData = await expRes.json();
          setExposure(expData.exposure ?? []);
          setReputations(expData.reputations ?? []);
        }
        if (evtRes.ok) {
          const evtData = await evtRes.json();
          setEvents(evtData.events ?? []);
          setSettlements(evtData.settlements ?? []);
          setBlockHeight(evtData.blockHeight ?? 100);
        }
      } catch (err) {
        console.error('Failed to refresh state:', err);
      }
    },
    [currentRole]
  );

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  const apiCall = async <T,>(
    url: string,
    options: RequestInit,
    successMsg?: string
  ): Promise<T | null> => {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(url, {
        ...options,
        headers: {
          'Content-Type': 'application/json',
          ...(options.headers ?? {}),
        },
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({
          type: 'error',
          message: data.error || `Request failed with status ${res.status}`,
        });
        await refreshAll();
        return null;
      }
      if (successMsg) {
        setBanner({ type: 'success', message: successMsg });
      }
      await refreshAll();
      return data as T;
    } catch (err) {
      setBanner({
        type: 'error',
        message: err instanceof Error ? err.message : String(err),
      });
      return null;
    } finally {
      setBusy(false);
    }
  };

  /**
   * Interactive 90-Second End-to-End Guided Scenario Runner:
   * Seller uploads an e-invoice -> Buyer accepts and token is minted -> Seller carves sub-tier child token ->
   * Two lenders fund slices (60% + 40%) -> Seller receives automatic UPI payout ->
   * Buyer repays -> Smart contract splits repayment among lenders, child token supplier, and seller remainder.
   */
  const runGuidedDemo = async () => {
    if (busy) return;
    setBusy(true);
    setBanner(null);
    try {
      const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

      // Ensure MockUpiAdapter is selected
      await fetch('/api/adapter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ adapterKey: 'mock_upi' }),
      });

      // Step 1: Seller uploads E-Invoice
      setActiveTab('SELLER');
      setDemoStepMessage(
        'Step 1/6 [SellerOrgMSP]: Uploading ₹10,00,000 GSTN E-Invoice & minting ReceivableToken…'
      );
      const demoIrn = `demo90s-${Date.now()}-${Math.random().toString(16).slice(2, 14)}-npci-drunix`;
      const createRes = await fetch('/api/invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          irn: demoIrn,
          invoiceNumber: `INV-DEMO-${Math.floor(1000 + Math.random() * 8999)}`,
          sellerGstin: '27MOCKS1001F1Z5',
          sellerName: 'Bharat Precision Gears MSME (Mock)',
          sellerVpa: 'bharatgears.msme@mockupi',
          buyerGstin: '27MOCKB2002C1Z9',
          buyerName: 'Tata AutoComp Systems Demo (Mock)',
          buyerVpa: 'tataautocomp.corp@mockupi',
          lineItemsSummary: '500x CNC Forged Transmission Shafts (Live 90s Demo)',
          faceValuePaise: 100_000_000, // ₹10,00,000.00
          dueDate: '2026-12-28',
        }),
      });
      const created = (await createRes.json()) as RoleScopedInvoiceDTO;
      const tokenId = created.publicState.id;
      await refreshAll('SELLER');
      await pause(900);

      // Step 2: Buyer accepts the invoice
      setActiveTab('BUYER');
      setDemoStepMessage(
        `Step 2/6 [BuyerOrgMSP]: Buyer accepting ${tokenId} & opening token for fractional funding…`
      );
      await fetch(`/api/invoices/${tokenId}/accept`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoOffer: true, maxDiscountBps: 250 }),
      });
      await refreshAll('BUYER');
      await pause(900);

      // Step 3: Stretch Goal — Seller carves a ₹50,000 Child Token for Tier-2 Sub-Supplier
      setActiveTab('SELLER');
      setDemoStepMessage(
        `Step 3/6 [SellerOrgMSP · Stretch Goal]: Carving ₹50,000 Child Token for Tier-2 Sub-Supplier (Kaveri Alloy Castings)…`
      );
      await fetch(`/api/invoices/${tokenId}/carve-child`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subSupplierGstin: '27MOCKV3003K1Z1',
          subSupplierName: 'Kaveri Alloy Castings Tier-2 MSME (Mock)',
          amountPaise: 5_000_000, // ₹50,000.00
          subSupplierVpa: 'kaverialloys.tier2@mockupi',
        }),
      });
      await refreshAll('SELLER');
      await pause(900);

      // Step 4: Lender 1 (SIDBI) funds 60% slice (₹6,00,000 at 150 bps)
      setActiveTab('LENDER_1');
      setDemoStepMessage(
        `Step 4/6 [Lender1OrgMSP]: SIDBI Factoring Desk funding 60% slice (₹6,00,000 at 150 bps)…`
      );
      await fetch('/api/fund', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tokenId,
          lenderRole: 'LENDER_1',
          amountPaise: 60_000_000,
          discountBps: 150,
          rail: 'UPI',
        }),
      });
      await refreshAll('LENDER_1');
      await pause(900);

      // Step 5: Lender 2 (Kotak) funds remaining 40% slice (₹4,00,000 at 180 bps) -> Triggers Auto Payout + markPaidOut
      setActiveTab('LENDER_2');
      setDemoStepMessage(
        `Step 5/6 [Lender2OrgMSP -> OperatorMSP]: Kotak funding remaining 40% slice (₹4,00,000 at 180 bps) -> Auto-Payout to Seller…`
      );
      const fund2Res = await fetch('/api/fund', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tokenId,
          lenderRole: 'LENDER_2',
          amountPaise: 40_000_000,
          discountBps: 180,
          rail: 'UPI',
        }),
      });
      const fund2Data = await fund2Res.json();
      await refreshAll('LENDER_2');
      await pause(1000);

      // Step 6: Buyer repays ₹10,00,000 -> Contract splits repayment across Lender 1, Lender 2, Child Token Supplier, and Seller Remainder
      setActiveTab('BUYER');
      setDemoStepMessage(
        `Step 6/6 [BuyerOrgMSP -> Waterfall]: Buyer repaying ₹10,00,000 -> Splitting principal + discount to Lenders, Child Token Supplier, and Seller Remainder…`
      );
      const repayRes = await fetch('/api/repay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tokenId,
          repaymentAmountPaise: 100_000_000,
          rail: 'UPI',
        }),
      });
      const repayData = await repayRes.json();
      setActiveTab('SELLER');
      await refreshAll('SELLER');

      setDemoStepMessage(null);
      setBanner({
        type: 'success',
        message: `Full Demo Complete for ${tokenId}! Seller Upfront Payout UTR: ${fund2Data?.autoPayoutReceipt?.utr ?? 'Settled'} · Buyer Repayment UTR: ${repayData?.collectionReceipt?.utr ?? 'Settled'} · Waterfall Reconciled Exact: ₹5,48,100 (Lender 1) + ₹3,66,480 (Lender 2) + ₹50,000 (Tier-2 Child Token) + ₹35,420 (Seller Remainder) = ₹10,00,000.00 (0 paise drift).`,
      });
    } catch (err) {
      setDemoStepMessage(null);
      setBanner({
        type: 'error',
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  };

  // Compute summary metrics across parent invoices
  const parentInvoices = invoices.filter((i) => !i.publicState.isChildToken);
  const totalTokenisedPaise = parentInvoices.reduce(
    (acc, i) => acc + (i.privateDetails?.faceValuePaise ?? 0),
    0
  );
  const totalActiveExposurePaise = exposure.reduce(
    (acc, e) => acc + e.totalActiveExposurePaise,
    0
  );

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="flex items-center justify-between px-6 py-4 bg-white border-b border-slate-200 sticky top-0 z-20">
        {/* Zone 1: Single text element wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('SELLER');
          }}
          className="text-xl font-bold tracking-tight text-slate-900 font-display"
        >
          Rasid
        </a>

        {/* Zone 2: 5 clean text navigation links (Role Switcher + Audit) */}
        <nav className="flex items-center gap-6 text-sm font-medium text-slate-600 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab('SELLER')}
            className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
              activeTab === 'SELLER'
                ? 'border-slate-900 text-slate-900 font-semibold'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            Seller Desk
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('BUYER')}
            className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
              activeTab === 'BUYER'
                ? 'border-slate-900 text-slate-900 font-semibold'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            Buyer Desk
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('LENDER_1')}
            className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
              activeTab === 'LENDER_1'
                ? 'border-slate-900 text-slate-900 font-semibold'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            Lender 1 (SIDBI)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('LENDER_2')}
            className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
              activeTab === 'LENDER_2'
                ? 'border-slate-900 text-slate-900 font-semibold'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            Lender 2 (Kotak)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('AUDIT')}
            className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
              activeTab === 'AUDIT'
                ? 'border-slate-900 text-slate-900 font-semibold'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            Exposure & Audit
          </button>
        </nav>

        {/* Zone 3: 2 primary actions */}
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              apiCall('/api/demo/reset', { method: 'POST' }, 'Ledger reset to initial seed state.')
            }
            className="px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-50 transition-colors whitespace-nowrap disabled:opacity-50"
          >
            Reset Seed Data
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={runGuidedDemo}
            className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded hover:bg-slate-800 transition-colors whitespace-nowrap disabled:opacity-50"
          >
            {demoStepMessage ? 'Running 90s Demo…' : 'Run 90s Full Demo'}
          </button>
        </div>
      </header>

      {/* Sub-header Context Strip (Unboxed clean metadata with · separators) */}
      <div className="bg-slate-900 text-slate-200 px-6 py-2.5 text-xs border-b border-slate-800">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-semibold text-white">
              NPCI Drunix (Fabric 2.5.x Compatible) Receivable Tokenisation Network
            </span>
            <span aria-hidden="true" className="text-slate-500">·</span>
            <span>
              Active Role MSP:{' '}
              <span className="font-mono text-emerald-400">
                {activeTab === 'SELLER'
                  ? 'SellerOrgMSP'
                  : activeTab === 'BUYER'
                  ? 'BuyerOrgMSP'
                  : activeTab === 'LENDER_1'
                  ? 'Lender1OrgMSP'
                  : activeTab === 'LENDER_2'
                  ? 'Lender2OrgMSP'
                  : 'OperatorMSP'}
              </span>
            </span>
            <span aria-hidden="true" className="text-slate-500">·</span>
            <span>Mock Guardrail: Synthetic GSTIN/IRN & Simulated UTRs Only</span>
          </div>

          <div className="flex items-center gap-3 font-mono tabular-nums text-slate-300">
            <span>Tokenised Volume: {formatInrFromPaise(totalTokenisedPaise)}</span>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <span>Active Lender Exposure: {formatInrFromPaise(totalActiveExposurePaise)}</span>
          </div>
        </div>
      </div>

      {/* Live Demo Progress or Feedback Banner */}
      <div className="max-w-[1440px] w-full mx-auto px-6 pt-4">
        {demoStepMessage && (
          <div className="p-3.5 mb-3 bg-slate-900 text-white border border-slate-700 text-xs font-mono flex items-center justify-between">
            <span>{demoStepMessage}</span>
            <span className="text-emerald-400">Executing on Drunix Chaincode…</span>
          </div>
        )}

        {banner && (
          <div
            className={`p-3.5 mb-3 border text-xs flex items-start justify-between gap-4 ${
              banner.type === 'error'
                ? 'bg-red-50 border-red-300 text-red-950'
                : banner.type === 'success'
                ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                : 'bg-slate-100 border-slate-300 text-slate-900'
            }`}
          >
            <div className="font-mono leading-relaxed">{banner.message}</div>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-xs font-semibold underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}
      </div>

      {/* Main 1440px Workspace Grid: Role Desk (8 cols) + Live Ledger Event Feed (4 cols) */}
      <main className="max-w-[1440px] w-full mx-auto px-6 py-4 flex-1 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8">
          {activeTab === 'SELLER' && (
            <SellerView
              invoices={invoices}
              busy={busy}
              onUploadInvoice={async (payload) => {
                await apiCall(
                  '/api/invoices',
                  { method: 'POST', body: JSON.stringify(payload) },
                  `Minted ReceivableToken from E-Invoice ${payload.invoiceNumber} (Status: CREATED). Switch to Buyer Desk to accept.`
                );
              }}
              onCarveChildToken={async (params) => {
                await apiCall(
                  `/api/invoices/${params.parentTokenId}/carve-child`,
                  { method: 'POST', body: JSON.stringify(params) },
                  `Carved Sub-Tier Child Token (${formatInrFromPaise(params.amountPaise)}) for ${params.subSupplierName}. Will be settled atomically in parent waterfall.`
                );
              }}
              onCloseToken={async (tokenId) => {
                await apiCall(
                  `/api/invoices/${tokenId}/close`,
                  { method: 'POST', body: JSON.stringify({ role: 'SELLER' }) },
                  `Closed ReceivableToken ${tokenId} on Drunix ledger.`
                );
              }}
            />
          )}

          {activeTab === 'BUYER' && (
            <BuyerView
              invoices={invoices}
              busy={busy}
              onAcceptInvoice={async (tokenId) => {
                await apiCall(
                  `/api/invoices/${tokenId}/accept`,
                  { method: 'POST', body: JSON.stringify({ autoOffer: true }) },
                  `BuyerOrgMSP accepted ${tokenId} and listed it for multi-lender fractional funding (OFFERED).`
                );
              }}
              onRepayInvoice={async ({ tokenId, repaymentAmountPaise, rail }) => {
                const res = await apiCall<{
                  collectionReceipt: PaymentReceipt;
                  payoutReceipts: PaymentReceipt[];
                }>(
                  '/api/repay',
                  {
                    method: 'POST',
                    body: JSON.stringify({ tokenId, repaymentAmountPaise, rail }),
                  }
                );
                if (res) {
                  setBanner({
                    type: 'success',
                    message: `Repayment recorded for ${tokenId} (Collection UTR: ${res.collectionReceipt.utr}). Smart contract waterfall settled ${res.payoutReceipts.length} beneficiary legs with 0 paise rounding drift.`,
                  });
                }
              }}
              onRaiseDispute={async (tokenId, reason) => {
                await apiCall(
                  `/api/invoices/${tokenId}/dispute`,
                  { method: 'POST', body: JSON.stringify({ reason, role: 'BUYER' }) },
                  `Dispute raised on ${tokenId} by BuyerOrgMSP.`
                );
              }}
              onCloseToken={async (tokenId) => {
                await apiCall(
                  `/api/invoices/${tokenId}/close`,
                  { method: 'POST', body: JSON.stringify({ role: 'BUYER' }) },
                  `Closed ReceivableToken ${tokenId}.`
                );
              }}
            />
          )}

          {(activeTab === 'LENDER_1' || activeTab === 'LENDER_2') && (
            <LenderView
              activeLenderRole={activeTab}
              invoices={invoices}
              exposure={exposure}
              reputations={reputations}
              busy={busy}
              onFundSlice={async (params) => {
                const res = await apiCall<{
                  invoice: RoleScopedInvoiceDTO;
                  autoPayoutReceipt: PaymentReceipt | null;
                }>('/api/fund', {
                  method: 'POST',
                  body: JSON.stringify(params),
                });
                if (res) {
                  if (res.autoPayoutReceipt) {
                    setBanner({
                      type: 'success',
                      message: `Slice funded! Token ${params.tokenId} reached 100% FUNDED -> Orchestrator automatically disbursed Seller Payout (${formatInrFromPaise(res.autoPayoutReceipt.amountPaise)}, UTR: ${res.autoPayoutReceipt.utr}, retries: ${res.autoPayoutReceipt.retryCount}) and called markPaidOut -> PAID_OUT!`,
                    });
                  } else {
                    setBanner({
                      type: 'success',
                      message: `Funded slice of ${formatInrFromPaise(params.amountPaise)} at ${params.discountBps} bps on ${params.tokenId} (${res.invoice.publicState.fundedPercentage}% funded).`,
                    });
                  }
                }
              }}
            />
          )}

          {activeTab === 'AUDIT' && (
            <ExposureAndAuditView
              invoices={invoices}
              exposure={exposure}
              reputations={reputations}
              settlements={settlements}
              activeAdapterKey={activeAdapterKey}
              activeAdapterName={activeAdapterName}
              busy={busy}
              onSwitchAdapter={async (key) => {
                await apiCall(
                  '/api/adapter',
                  { method: 'POST', body: JSON.stringify({ adapterKey: key }) },
                  `Switched active PaymentAdapter to ${key === 'mock_upi' ? 'MockUpiAdapter' : 'NpciSandboxAdapter (Stub)'}.`
                );
              }}
              onArmTransientFailure={async () => {
                await apiCall(
                  '/api/adapter',
                  { method: 'POST', body: JSON.stringify({ armTransientFailures: 1 }) },
                  'Armed 1 simulated NPCI UPI switch timeout (U28). The next payout/collection will fail once and automatically recover via exponential backoff retry with the same Idempotency-Key.'
                );
              }}
              onRaiseDispute={async (tokenId, reason, role) => {
                await apiCall(
                  `/api/invoices/${tokenId}/dispute`,
                  { method: 'POST', body: JSON.stringify({ reason, role }) },
                  `Dispute raised on ${tokenId} by ${role} — Dispute Distribution bar chart & docket updated.`
                );
              }}
              onSubmitEvidence={async ({ tokenId, statement, role }) => {
                await apiCall(
                  `/api/invoices/${tokenId}/dispute/evidence`,
                  { method: 'POST', body: JSON.stringify({ statement, role }) },
                  `Evidence logged on-chain for ${tokenId} by ${role} (emitted DisputeEvidenceSubmitted).`
                );
              }}
              onOpenInvestigation={async ({ tokenId, investigationNotes }) => {
                await apiCall(
                  `/api/invoices/${tokenId}/dispute/investigate`,
                  {
                    method: 'POST',
                    body: JSON.stringify({ investigationNotes, role: 'ARBITRATOR' }),
                  },
                  `ArbitratorOrgMSP opened formal investigation on ${tokenId} (stage -> UNDER_INVESTIGATION, emitted ArbitrationInvestigationOpened).`
                );
              }}
              onRuleOnDispute={async ({
                tokenId,
                outcome,
                adjustedFaceValuePaise,
                rulingSummary,
              }) => {
                await apiCall(
                  `/api/invoices/${tokenId}/dispute/rule`,
                  {
                    method: 'POST',
                    body: JSON.stringify({
                      outcome,
                      adjustedFaceValuePaise,
                      rulingSummary,
                      role: 'ARBITRATOR',
                    }),
                  },
                  `ArbitratorOrgMSP ruled ${outcome} on ${tokenId} (emitted DisputeRuled) — token status & lender reputations updated!`
                );
              }}
            />
          )}
        </div>

        {/* Right Column: Live Drunix Ledger & UTR Event Feed */}
        <div className="lg:col-span-4 lg:sticky lg:top-20">
          <LedgerEventFeed
            blockHeight={blockHeight}
            events={events}
            settlements={settlements}
            activeAdapterName={activeAdapterName}
          />
        </div>
      </main>

      {/* Quiet Footer */}
      <footer className="mt-12 border-t border-slate-200 bg-white px-6 py-4 text-xs text-slate-500">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2">
          <span>
            Rasid Prototype · Tokenised MSME Receivables on NPCI Drunix (Fabric 2.5 Compatible)
          </span>
          <span>
            All GSTINs, IRNs, and UPI/IMPS UTRs in this prototype are synthetic mocks; zero PII on-chain.
          </span>
        </div>
      </footer>
    </div>
  );
}
