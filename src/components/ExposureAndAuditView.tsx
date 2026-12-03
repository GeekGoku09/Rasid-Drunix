import React from 'react';
import {
  ArbitrationOutcome,
  BuyerExposureSummary,
  LenderReputationProfile,
  PaymentReceipt,
  RoleScopedInvoiceDTO,
  RoleView,
  formatInrFromPaise,
  formatPaiseExact,
} from '../types/rasid.ts';
import { ArbitratorDisputePanel } from './ArbitratorDisputePanel.tsx';
import { DisputeDistributionChart } from './DisputeDistributionChart.tsx';
import { LenderReputationPanel } from './LenderReputationPanel.tsx';

export const ExposureAndAuditView: React.FC<{
  invoices: RoleScopedInvoiceDTO[];
  exposure: BuyerExposureSummary[];
  reputations: LenderReputationProfile[];
  settlements: PaymentReceipt[];
  activeAdapterKey: 'mock_upi' | 'npci_sandbox';
  activeAdapterName: string;
  onSwitchAdapter: (key: 'mock_upi' | 'npci_sandbox') => Promise<void>;
  onArmTransientFailure: () => Promise<void>;
  onRaiseDispute?: (tokenId: string, reason: string, role: RoleView) => Promise<void>;
  onSubmitEvidence: (params: {
    tokenId: string;
    statement: string;
    role: RoleView;
  }) => Promise<void>;
  onOpenInvestigation: (params: {
    tokenId: string;
    investigationNotes: string;
  }) => Promise<void>;
  onRuleOnDispute: (params: {
    tokenId: string;
    outcome: ArbitrationOutcome;
    adjustedFaceValuePaise: number;
    rulingSummary: string;
  }) => Promise<void>;
  busy: boolean;
}> = ({
  invoices,
  exposure,
  reputations,
  settlements,
  activeAdapterKey,
  activeAdapterName,
  onSwitchAdapter,
  onArmTransientFailure,
  onRaiseDispute,
  onSubmitEvidence,
  onOpenInvestigation,
  onRuleOnDispute,
  busy,
}) => {
  return (
    <div className="space-y-8">
      {/* Section 1: Swappable UPI/IMPS Payment Adapter & Retry Resilience Control */}
      <section className="border border-slate-200 bg-white p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              01. Swappable UPI / IMPS Payment Adapter & Retry-With-Backoff Control
            </h2>
            <p className="text-xs text-slate-600 mt-1">
              Active Implementation: <span className="font-mono font-semibold text-slate-900">{activeAdapterName}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded">
              <button
                type="button"
                disabled={busy}
                onClick={() => onSwitchAdapter('mock_upi')}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  activeAdapterKey === 'mock_upi'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                MockUpiAdapter (Default)
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onSwitchAdapter('npci_sandbox')}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  activeAdapterKey === 'npci_sandbox'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                NpciSandboxAdapter (Stub)
              </button>
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={onArmTransientFailure}
              className="px-3 py-2 text-xs font-medium text-amber-950 bg-amber-50 border border-amber-300 rounded hover:bg-amber-100 transition-colors whitespace-nowrap"
            >
              Inject 1 Transient UPI Switch Timeout (Test Backoff Retry)
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="p-3.5 border border-slate-200 bg-slate-50/60">
            <div className="font-semibold text-slate-900">Idempotency Key Guard</div>
            <p className="text-slate-600 mt-1">
              Every payout and collection call supplies a deterministic key (
              <span className="font-mono">IDEMP-SELLER-PAYOUT-…</span>). Duplicate calls return the
              original UTR without double-debiting.
            </p>
          </div>
          <div className="p-3.5 border border-slate-200 bg-slate-50/60">
            <div className="font-semibold text-slate-900">Exponential Backoff Retries</div>
            <p className="text-slate-600 mt-1">
              Transient NPCI switch timeouts (<span className="font-mono">U28 / U69</span>) are
              automatically retried up to 3 times with <span className="font-mono">2^n</span> backoff
              using the same idempotency key.
            </p>
          </div>
          <div className="p-3.5 border border-slate-200 bg-slate-50/60">
            <div className="font-semibold text-slate-900">UTR Reconciliation Before State Commit</div>
            <p className="text-slate-600 mt-1">
              Orchestrator verifies every UTR via <span className="font-mono">reconcileByUtr(utr)</span>{' '}
              before invoking <span className="font-mono">markPaidOut</span> or settling waterfall legs.
            </p>
          </div>
        </div>
      </section>

      {/* Section 2: Lender Reputation & Risk-Premium Engine */}
      <LenderReputationPanel reputations={reputations} sectionNumber="02" />

      {/* Section 3: Dispute Distribution Bar Chart Across Buyers & Lenders */}
      <DisputeDistributionChart
        invoices={invoices}
        onRaiseDispute={onRaiseDispute}
        busy={busy}
      />

      {/* Section 4: Formal Chaincode Dispute Resolution & Arbitration Desk (ArbitratorOrgMSP) */}
      <ArbitratorDisputePanel
        invoices={invoices}
        busy={busy}
        onSubmitEvidence={onSubmitEvidence}
        onOpenInvestigation={onOpenInvestigation}
        onRuleOnDispute={onRuleOnDispute}
        sectionNumber="04"
      />

      {/* Section 5: Mocked vs. Real Transparency Matrix (Guardrail Requirement) */}
      <section className="border border-slate-200 bg-white p-6 space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            05. Prototype Guardrails: Mocked vs. Real Component Matrix
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Explicit disclosure of real vs. simulated components in this hackathon prototype. No real
            PAN, Aadhaar, GSTIN, or personal data is accepted or written on-chain.
          </p>
        </div>

        <div className="overflow-x-auto border border-slate-200">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-700">
              <tr>
                <th className="py-2.5 px-3 font-medium">Subsystem / Layer</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-3 font-medium">Implementation Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              <tr>
                <td className="py-2.5 px-3 font-semibold text-slate-900">
                  ReceivableToken Chaincode & Waterfall Math
                </td>
                <td className="py-2.5 px-3 font-mono font-semibold text-emerald-800">REAL</td>
                <td className="py-2.5 px-3 text-slate-700">
                  Full TypeScript contract (<span className="font-mono">chaincode/src/receivableToken.ts</span>)
                  enforcing duplicate IRN guard, MSP role checks, over-funding guard, child token carving,
                  and BigInt Largest-Remainder paise waterfall math.
                </td>
              </tr>
              <tr>
                <td className="py-2.5 px-3 font-semibold text-slate-900">
                  Drunix / Fabric 2.5 Network & PDC
                </td>
                <td className="py-2.5 px-3 font-mono font-semibold text-amber-800">
                  PORTABLE + SIMULATED IN-BROWSER
                </td>
                <td className="py-2.5 px-3 text-slate-700">
                  Includes full <span className="font-mono">docker-compose.yml</span> +{' '}
                  <span className="font-mono">collections_config.json</span> for stock Fabric 2.5.9 /
                  Drunix peers, paired with an in-process <span className="font-mono">DrunixLedgerState</span>{' '}
                  simulator for instant browser & CLI demo execution.
                </td>
              </tr>
              <tr>
                <td className="py-2.5 px-3 font-semibold text-slate-900">
                  GSTN NIC E-Invoice Verification
                </td>
                <td className="py-2.5 px-3 font-mono font-semibold text-amber-800">
                  MOCKED (MockEInvoiceVerifier)
                </td>
                <td className="py-2.5 px-3 text-slate-700">
                  Simulates NIC IRP Ack number generation, blocks real PAN/Aadhaar patterns, stores
                  canonical JSON off-chain, and commits only SHA-256 <span className="font-mono">docHash</span>{' '}
                  and <span className="font-mono">irnHash</span> on-chain.
                </td>
              </tr>
              <tr>
                <td className="py-2.5 px-3 font-semibold text-slate-900">
                  UPI 2.0 / IMPS Payout & Collection Switch
                </td>
                <td className="py-2.5 px-3 font-mono font-semibold text-amber-800">
                  MOCKED (MockUpiAdapter) + STUB (NpciSandboxAdapter)
                </td>
                <td className="py-2.5 px-3 text-slate-700">
                  Generates synthetic UTRs (<span className="font-mono">UPI… / IMPS…</span>), simulates
                  switch latency & transient timeouts, and enforces real idempotency keys, exponential
                  backoff retries, and UTR reconciliation.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Section 4: Detailed Buyer Exposure & Settlement Audit */}
      <section className="border border-slate-200 bg-white p-6 space-y-4">
        <h2 className="text-lg font-semibold text-slate-900">
          04. Off-Chain UTR Settlement & Idempotency Audit Trail ({settlements.length})
        </h2>
        <div className="overflow-x-auto border border-slate-200">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-700">
              <tr>
                <th className="py-2 px-3 font-medium">UTR Reference</th>
                <th className="py-2 px-3 font-medium">Leg Type</th>
                <th className="py-2 px-3 font-medium">Idempotency Key</th>
                <th className="py-2 px-3 font-medium">Payer → Payee VPA</th>
                <th className="py-2 px-3 font-medium text-right">Amount (INR / Paise)</th>
                <th className="py-2 px-3 font-medium text-right">Retries</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {settlements.map((s) => (
                <tr key={s.utr} className="hover:bg-slate-50/80">
                  <td className="py-2 px-3 font-mono font-semibold text-emerald-800">{s.utr}</td>
                  <td className="py-2 px-3 font-mono text-slate-800">{s.legType}</td>
                  <td className="py-2 px-3 font-mono text-slate-600">{s.idempotencyKey}</td>
                  <td className="py-2 px-3 font-mono text-slate-700">
                    {s.payerVpa} → {s.payeeVpa}
                  </td>
                  <td className="py-2 px-3 font-mono tabular-nums text-right font-semibold text-slate-900">
                    {formatInrFromPaise(s.amountPaise)} ({formatPaiseExact(s.amountPaise)})
                  </td>
                  <td className="py-2 px-3 font-mono tabular-nums text-right text-slate-700">
                    {s.retryCount}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
