import React, { useState } from 'react';
import {
  LenderReputationProfile,
  formatInrFromPaise,
} from '../types/rasid.ts';

export const LenderReputationPanel: React.FC<{
  reputations: LenderReputationProfile[];
  highlightMsp?: string;
  sectionNumber?: string;
}> = ({ reputations, highlightMsp, sectionNumber = '00' }) => {
  const [expandedHistoryMsp, setExpandedHistoryMsp] = useState<string | null>(
    highlightMsp ?? null
  );

  const formatSpread = (bps: number) => {
    if (bps < 0) return `${bps} bps (Rebate)`;
    if (bps > 0) return `+${bps} bps (Surcharge)`;
    return '0 bps (Baseline)';
  };

  return (
    <section className="border border-slate-200 bg-white p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-baseline justify-between gap-4 pb-3 border-b border-slate-200">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            {sectionNumber}. Drunix On-Chain Lender Reputation & Risk-Premium Engine
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Tracks slice funding execution, timely waterfall repayments, competitive MSME discount
            pricing, and dispute friction on-chain (<span className="font-mono">REPUTATION_*</span>)
            to dynamically govern tranche allocation caps and risk-premium spreads.
          </p>
        </div>
        <div className="text-xs font-mono text-slate-500 tabular-nums">
          Scale: 300–1000 · Base: 650 pts
        </div>
      </div>

      {/* Lender Scorecards Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {reputations.map((rep) => {
          const isHighlighted = highlightMsp === rep.lenderOrg;
          const isHistoryOpen = expandedHistoryMsp === rep.lenderOrg;
          const scorePct = Math.max(
            5,
            Math.min(100, Math.round(((rep.reputationScore - 300) / 700) * 100))
          );
          const timelyRatio =
            rep.settledSlicesCount > 0
              ? Math.round((rep.timelyRepaidSlicesCount / rep.settledSlicesCount) * 100)
              : 100;

          return (
            <div
              key={rep.lenderOrg}
              className={`p-5 border space-y-4 ${
                isHighlighted
                  ? 'border-slate-900 bg-slate-50/40'
                  : 'border-slate-200 bg-white'
              }`}
            >
              {/* Top Row: Name, MSP, Score & Tier */}
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900">
                      {rep.lenderName}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5 font-mono">
                    MSP: {rep.lenderOrg} · Tier:{' '}
                    <span className="font-semibold text-slate-900">{rep.tier}</span>
                  </div>
                </div>

                <div className="text-right">
                  <div className="text-2xl font-mono font-bold tabular-nums text-slate-900">
                    {rep.reputationScore}
                    <span className="text-xs font-normal text-slate-400"> / 1000</span>
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-emerald-800 font-medium">
                    Spread: {formatSpread(rep.riskPremiumSpreadBps)}
                  </div>
                </div>
              </div>

              {/* Reputation Score Bar */}
              <div className="space-y-1">
                <div className="w-full h-2.5 bg-slate-100 border border-slate-200 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-150 ${
                      rep.reputationScore >= 820
                        ? 'bg-emerald-800'
                        : rep.reputationScore >= 720
                        ? 'bg-slate-900'
                        : rep.reputationScore >= 600
                        ? 'bg-slate-600'
                        : 'bg-amber-700'
                    }`}
                    style={{ width: `${scorePct}%` }}
                  />
                </div>
                <div className="flex justify-between text-[10px] font-mono text-slate-500 tabular-nums">
                  <span>300 (Watchlist)</span>
                  <span>600 (Silver)</span>
                  <span>720 (Gold)</span>
                  <span>820+ (Platinum Prime)</span>
                </div>
              </div>

              {/* Factor Breakdown Row */}
              <div className="p-3 bg-slate-50 border border-slate-200 space-y-2">
                <div className="text-[11px] font-semibold text-slate-800">
                  On-Chain Scoring Formula Breakdown
                </div>
                <div className="grid grid-cols-5 gap-2 text-[11px] font-mono tabular-nums">
                  <div>
                    <div className="text-slate-500">Base</div>
                    <div className="font-semibold text-slate-900">
                      {rep.scoreBreakdown.baseScore}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Funding</div>
                    <div className="font-semibold text-emerald-800">
                      +{rep.scoreBreakdown.fundingActivityBonus}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Timely Repay</div>
                    <div className="font-semibold text-emerald-800">
                      +{rep.scoreBreakdown.timelyRepaymentBonus}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Rate Bonus</div>
                    <div className="font-semibold text-emerald-800">
                      +{rep.scoreBreakdown.competitiveRateBonus}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Disputes</div>
                    <div className="font-semibold text-red-800">
                      -{rep.scoreBreakdown.disputePenalty}
                    </div>
                  </div>
                </div>
              </div>

              {/* Tracked Reliability Metrics */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div className="p-2.5 border border-slate-200">
                  <div className="text-[11px] text-slate-500">Slices Funded</div>
                  <div className="font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
                    {rep.totalSlicesFunded} ({rep.completedFullFundings} full)
                  </div>
                </div>
                <div className="p-2.5 border border-slate-200">
                  <div className="text-[11px] text-slate-500">Timely Repaid</div>
                  <div className="font-mono font-semibold tabular-nums text-emerald-800 mt-0.5">
                    {rep.timelyRepaidSlicesCount}/{rep.settledSlicesCount} ({timelyRatio}%)
                  </div>
                </div>
                <div className="p-2.5 border border-slate-200">
                  <div className="text-[11px] text-slate-500">Principal Deployed</div>
                  <div className="font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
                    {formatInrFromPaise(rep.totalPrincipalFundedPaise)}
                  </div>
                </div>
                <div className="p-2.5 border border-slate-200">
                  <div className="text-[11px] text-slate-500">Avg Discount / Disputes</div>
                  <div className="font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
                    {rep.averageDiscountBps} bps · {rep.disputedSlicesCount} disp
                  </div>
                </div>
              </div>

              {/* Funding Opportunities & Risk Premium Impact */}
              <div className="pt-2 border-t border-slate-200 space-y-1.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-slate-600">Unlocked Opportunity Window:</span>
                  <span className="font-mono font-semibold text-slate-900">
                    Max Single-Slice Allocation: {(rep.maxSingleSliceShareBps / 100).toFixed(0)}% ·
                    Optimal Rate: {rep.recommendedDiscountBps} bps
                  </span>
                </div>
                <div className="text-[11px] text-slate-600">
                  {rep.priorityTrancheAccess}
                </div>
              </div>

              {/* Expandable Reputation Score Ledger Log */}
              <div className="pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() =>
                    setExpandedHistoryMsp(isHistoryOpen ? null : rep.lenderOrg)
                  }
                  className="text-xs font-medium text-slate-700 hover:text-slate-900 underline whitespace-nowrap"
                >
                  {isHistoryOpen
                    ? 'Hide On-Chain Reputation Score Log'
                    : `Inspect On-Chain Reputation Score Log (${rep.history.length} events)`}
                </button>

                {isHistoryOpen && (
                  <div className="mt-2.5 border border-slate-200 divide-y divide-slate-200 max-h-48 overflow-y-auto bg-white">
                    {rep.history.length === 0 ? (
                      <div className="p-3 text-xs text-slate-500">
                        No reputation events recorded yet.
                      </div>
                    ) : (
                      rep.history.map((h) => (
                        <div
                          key={h.eventId}
                          className="px-3 py-2 flex items-center justify-between gap-2 text-[11px]"
                        >
                          <div>
                            <span className="font-mono font-semibold text-slate-900">
                              {h.tokenId}
                            </span>
                            <span className="mx-1.5 text-slate-400">·</span>
                            <span className="text-slate-700">{h.description}</span>
                          </div>
                          <div className="font-mono tabular-nums shrink-0">
                            <span
                              className={
                                h.scoreDelta >= 0
                                  ? 'text-emerald-800 font-semibold'
                                  : 'text-red-800 font-semibold'
                              }
                            >
                              {h.scoreDelta >= 0 ? `+${h.scoreDelta}` : h.scoreDelta} pts
                            </span>{' '}
                            <span className="text-slate-500">→ {h.resultingScore}</span>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
