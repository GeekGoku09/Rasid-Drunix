import React, { useState } from 'react';
import {
  BuyerExposureSummary,
  LenderReputationProfile,
  RoleScopedInvoiceDTO,
  formatInrFromPaise,
  formatPaiseExact,
} from '../types/rasid.ts';
import { LenderReputationPanel } from './LenderReputationPanel.tsx';
import { StatusTimeline } from './StatusTimeline.tsx';

export const LenderView: React.FC<{
  activeLenderRole: 'LENDER_1' | 'LENDER_2';
  invoices: RoleScopedInvoiceDTO[];
  exposure: BuyerExposureSummary[];
  reputations: LenderReputationProfile[];
  onFundSlice: (params: {
    tokenId: string;
    lenderRole: 'LENDER_1' | 'LENDER_2';
    amountPaise: number;
    discountBps: number;
    rail: 'UPI' | 'IMPS';
  }) => Promise<void>;
  busy: boolean;
}> = ({ activeLenderRole, invoices, exposure, reputations, onFundSlice, busy }) => {
  const [discountBpsByToken, setDiscountBpsByToken] = useState<Record<string, string>>({});
  const [sliceRupeesByToken, setSliceRupeesByToken] = useState<Record<string, string>>({});
  const [rail, setRail] = useState<'UPI' | 'IMPS'>('UPI');

  const lenderMsp = activeLenderRole === 'LENDER_1' ? 'Lender1OrgMSP' : 'Lender2OrgMSP';
  const activeRep = reputations.find((r) => r.lenderOrg === lenderMsp);
  const lenderTitle =
    activeLenderRole === 'LENDER_1'
      ? 'SIDBI MSME Factoring Desk (Lender 1 · Lender1OrgMSP)'
      : 'Kotak Trade Receivables Fund (Lender 2 · Lender2OrgMSP)';
  const defaultRateBps = activeRep
    ? String(activeRep.recommendedDiscountBps)
    : activeLenderRole === 'LENDER_1'
    ? '150'
    : '180';

  const parentInvoices = invoices.filter((i) => !i.publicState.isChildToken);
  const openInvoices = parentInvoices.filter(
    (i) => i.publicState.status === 'OFFERED' || i.publicState.status === 'ACCEPTED'
  );
  const fundedPortfolio = parentInvoices.filter((i) =>
    i.privateDetails?.slices.some((s) => s.lenderOrg === lenderMsp)
  );

  return (
    <div className="space-y-8">
      {/* Section 1: Open Invoices Marketplace */}
      <section className="border border-slate-200 bg-white p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              01. Open Receivables for Fractional Slice Funding ({openInvoices.length})
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Active Desk: <strong className="text-slate-900">{lenderTitle}</strong> · When slices
              reach 100% of face value, the Orchestrator automatically executes Seller Payout via{' '}
              <span className="font-mono">{rail}</span> and calls{' '}
              <span className="font-mono">markPaidOut</span>.
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded">
            <button
              type="button"
              onClick={() => setRail('UPI')}
              className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                rail === 'UPI'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Auto-Payout Rail: UPI
            </button>
            <button
              type="button"
              onClick={() => setRail('IMPS')}
              className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                rail === 'IMPS'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Auto-Payout Rail: IMPS
            </button>
          </div>
        </div>

        {openInvoices.length === 0 ? (
          <div className="p-6 text-xs text-slate-500 bg-slate-50 border border-slate-200 text-center">
            No open invoices currently in OFFERED or ACCEPTED state. Accept a pending invoice in the
            Buyer Desk or upload a new E-Invoice in the Seller Desk.
          </div>
        ) : (
          <div className="space-y-5">
            {openInvoices.map((inv) => {
              const pub = inv.publicState;
              const priv = inv.privateDetails!;
              const remainingPaise = priv.faceValuePaise - priv.fundedFacePaise;
              const defaultSliceRupees = String(
                Math.round(
                  (activeLenderRole === 'LENDER_1' && priv.fundedFacePaise === 0
                    ? priv.faceValuePaise * 0.6
                    : remainingPaise) / 100
                )
              );
              const sliceRupees = sliceRupeesByToken[pub.id] ?? defaultSliceRupees;
              const rateBps = discountBpsByToken[pub.id] ?? defaultRateBps;
              const enteredPaise = Math.round((Number(sliceRupees) || 0) * 100);

              return (
                <div key={pub.id} className="p-5 border border-slate-200 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2 text-sm">
                        <span className="font-mono font-bold text-slate-900">{pub.id}</span>
                        <span className="text-slate-400">·</span>
                        <span className="font-semibold text-slate-800">{priv.invoiceNumber}</span>
                        <span className="text-slate-400">·</span>
                        <span className="text-xs text-slate-600">
                          Obligor Buyer: <strong className="text-slate-900">{priv.buyerName}</strong>{' '}
                          (<span className="font-mono">{priv.buyerGstin}</span>)
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 mt-1">
                        Seller: {priv.sellerName} · Due: <span className="font-mono">{pub.dueDate}</span>{' '}
                        · Max Seller Discount Cap: <span className="font-mono">{priv.maxDiscountBps} bps</span>
                      </div>
                    </div>

                    <div className="text-right">
                      <div className="text-sm font-mono font-bold tabular-nums text-slate-900">
                        Remaining: {formatInrFromPaise(remainingPaise)} /{' '}
                        {formatInrFromPaise(priv.faceValuePaise)}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500">
                        {pub.fundedPercentage}% Funded ({formatPaiseExact(remainingPaise)} available)
                      </div>
                    </div>
                  </div>

                  {/* Progress Bar */}
                  <div className="w-full h-2 bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-slate-900 transition-transform duration-150 origin-left"
                      style={{ transform: `scaleX(${Math.min(1, pub.fundedPercentage / 100)})` }}
                    />
                  </div>

                  {/* Slice Funding Controls */}
                  <div className="p-4 bg-slate-50 border border-slate-200 space-y-3">
                    {activeRep && (
                      <div className="pb-2 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div>
                          <span className="font-semibold text-slate-900">
                            Reputation Privilege ({activeRep.tier} · Score {activeRep.reputationScore})
                          </span>
                          <span className="mx-1.5 text-slate-400">·</span>
                          <span className="text-slate-600">
                            Max Single-Slice Cap:{' '}
                            <span className="font-mono font-semibold text-slate-900">
                              {(activeRep.maxSingleSliceShareBps / 100).toFixed(0)}%
                            </span>
                          </span>
                          <span className="mx-1.5 text-slate-400">·</span>
                          <span className="text-slate-600">
                            Risk Spread:{' '}
                            <span className="font-mono font-semibold text-emerald-800">
                              {activeRep.riskPremiumSpreadBps <= 0
                                ? `${activeRep.riskPremiumSpreadBps} bps Rebate`
                                : `+${activeRep.riskPremiumSpreadBps} bps`}
                            </span>
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const maxRepPaise = Math.min(
                              remainingPaise,
                              Math.round(
                                (priv.faceValuePaise * activeRep.maxSingleSliceShareBps) / 10000
                              )
                            );
                            setSliceRupeesByToken((prev) => ({
                              ...prev,
                              [pub.id]: String(Math.round(maxRepPaise / 100)),
                            }));
                            setDiscountBpsByToken((prev) => ({
                              ...prev,
                              [pub.id]: String(activeRep.recommendedDiscountBps),
                            }));
                          }}
                          className="px-2.5 py-1 text-[11px] font-medium bg-emerald-900 text-white rounded hover:bg-emerald-800 transition-colors whitespace-nowrap"
                        >
                          Apply Reputation-Optimal Terms ({activeRep.recommendedDiscountBps} bps)
                        </button>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900">
                        Commit Fractional Funding Slice ({lenderMsp})
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setSliceRupeesByToken((prev) => ({
                              ...prev,
                              [pub.id]: String(Math.round((priv.faceValuePaise * 0.6) / 100)),
                            }))
                          }
                          className="px-2.5 py-1 text-[11px] font-mono border border-slate-300 bg-white text-slate-800 rounded hover:bg-slate-100 whitespace-nowrap"
                        >
                          60% Slice ({formatInrFromPaise(Math.round(priv.faceValuePaise * 0.6))})
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setSliceRupeesByToken((prev) => ({
                              ...prev,
                              [pub.id]: String(Math.round((priv.faceValuePaise * 0.4) / 100)),
                            }))
                          }
                          className="px-2.5 py-1 text-[11px] font-mono border border-slate-300 bg-white text-slate-800 rounded hover:bg-slate-100 whitespace-nowrap"
                        >
                          40% Slice ({formatInrFromPaise(Math.round(priv.faceValuePaise * 0.4))})
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setSliceRupeesByToken((prev) => ({
                              ...prev,
                              [pub.id]: String(Math.round(remainingPaise / 100)),
                            }))
                          }
                          className="px-2.5 py-1 text-[11px] font-mono border border-slate-300 bg-white text-slate-800 rounded hover:bg-slate-100 whitespace-nowrap"
                        >
                          100% Remaining ({formatInrFromPaise(remainingPaise)})
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            onFundSlice({
                              tokenId: pub.id,
                              lenderRole: activeLenderRole,
                              amountPaise: remainingPaise + 1,
                              discountBps: Number(rateBps) || 150,
                              rail,
                            })
                          }
                          className="px-2.5 py-1 text-[11px] font-medium text-amber-900 bg-amber-50 border border-amber-300 rounded hover:bg-amber-100 whitespace-nowrap"
                        >
                          Test Over-Funding Guard (+1 Paise)
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Slice Face Amount (INR)
                        </label>
                        <input
                          type="number"
                          min="100"
                          value={sliceRupees}
                          onChange={(e) =>
                            setSliceRupeesByToken((prev) => ({
                              ...prev,
                              [pub.id]: e.target.value,
                            }))
                          }
                          className="w-full px-3 py-1.5 text-xs font-mono tabular-nums border border-slate-300 bg-white"
                        />
                        <div className="text-[10px] font-mono tabular-nums text-slate-500 mt-0.5">
                          Principal Advanced (90%):{' '}
                          {formatInrFromPaise(Math.floor(enteredPaise * 0.9))}
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Discount Rate (Basis Points · 100 bps = 1.00%)
                        </label>
                        <input
                          type="number"
                          min="10"
                          max="2000"
                          value={rateBps}
                          onChange={(e) =>
                            setDiscountBpsByToken((prev) => ({
                              ...prev,
                              [pub.id]: e.target.value,
                            }))
                          }
                          className="w-full px-3 py-1.5 text-xs font-mono tabular-nums border border-slate-300 bg-white"
                        />
                        <div className="text-[10px] font-mono tabular-nums text-emerald-800 mt-0.5">
                          Discount Yield: +
                          {formatInrFromPaise(
                            Math.floor((Math.floor(enteredPaise * 0.9) * (Number(rateBps) || 0)) / 10000)
                          )}
                        </div>
                      </div>

                      <div>
                        <button
                          type="button"
                          disabled={busy || enteredPaise <= 0}
                          onClick={() =>
                            onFundSlice({
                              tokenId: pub.id,
                              lenderRole: activeLenderRole,
                              amountPaise: enteredPaise,
                              discountBps: Number(rateBps) || 150,
                              rail,
                            })
                          }
                          className="w-full px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded hover:bg-slate-800 transition-colors whitespace-nowrap disabled:opacity-50"
                        >
                          Fund Slice ({formatInrFromPaise(enteredPaise)}) as {activeLenderRole}
                        </button>
                      </div>
                    </div>
                  </div>

                  <StatusTimeline invoice={inv} />
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 2: Lender Reputation & Risk-Premium Engine */}
      <LenderReputationPanel
        reputations={reputations}
        highlightMsp={lenderMsp}
        sectionNumber="02"
      />

      {/* Section 3: Lender Exposure by Buyer (GET /exposure) */}
      <section className="border border-slate-200 bg-white p-6 space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            03. Lender Credit Exposure by Anchor Buyer (GET /exposure)
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Real-time aggregation of active principal + accrued discount claims grouped by Corporate
            Buyer GSTIN across Lender 1 (<span className="font-mono">Lender1OrgMSP</span>) and Lender
            2 (<span className="font-mono">Lender2OrgMSP</span>).
          </p>
        </div>

        <div className="overflow-x-auto border border-slate-200">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2.5 px-3 font-medium">Corporate Buyer (Mock GSTIN)</th>
                <th className="py-2.5 px-3 font-medium text-right">Active / Settled</th>
                <th className="py-2.5 px-3 font-medium text-right">Lender 1 Active Claim</th>
                <th className="py-2.5 px-3 font-medium text-right">Lender 2 Active Claim</th>
                <th className="py-2.5 px-3 font-medium text-right">Total Active Exposure</th>
                <th className="py-2.5 px-3 font-medium text-right">Settled Historical Volume</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {exposure.map((row) => {
                const l1Active =
                  row.lender1PrincipalExposurePaise + row.lender1DiscountExposurePaise;
                const l2Active =
                  row.lender2PrincipalExposurePaise + row.lender2DiscountExposurePaise;
                return (
                  <tr key={row.buyerGstin} className="hover:bg-slate-50/80">
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-slate-900">{row.buyerName}</div>
                      <div className="font-mono text-[11px] text-slate-500">{row.buyerGstin}</div>
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right text-slate-700">
                      {row.activeInvoiceCount} active · {row.settledInvoiceCount} settled
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right text-slate-900">
                      {formatInrFromPaise(l1Active)}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right text-slate-900">
                      {formatInrFromPaise(l2Active)}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right font-semibold text-slate-900">
                      {formatInrFromPaise(row.totalActiveExposurePaise)}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right text-emerald-800 font-medium">
                      {formatInrFromPaise(row.totalSettledVolumePaise)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Section 3: Funded Slices Portfolio */}
      <section className="space-y-4">
        <h2 className="text-lg font-semibold text-slate-900">
          03. {lenderTitle} Funded Receivables Portfolio ({fundedPortfolio.length})
        </h2>
        {fundedPortfolio.map((inv) => (
          <div key={inv.publicState.id} className="border border-slate-200 bg-white p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm">
                <span className="font-mono font-bold text-slate-900">{inv.publicState.id}</span>
                <span className="mx-2 text-slate-400">·</span>
                <span className="font-semibold text-slate-800">
                  {inv.privateDetails?.invoiceNumber}
                </span>
                <span className="mx-2 text-slate-400">·</span>
                <span className="text-xs text-slate-600">
                  Buyer: {inv.privateDetails?.buyerName}
                </span>
              </div>
              <div className="font-mono font-bold tabular-nums text-sm text-slate-900">
                {inv.privateDetails
                  ? formatInrFromPaise(inv.privateDetails.faceValuePaise)
                  : '—'}
              </div>
            </div>
            <StatusTimeline invoice={inv} />
          </div>
        ))}
      </section>
    </div>
  );
};
