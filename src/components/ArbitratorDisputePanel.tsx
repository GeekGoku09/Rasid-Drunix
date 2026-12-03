import React, { useState } from 'react';
import {
  ArbitrationOutcome,
  RoleScopedInvoiceDTO,
  RoleView,
  formatInrFromPaise,
  formatPaiseExact,
} from '../types/rasid.ts';

export const ArbitratorDisputePanel: React.FC<{
  invoices: RoleScopedInvoiceDTO[];
  busy: boolean;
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
  sectionNumber?: string;
}> = ({
  invoices,
  busy,
  onSubmitEvidence,
  onOpenInvestigation,
  onRuleOnDispute,
  sectionNumber = '04',
}) => {
  const casesWithDisputeHistory = invoices.filter(
    (inv) => !inv.publicState.isChildToken && Boolean(inv.publicState.disputeCase)
  );

  const activeDisputedCases = casesWithDisputeHistory.filter(
    (inv) => inv.publicState.status === 'DISPUTED'
  );
  const resolvedDisputedCases = casesWithDisputeHistory.filter(
    (inv) => inv.publicState.status !== 'DISPUTED'
  );

  const [evidenceInputs, setEvidenceInputs] = useState<
    Record<string, { role: RoleView; statement: string }>
  >({});

  const [investigationNotesMap, setInvestigationNotesMap] = useState<Record<string, string>>({});

  const [rulingInputs, setRulingInputs] = useState<
    Record<
      string,
      {
        outcome: ArbitrationOutcome;
        adjustedInr: string;
        summary: string;
      }
    >
  >({});

  const getEvidenceDraft = (tokenId: string) =>
    evidenceInputs[tokenId] ?? {
      role: 'SELLER',
      statement:
        'Seller counter-evidence: Signed NIC e-Waybill + third-party quality inspection certificate attached.',
    };

  const getInvestigationNotes = (tokenId: string, defaultNotes?: string) =>
    investigationNotesMap[tokenId] ??
    defaultNotes ??
    'ArbitratorOrgMSP opened formal docket; cross-checking NIC e-Invoice hash, e-Waybill GPS logs, and Buyer GRN.';

  const getRulingDraft = (inv: RoleScopedInvoiceDTO) => {
    const tokenId = inv.publicState.id;
    const existing = rulingInputs[tokenId];
    if (existing) return existing;

    const facePaise = inv.privateDetails?.faceValuePaise ?? 100_000_000;
    const claimedDeduction = inv.publicState.disputeCase?.claimedDeductionPaise ?? 10_000_000;
    const defaultAdjustedPaise = Math.max(10_000_000, facePaise - claimedDeduction);

    return {
      outcome: 'DISPUTE_REJECTED_RESTORE' as ArbitrationOutcome,
      adjustedInr: String(Math.round(defaultAdjustedPaise / 100)),
      summary:
        'Arbitrator verified NABL lab certificate & e-Waybill delivery proof; dispute dismissed and receivable restored.',
    };
  };

  return (
    <section className="border border-slate-200 bg-white p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            {sectionNumber}. Formal Chaincode Dispute Resolution & Arbitration Desk (
            <span className="font-mono text-base">ArbitratorOrgMSP</span>)
          </h2>
          <p className="text-xs text-slate-600 mt-1">
            Enforces on-chain dispute investigation and binding arbitration rulings inside{' '}
            <span className="font-mono text-slate-900">ReceivableTokenContract</span>. Every stage
            transition emits a cryptographic chaincode event (
            <span className="font-mono">DisputeRaised</span>,{' '}
            <span className="font-mono">DisputeEvidenceSubmitted</span>,{' '}
            <span className="font-mono">ArbitrationInvestigationOpened</span>,{' '}
            <span className="font-mono">DisputeRuled</span>).
          </p>
        </div>

        <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
          <div className="px-3 py-1.5 border border-red-300 bg-red-50 text-red-900 font-semibold">
            Active Disputes: {activeDisputedCases.length}
          </div>
          <div className="px-3 py-1.5 border border-emerald-300 bg-emerald-50 text-emerald-900 font-semibold">
            Arbitrated & Resolved: {resolvedDisputedCases.length}
          </div>
        </div>
      </div>

      {/* State Machine Explainer Strip */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
        <div className="p-3 border border-slate-200 bg-slate-50/70">
          <div className="font-mono font-semibold text-slate-900">01 · raiseDispute</div>
          <p className="text-slate-600 mt-1">
            Transitions token to <span className="font-mono">DISPUTED</span> (
            <span className="font-mono">OPEN_DISPUTE</span>), freezes payouts/repayments, and
            applies temporary dispute penalty to funded lenders.
          </p>
        </div>
        <div className="p-3 border border-slate-200 bg-slate-50/70">
          <div className="font-mono font-semibold text-slate-900">02 · submitDisputeEvidence</div>
          <p className="text-slate-600 mt-1">
            Buyer, Seller, Lenders, or Arbitrator append signed statements with SHA-256{' '}
            <span className="font-mono">docHash</span> to the on-chain docket.
          </p>
        </div>
        <div className="p-3 border border-slate-200 bg-slate-50/70">
          <div className="font-mono font-semibold text-slate-900">
            03 · openArbitrationInvestigation
          </div>
          <p className="text-slate-600 mt-1">
            Strictly <span className="font-mono">ArbitratorOrgMSP</span>. Transitions docket stage
            to <span className="font-mono">UNDER_INVESTIGATION</span>.
          </p>
        </div>
        <div className="p-3 border border-slate-200 bg-slate-50/70">
          <div className="font-mono font-semibold text-slate-900">04 · ruleOnDispute</div>
          <p className="text-slate-600 mt-1">
            Strictly <span className="font-mono">ArbitratorOrgMSP</span>. Restores{' '}
            <span className="font-mono">preDisputeStatus</span> (full or adjusted paise face value)
            or cancels to <span className="font-mono">CLOSED</span>.
          </p>
        </div>
      </div>

      {/* Active Disputed Cases Docket */}
      <div className="space-y-5">
        <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          Active On-Chain Dispute Dockets Requiring Arbitrator Action ({activeDisputedCases.length})
        </div>

        {activeDisputedCases.length === 0 ? (
          <div className="p-6 border border-slate-200 bg-slate-50 text-xs text-slate-600 text-center">
            All disputed tokens have been ruled on by <span className="font-mono">ArbitratorOrgMSP</span>.
            You can raise a new dispute from the chart above or Buyer Desk to test arbitration.
          </div>
        ) : (
          activeDisputedCases.map((inv) => {
            const pub = inv.publicState;
            const priv = inv.privateDetails;
            const dCase = pub.disputeCase!;
            const evDraft = getEvidenceDraft(pub.id);
            const invNotes = getInvestigationNotes(pub.id, dCase.investigationNotes);
            const rulDraft = getRulingDraft(inv);
            const facePaise = priv?.faceValuePaise ?? 0;

            return (
              <div
                key={pub.id}
                className="border-2 border-slate-900 bg-white p-5 space-y-5"
              >
                {/* Case Top Bar */}
                <div className="flex flex-wrap items-start justify-between gap-4 pb-3 border-b border-slate-200">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-bold text-slate-900">
                        {dCase.caseId}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="font-mono text-xs font-semibold text-slate-800">
                        Token: {pub.id}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="text-xs font-medium text-slate-700">
                        {priv?.invoiceNumber} ({priv?.sellerName} → {priv?.buyerName})
                      </span>
                    </div>
                    <div className="text-xs text-slate-600 mt-1">
                      Category:{' '}
                      <span className="font-mono font-semibold text-slate-900">
                        {dCase.category}
                      </span>{' '}
                      · Raised by:{' '}
                      <span className="font-mono font-semibold text-red-800">
                        {dCase.raisedByMsp}
                      </span>{' '}
                      · Pre-Dispute State:{' '}
                      <span className="font-mono font-semibold text-slate-900">
                        {dCase.preDisputeStatus}
                      </span>
                    </div>
                  </div>

                  <div className="text-right font-mono tabular-nums">
                    <div className="inline-block px-2.5 py-1 text-xs font-semibold border border-amber-400 bg-amber-50 text-amber-950">
                      Stage: {dCase.stage}
                    </div>
                    <div className="text-xs text-slate-600 mt-1">
                      Invoice Face Value:{' '}
                      <span className="font-semibold text-slate-900">
                        {formatInrFromPaise(facePaise)}
                      </span>
                      {dCase.claimedDeductionPaise > 0 && (
                        <span className="text-red-800 ml-2">
                          (Claimed Deduction: {formatInrFromPaise(dCase.claimedDeductionPaise)})
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Evidence Trail */}
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-800">
                    On-Chain Cryptographic Evidence Log ({dCase.evidenceLogs.length} entries)
                  </div>
                  <div className="border border-slate-200 divide-y divide-slate-200 bg-slate-50/50">
                    {dCase.evidenceLogs.map((ev) => (
                      <div
                        key={ev.evidenceId}
                        className="px-3 py-2 flex flex-wrap items-start justify-between gap-2 text-xs"
                      >
                        <div className="space-y-0.5">
                          <div>
                            <span className="font-mono font-semibold text-slate-900">
                              {ev.evidenceId}
                            </span>
                            <span className="mx-1.5 text-slate-400">·</span>
                            <span className="font-mono font-semibold text-slate-800">
                              {ev.submittedByMsp}
                            </span>
                            <span className="mx-1.5 text-slate-400">·</span>
                            <span className="text-slate-800">{ev.statement}</span>
                          </div>
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">
                          SHA-256: {ev.docHash.slice(0, 16)}…
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Add Evidence Form */}
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-2 pt-1">
                    <div className="md:col-span-3">
                      <select
                        value={evDraft.role}
                        onChange={(e) =>
                          setEvidenceInputs((prev) => ({
                            ...prev,
                            [pub.id]: {
                              ...evDraft,
                              role: e.target.value as RoleView,
                            },
                          }))
                        }
                        className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 bg-white text-slate-900"
                      >
                        <option value="SELLER">SellerOrgMSP (Seller)</option>
                        <option value="BUYER">BuyerOrgMSP (Buyer)</option>
                        <option value="LENDER_1">Lender1OrgMSP (SIDBI)</option>
                        <option value="LENDER_2">Lender2OrgMSP (Kotak)</option>
                        <option value="ARBITRATOR">ArbitratorOrgMSP (Arbitrator)</option>
                      </select>
                    </div>
                    <div className="md:col-span-6">
                      <input
                        type="text"
                        value={evDraft.statement}
                        onChange={(e) =>
                          setEvidenceInputs((prev) => ({
                            ...prev,
                            [pub.id]: {
                              ...evDraft,
                              statement: e.target.value,
                            },
                          }))
                        }
                        placeholder="Enter evidence statement (hashed on-chain)..."
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 bg-white text-slate-900"
                      />
                    </div>
                    <div className="md:col-span-3">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          onSubmitEvidence({
                            tokenId: pub.id,
                            statement: evDraft.statement,
                            role: evDraft.role,
                          })
                        }
                        className="w-full px-3 py-1.5 text-xs font-medium border border-slate-900 text-slate-900 bg-white hover:bg-slate-100 transition-colors whitespace-nowrap disabled:opacity-50"
                      >
                        Append Evidence (`submitDisputeEvidence`)
                      </button>
                    </div>
                  </div>
                </div>

                {/* Two-Column Arbitrator Actions: Step 1 (Investigate) & Step 2 (Rule on Dispute) */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-2 border-t border-slate-200">
                  {/* Step 1: Open / Update Investigation */}
                  <div className="lg:col-span-5 p-4 border border-slate-200 bg-slate-50/70 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="text-xs font-semibold text-slate-900">
                        Step 1: Arbitrator Investigation (`ArbitratorOrgMSP`)
                      </div>
                      <span className="font-mono text-[11px] text-slate-600">
                        {dCase.stage === 'UNDER_INVESTIGATION'
                          ? 'In Progress'
                          : 'Awaiting Intake'}
                      </span>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Official Investigation Notes
                      </label>
                      <textarea
                        rows={2}
                        value={invNotes}
                        onChange={(e) =>
                          setInvestigationNotesMap((prev) => ({
                            ...prev,
                            [pub.id]: e.target.value,
                          }))
                        }
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 bg-white text-slate-900"
                      />
                    </div>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        onOpenInvestigation({
                          tokenId: pub.id,
                          investigationNotes: invNotes,
                        })
                      }
                      className="w-full px-3 py-2 text-xs font-semibold bg-slate-800 text-white rounded hover:bg-slate-700 transition-colors whitespace-nowrap disabled:opacity-50"
                    >
                      {dCase.stage === 'UNDER_INVESTIGATION'
                        ? 'Update Investigation Docket (`openArbitrationInvestigation`)'
                        : 'Open Formal Investigation (`openArbitrationInvestigation`)'}
                    </button>
                  </div>

                  {/* Step 2: Issue Binding Arbitration Ruling */}
                  <div className="lg:col-span-7 p-4 border border-slate-300 bg-white space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-semibold text-slate-900">
                        Step 2: Issue Binding On-Chain Ruling (`ruleOnDispute` · ArbitratorOrgMSP)
                      </div>
                      <span className="font-mono text-[11px] text-emerald-800 font-medium">
                        Emits `DisputeRuled`
                      </span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Arbitration Ruling Outcome
                        </label>
                        <select
                          value={rulDraft.outcome}
                          onChange={(e) => {
                            const nextOutcome = e.target.value as ArbitrationOutcome;
                            let defaultSummary = rulDraft.summary;
                            if (nextOutcome === 'DISPUTE_REJECTED_RESTORE') {
                              defaultSummary = `Arbitrator dismissed dispute; restored token to ${dCase.preDisputeStatus} at full face value (${formatInrFromPaise(facePaise)}) and reversed lender reputation penalty.`;
                            } else if (nextOutcome === 'PARTIAL_SPLIT_ADJUSTMENT') {
                              defaultSummary = `Arbitrator approved partial commercial deduction; adjusted invoice obligation and restored token to ${dCase.preDisputeStatus} for waterfall settlement.`;
                            } else if (nextOutcome === 'DISPUTE_UPHELD_CANCEL') {
                              defaultSummary =
                                'Arbitrator upheld Buyer claim of critical defect; cancelled receivable obligation and transitioned token to CLOSED.';
                            }
                            setRulingInputs((prev) => ({
                              ...prev,
                              [pub.id]: {
                                ...rulDraft,
                                outcome: nextOutcome,
                                summary: defaultSummary,
                              },
                            }));
                          }}
                          className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 bg-white text-slate-900"
                        >
                          <option value="DISPUTE_REJECTED_RESTORE">
                            1. DISPUTE_REJECTED_RESTORE (Restore {dCase.preDisputeStatus} + Clear Lender Penalty)
                          </option>
                          <option value="PARTIAL_SPLIT_ADJUSTMENT">
                            2. PARTIAL_SPLIT_ADJUSTMENT (Adjust Face Value + Restore {dCase.preDisputeStatus})
                          </option>
                          <option value="DISPUTE_UPHELD_CANCEL">
                            3. DISPUTE_UPHELD_CANCEL (Uphold Buyer Dispute → CLOSED)
                          </option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          {rulDraft.outcome === 'PARTIAL_SPLIT_ADJUSTMENT'
                            ? `Adjusted Face Value (INR · Original ${formatInrFromPaise(facePaise)})`
                            : 'Resulting Token Status After Ruling'}
                        </label>
                        {rulDraft.outcome === 'PARTIAL_SPLIT_ADJUSTMENT' ? (
                          <input
                            type="number"
                            min={1000}
                            max={Math.round(facePaise / 100)}
                            value={rulDraft.adjustedInr}
                            onChange={(e) =>
                              setRulingInputs((prev) => ({
                                ...prev,
                                [pub.id]: {
                                  ...rulDraft,
                                  adjustedInr: e.target.value,
                                },
                              }))
                            }
                            className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-slate-300 bg-white text-slate-900"
                          />
                        ) : (
                          <div className="px-2.5 py-1.5 text-xs font-mono border border-slate-200 bg-slate-50 text-slate-800">
                            {rulDraft.outcome === 'DISPUTE_REJECTED_RESTORE'
                              ? `${dCase.preDisputeStatus} (100% Face Value: ${formatInrFromPaise(facePaise)})`
                              : 'CLOSED (Obligation Cancelled · 0 paise)'}
                          </div>
                        )}
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Arbitrator Ruling Summary (Committed to Public State & Event Payload)
                      </label>
                      <input
                        type="text"
                        value={rulDraft.summary}
                        onChange={(e) =>
                          setRulingInputs((prev) => ({
                            ...prev,
                            [pub.id]: {
                              ...rulDraft,
                              summary: e.target.value,
                            },
                          }))
                        }
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 bg-white text-slate-900"
                      />
                    </div>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        const adjustedPaise =
                          rulDraft.outcome === 'PARTIAL_SPLIT_ADJUSTMENT'
                            ? Math.round(Number(rulDraft.adjustedInr || 0) * 100)
                            : rulDraft.outcome === 'DISPUTE_REJECTED_RESTORE'
                            ? facePaise
                            : 0;
                        onRuleOnDispute({
                          tokenId: pub.id,
                          outcome: rulDraft.outcome,
                          adjustedFaceValuePaise: adjustedPaise,
                          rulingSummary: rulDraft.summary,
                        });
                      }}
                      className="w-full px-4 py-2 text-xs font-semibold bg-emerald-900 text-white rounded hover:bg-emerald-800 transition-colors whitespace-nowrap disabled:opacity-50"
                    >
                      Execute Binding Arbitration Ruling (`ruleOnDispute`)
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Historical / Resolved Arbitration Rulings Log */}
      {resolvedDisputedCases.length > 0 && (
        <div className="space-y-2 pt-2 border-t border-slate-200">
          <div className="text-xs font-semibold text-slate-800">
            Completed Arbitration Rulings Registry ({resolvedDisputedCases.length})
          </div>
          <div className="overflow-x-auto border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2 px-3 font-medium">Ruling / Case ID</th>
                  <th className="py-2 px-3 font-medium">Token / Buyer</th>
                  <th className="py-2 px-3 font-medium">Arbitration Outcome</th>
                  <th className="py-2 px-3 font-medium text-right">Original → Ruled Face Value</th>
                  <th className="py-2 px-3 font-medium">Current Token Status</th>
                  <th className="py-2 px-3 font-medium">Ruling Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {resolvedDisputedCases.map((inv) => {
                  const pub = inv.publicState;
                  const priv = inv.privateDetails;
                  const dCase = pub.disputeCase!;
                  const ruling = dCase.ruling;
                  return (
                    <tr key={pub.id} className="hover:bg-slate-50/80">
                      <td className="py-2 px-3 font-mono">
                        <div className="font-semibold text-slate-900">
                          {ruling?.rulingId ?? dCase.caseId}
                        </div>
                        <div className="text-[11px] text-slate-500">{dCase.caseId}</div>
                      </td>
                      <td className="py-2 px-3">
                        <div className="font-mono font-semibold text-slate-900">{pub.id}</div>
                        <div className="text-[11px] text-slate-600">{priv?.buyerName}</div>
                      </td>
                      <td className="py-2 px-3 font-mono font-semibold text-emerald-900">
                        {ruling?.outcome ?? dCase.stage}
                      </td>
                      <td className="py-2 px-3 font-mono tabular-nums text-right text-slate-900">
                        {ruling ? (
                          <>
                            {formatInrFromPaise(ruling.originalFaceValuePaise)} →{' '}
                            <span className="font-semibold">
                              {formatInrFromPaise(ruling.adjustedFaceValuePaise)}
                            </span>
                            <div className="text-[10px] text-slate-500">
                              {formatPaiseExact(ruling.adjustedFaceValuePaise)}
                            </div>
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-2 px-3 font-mono font-semibold text-slate-900">
                        {pub.status}
                      </td>
                      <td className="py-2 px-3 text-slate-700 max-w-xs">
                        {ruling?.rulingSummary ?? 'Resolved'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
};
