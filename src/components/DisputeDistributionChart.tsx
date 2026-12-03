import React, { useMemo, useState } from 'react';
import {
  RoleScopedInvoiceDTO,
  RoleView,
  formatInrFromPaise,
  formatPaiseExact,
} from '../types/rasid.ts';

type MetricMode = 'VALUE_PAISE' | 'COUNT';
type DimensionFilter = 'BOTH' | 'BUYERS' | 'LENDERS';

interface BuyerDisputeBucket {
  buyerGstin: string;
  buyerName: string;
  disputedCount: number;
  healthyCount: number;
  totalCount: number;
  disputedFacePaise: number;
  healthyFacePaise: number;
  lender1DisputedPaise: number;
  lender2DisputedPaise: number;
  unfundedOrRetentionDisputedPaise: number;
}

interface LenderDisputeBucket {
  lenderKey: string;
  lenderLabel: string;
  mspId: string;
  disputedSliceCount: number;
  healthySliceCount: number;
  disputedPrincipalPaise: number;
  disputedDiscountPaise: number;
  totalDisputedClaimPaise: number;
  healthyClaimPaise: number;
  byBuyer: Array<{
    buyerName: string;
    buyerGstin: string;
    disputedPaise: number;
    sliceCount: number;
  }>;
}

export const DisputeDistributionChart: React.FC<{
  invoices: RoleScopedInvoiceDTO[];
  onRaiseDispute?: (tokenId: string, reason: string, role: RoleView) => Promise<void>;
  busy?: boolean;
}> = ({ invoices, onRaiseDispute, busy = false }) => {
  const [metricMode, setMetricMode] = useState<MetricMode>('VALUE_PAISE');
  const [dimensionFilter, setDimensionFilter] = useState<DimensionFilter>('BOTH');
  const [selectedTokenToDispute, setSelectedTokenToDispute] = useState<string>('');
  const [disputeInitiatorRole, setDisputeInitiatorRole] = useState<RoleView>('BUYER');
  const [disputeReasonInput, setDisputeReasonInput] = useState<string>(
    'Post-funding quality audit variance flagged on goods inspection'
  );

  const parentInvoices = useMemo(
    () => invoices.filter((inv) => !inv.publicState.isChildToken),
    [invoices]
  );

  const disputedInvoices = useMemo(
    () => parentInvoices.filter((inv) => inv.publicState.status === 'DISPUTED'),
    [parentInvoices]
  );

  const disputableCandidates = useMemo(
    () =>
      parentInvoices.filter(
        (inv) =>
          inv.publicState.status !== 'DISPUTED' &&
          inv.publicState.status !== 'CLOSED'
      ),
    [parentInvoices]
  );

  // Aggregate Dispute Distribution across Corporate Buyers
  const buyerBuckets = useMemo<BuyerDisputeBucket[]>(() => {
    const map = new Map<string, BuyerDisputeBucket>();

    for (const inv of parentInvoices) {
      const priv = inv.privateDetails;
      if (!priv) continue;
      const key = priv.buyerGstin;
      let bucket = map.get(key);
      if (!bucket) {
        bucket = {
          buyerGstin: priv.buyerGstin,
          buyerName: priv.buyerName,
          disputedCount: 0,
          healthyCount: 0,
          totalCount: 0,
          disputedFacePaise: 0,
          healthyFacePaise: 0,
          lender1DisputedPaise: 0,
          lender2DisputedPaise: 0,
          unfundedOrRetentionDisputedPaise: 0,
        };
        map.set(key, bucket);
      }

      bucket.totalCount += 1;
      const isDisputed = inv.publicState.status === 'DISPUTED';

      if (isDisputed) {
        bucket.disputedCount += 1;
        bucket.disputedFacePaise += priv.faceValuePaise;

        let l1Claim = 0;
        let l2Claim = 0;
        for (const s of priv.slices) {
          const claim = s.principalPaise + s.discountPaise;
          if (s.lenderOrg === 'Lender1OrgMSP') l1Claim += claim;
          else if (s.lenderOrg === 'Lender2OrgMSP') l2Claim += claim;
        }
        bucket.lender1DisputedPaise += l1Claim;
        bucket.lender2DisputedPaise += l2Claim;
        bucket.unfundedOrRetentionDisputedPaise += Math.max(
          0,
          priv.faceValuePaise - l1Claim - l2Claim
        );
      } else {
        bucket.healthyCount += 1;
        bucket.healthyFacePaise += priv.faceValuePaise;
      }
    }

    return Array.from(map.values()).sort(
      (a, b) => b.disputedFacePaise - a.disputedFacePaise || b.totalCount - a.totalCount
    );
  }, [parentInvoices]);

  // Aggregate Dispute Distribution across Lenders
  const lenderBuckets = useMemo<LenderDisputeBucket[]>(() => {
    const initBucket = (
      lenderKey: string,
      lenderLabel: string,
      mspId: string
    ): LenderDisputeBucket => ({
      lenderKey,
      lenderLabel,
      mspId,
      disputedSliceCount: 0,
      healthySliceCount: 0,
      disputedPrincipalPaise: 0,
      disputedDiscountPaise: 0,
      totalDisputedClaimPaise: 0,
      healthyClaimPaise: 0,
      byBuyer: [],
    });

    const l1 = initBucket(
      'LENDER_1',
      'SIDBI MSME Factoring Desk (Lender 1)',
      'Lender1OrgMSP'
    );
    const l2 = initBucket(
      'LENDER_2',
      'Kotak Trade Receivables Fund (Lender 2)',
      'Lender2OrgMSP'
    );

    const recordBuyerSub = (
      bucket: LenderDisputeBucket,
      buyerName: string,
      buyerGstin: string,
      disputedPaise: number
    ) => {
      const existing = bucket.byBuyer.find((b) => b.buyerGstin === buyerGstin);
      if (existing) {
        existing.disputedPaise += disputedPaise;
        existing.sliceCount += 1;
      } else {
        bucket.byBuyer.push({
          buyerName,
          buyerGstin,
          disputedPaise,
          sliceCount: 1,
        });
      }
    };

    for (const inv of parentInvoices) {
      const priv = inv.privateDetails;
      if (!priv) continue;
      const isDisputed = inv.publicState.status === 'DISPUTED';

      for (const slice of priv.slices) {
        const target = slice.lenderOrg === 'Lender1OrgMSP' ? l1 : l2;
        const claim = slice.principalPaise + slice.discountPaise;

        if (isDisputed) {
          target.disputedSliceCount += 1;
          target.disputedPrincipalPaise += slice.principalPaise;
          target.disputedDiscountPaise += slice.discountPaise;
          target.totalDisputedClaimPaise += claim;
          recordBuyerSub(target, priv.buyerName, priv.buyerGstin, claim);
        } else {
          target.healthySliceCount += 1;
          target.healthyClaimPaise += claim;
        }
      }
    }

    return [l1, l2];
  }, [parentInvoices]);

  const totalDisputedFacePaise = buyerBuckets.reduce(
    (acc, b) => acc + b.disputedFacePaise,
    0
  );
  const totalDisputedLenderClaimPaise = lenderBuckets.reduce(
    (acc, l) => acc + l.totalDisputedClaimPaise,
    0
  );
  const totalDisputedSlicesCount = lenderBuckets.reduce(
    (acc, l) => acc + l.disputedSliceCount,
    0
  );

  const maxBuyerMetric = Math.max(
    1,
    ...buyerBuckets.map((b) =>
      metricMode === 'VALUE_PAISE' ? b.disputedFacePaise : b.disputedCount
    )
  );

  const maxLenderMetric = Math.max(
    1,
    ...lenderBuckets.map((l) =>
      metricMode === 'VALUE_PAISE'
        ? l.totalDisputedClaimPaise
        : l.disputedSliceCount
    )
  );

  return (
    <section className="border border-slate-200 bg-white p-6 space-y-6">
      {/* Header & Interactive Controls */}
      <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            02. Dispute Distribution Analytics Across Buyers & Lenders
          </h2>
          <p className="text-xs text-slate-600 mt-1">
            Visualizes on-chain <span className="font-mono text-slate-900">DISPUTED</span> token
            exposure and slice frequency across Corporate Anchor Buyers and Lender MSPs (
            <span className="font-mono">Lender1OrgMSP</span> vs{' '}
            <span className="font-mono">Lender2OrgMSP</span>).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Metric Mode Selector */}
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded">
            <button
              type="button"
              onClick={() => setMetricMode('VALUE_PAISE')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                metricMode === 'VALUE_PAISE'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              By Disputed Volume (INR / Paise)
            </button>
            <button
              type="button"
              onClick={() => setMetricMode('COUNT')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                metricMode === 'COUNT'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              By Dispute Count (Invoices / Slices)
            </button>
          </div>

          {/* Dimension Filter */}
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded">
            <button
              type="button"
              onClick={() => setDimensionFilter('BOTH')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                dimensionFilter === 'BOTH'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Split View
            </button>
            <button
              type="button"
              onClick={() => setDimensionFilter('BUYERS')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                dimensionFilter === 'BUYERS'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Buyers Only
            </button>
            <button
              type="button"
              onClick={() => setDimensionFilter('LENDERS')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                dimensionFilter === 'LENDERS'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Lenders Only
            </button>
          </div>
        </div>
      </div>

      {/* Top KPI Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 pb-2">
        <div className="p-3.5 border border-slate-200 bg-slate-50/50">
          <div className="text-xs text-slate-500">Total Disputed Invoices</div>
          <div className="text-lg font-mono font-bold tabular-nums text-red-800 mt-1">
            {disputedInvoices.length}{' '}
            <span className="text-xs font-normal text-slate-500">
              / {parentInvoices.length} total
            </span>
          </div>
        </div>

        <div className="p-3.5 border border-slate-200 bg-slate-50/50">
          <div className="text-xs text-slate-500">Disputed Buyer Face Value</div>
          <div className="text-lg font-mono font-bold tabular-nums text-slate-900 mt-1">
            {formatInrFromPaise(totalDisputedFacePaise)}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500">
            {formatPaiseExact(totalDisputedFacePaise)}
          </div>
        </div>

        <div className="p-3.5 border border-slate-200 bg-slate-50/50">
          <div className="text-xs text-slate-500">Disputed Lender Claims (Principal + Yield)</div>
          <div className="text-lg font-mono font-bold tabular-nums text-amber-900 mt-1">
            {formatInrFromPaise(totalDisputedLenderClaimPaise)}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500">
            Across {totalDisputedSlicesCount} funded lender slices
          </div>
        </div>

        <div className="p-3.5 border border-slate-200 bg-slate-50/50">
          <div className="text-xs text-slate-500">Portfolio Dispute Rate</div>
          <div className="text-lg font-mono font-bold tabular-nums text-slate-900 mt-1">
            {parentInvoices.length > 0
              ? `${((disputedInvoices.length / parentInvoices.length) * 100).toFixed(1)}%`
              : '0.0%'}
          </div>
          <div className="text-[11px] text-slate-500">
            Payouts & waterfall frozen while DISPUTED
          </div>
        </div>
      </div>

      {/* Bar Charts Grid */}
      <div
        className={`grid grid-cols-1 ${
          dimensionFilter === 'BOTH' ? 'lg:grid-cols-2' : 'lg:grid-cols-1'
        } gap-6`}
      >
        {/* Chart A: Dispute Distribution by Corporate Buyer */}
        {(dimensionFilter === 'BOTH' || dimensionFilter === 'BUYERS') && (
          <div className="border border-slate-200 p-5 space-y-4">
            <div className="flex items-baseline justify-between gap-2 border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Disputes by Corporate Buyer (BuyerOrgMSP Obligors)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Stacked bar shows Lender 1 claim, Lender 2 claim, and Retention/Unfunded share
                </p>
              </div>
              <span className="text-xs font-mono text-slate-600 tabular-nums">
                {buyerBuckets.length} Buyers
              </span>
            </div>

            {buyerBuckets.length === 0 ? (
              <div className="p-6 text-xs text-slate-500 text-center">
                No buyer data available.
              </div>
            ) : (
              <div className="space-y-5 pt-1">
                {buyerBuckets.map((buyer) => {
                  const metricVal =
                    metricMode === 'VALUE_PAISE'
                      ? buyer.disputedFacePaise
                      : buyer.disputedCount;
                  const barWidthPct =
                    metricVal > 0
                      ? Math.max(6, Math.round((metricVal / maxBuyerMetric) * 100))
                      : 0;

                  // Proportions inside the Buyer bar (Lender 1 vs Lender 2 vs Retention/Unfunded)
                  const totalFace = Math.max(1, buyer.disputedFacePaise);
                  const l1SharePct = Math.round(
                    (buyer.lender1DisputedPaise / totalFace) * 100
                  );
                  const l2SharePct = Math.round(
                    (buyer.lender2DisputedPaise / totalFace) * 100
                  );
                  const remSharePct = Math.max(0, 100 - l1SharePct - l2SharePct);

                  return (
                    <div key={buyer.buyerGstin} className="space-y-2">
                      <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                        <div>
                          <span className="font-semibold text-slate-900">
                            {buyer.buyerName}
                          </span>
                          <span className="mx-1.5 text-slate-400">·</span>
                          <span className="font-mono text-slate-600">
                            {buyer.buyerGstin}
                          </span>
                        </div>
                        <div className="font-mono tabular-nums font-semibold text-slate-900">
                          {metricMode === 'VALUE_PAISE' ? (
                            <>
                              {formatInrFromPaise(buyer.disputedFacePaise)}{' '}
                              <span className="text-slate-500 font-normal">
                                ({buyer.disputedCount} disputed / {buyer.totalCount} total)
                              </span>
                            </>
                          ) : (
                            <>
                              {buyer.disputedCount} Disputed Invoice
                              {buyer.disputedCount === 1 ? '' : 's'}{' '}
                              <span className="text-slate-500 font-normal">
                                ({formatInrFromPaise(buyer.disputedFacePaise)})
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      {/* Horizontal Bar Track */}
                      <div className="w-full h-7 bg-slate-100 border border-slate-200 flex items-center overflow-hidden">
                        {barWidthPct === 0 ? (
                          <div className="px-3 text-[11px] font-mono text-slate-400">
                            0 Disputed Invoices (100% Healthy)
                          </div>
                        ) : (
                          <div
                            className="h-full flex transition-all duration-150"
                            style={{ width: `${barWidthPct}%` }}
                          >
                            {/* Segment 1: Lender 1 (SIDBI) */}
                            {buyer.lender1DisputedPaise > 0 && (
                              <div
                                style={{ width: `${l1SharePct}%` }}
                                title={`Lender 1 (SIDBI): ${formatInrFromPaise(buyer.lender1DisputedPaise)}`}
                                className="h-full bg-red-800 border-r border-white/30 flex items-center justify-center overflow-hidden"
                              >
                                {l1SharePct >= 18 && (
                                  <span className="text-[10px] font-mono text-white px-1 truncate">
                                    L1: {l1SharePct}%
                                  </span>
                                )}
                              </div>
                            )}

                            {/* Segment 2: Lender 2 (Kotak) */}
                            {buyer.lender2DisputedPaise > 0 && (
                              <div
                                style={{ width: `${l2SharePct}%` }}
                                title={`Lender 2 (Kotak): ${formatInrFromPaise(buyer.lender2DisputedPaise)}`}
                                className="h-full bg-amber-600 border-r border-white/30 flex items-center justify-center overflow-hidden"
                              >
                                {l2SharePct >= 18 && (
                                  <span className="text-[10px] font-mono text-white px-1 truncate">
                                    L2: {l2SharePct}%
                                  </span>
                                )}
                              </div>
                            )}

                            {/* Segment 3: Seller Retention / Unfunded */}
                            {remSharePct > 0 && (
                              <div
                                style={{ width: `${remSharePct}%` }}
                                title={`Seller Retention / Unfunded: ${formatInrFromPaise(buyer.unfundedOrRetentionDisputedPaise)}`}
                                className="h-full bg-slate-600 flex items-center justify-center overflow-hidden"
                              >
                                {remSharePct >= 18 && (
                                  <span className="text-[10px] font-mono text-white px-1 truncate">
                                    Ret: {remSharePct}%
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Sub-caption */}
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums text-slate-600">
                        <span>
                          Lender 1 Claim: {formatInrFromPaise(buyer.lender1DisputedPaise)}
                        </span>
                        <span>·</span>
                        <span>
                          Lender 2 Claim: {formatInrFromPaise(buyer.lender2DisputedPaise)}
                        </span>
                        <span>·</span>
                        <span>
                          Seller Holdback/Unfunded:{' '}
                          {formatInrFromPaise(buyer.unfundedOrRetentionDisputedPaise)}
                        </span>
                      </div>
                    </div>
                  );
                })}

                {/* Legend */}
                <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center gap-4 text-[11px] text-slate-600">
                  <div className="flex items-center gap-1.5">
                    <span className="w-3 h-3 bg-red-800 inline-block" />
                    <span>Lender 1 (SIDBI · Lender1OrgMSP)</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="w-3 h-3 bg-amber-600 inline-block" />
                    <span>Lender 2 (Kotak · Lender2OrgMSP)</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="w-3 h-3 bg-slate-600 inline-block" />
                    <span>Seller Holdback / Unfunded Balance</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Chart B: Dispute Distribution by Lender Organization */}
        {(dimensionFilter === 'BOTH' || dimensionFilter === 'LENDERS') && (
          <div className="border border-slate-200 p-5 space-y-4">
            <div className="flex items-baseline justify-between gap-2 border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Disputes by Lender Organization (LenderOrgs Exposure at Risk)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Compares disputed principal + accrued discount claims across Lender 1 and Lender 2
                </p>
              </div>
              <span className="text-xs font-mono text-slate-600 tabular-nums">
                2 Lender MSPs
              </span>
            </div>

            <div className="space-y-5 pt-1">
              {lenderBuckets.map((lender) => {
                const metricVal =
                  metricMode === 'VALUE_PAISE'
                    ? lender.totalDisputedClaimPaise
                    : lender.disputedSliceCount;
                const barWidthPct =
                  metricVal > 0
                    ? Math.max(6, Math.round((metricVal / maxLenderMetric) * 100))
                    : 0;

                const totalPortfolioClaim =
                  lender.totalDisputedClaimPaise + lender.healthyClaimPaise;
                const disputedShareOfLenderBook =
                  totalPortfolioClaim > 0
                    ? ((lender.totalDisputedClaimPaise / totalPortfolioClaim) * 100).toFixed(1)
                    : '0.0';

                return (
                  <div key={lender.lenderKey} className="space-y-2">
                    <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                      <div>
                        <span className="font-semibold text-slate-900">
                          {lender.lenderLabel}
                        </span>
                        <span className="mx-1.5 text-slate-400">·</span>
                        <span className="font-mono text-slate-600">{lender.mspId}</span>
                      </div>
                      <div className="font-mono tabular-nums font-semibold text-slate-900">
                        {metricMode === 'VALUE_PAISE' ? (
                          <>
                            {formatInrFromPaise(lender.totalDisputedClaimPaise)}{' '}
                            <span className="text-slate-500 font-normal">
                              ({lender.disputedSliceCount} disputed slice
                              {lender.disputedSliceCount === 1 ? '' : 's'})
                            </span>
                          </>
                        ) : (
                          <>
                            {lender.disputedSliceCount} Disputed Slice
                            {lender.disputedSliceCount === 1 ? '' : 's'}{' '}
                            <span className="text-slate-500 font-normal">
                              ({formatInrFromPaise(lender.totalDisputedClaimPaise)})
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Horizontal Bar segmented by Buyer */}
                    <div className="w-full h-7 bg-slate-100 border border-slate-200 flex items-center overflow-hidden">
                      {barWidthPct === 0 ? (
                        <div className="px-3 text-[11px] font-mono text-slate-400">
                          0 Disputed Slices (0% Exposure in Dispute)
                        </div>
                      ) : (
                        <div
                          className="h-full flex transition-all duration-150"
                          style={{ width: `${barWidthPct}%` }}
                        >
                          {lender.byBuyer.map((b, idx) => {
                            const segPct = Math.max(
                              1,
                              Math.round(
                                (b.disputedPaise /
                                  Math.max(1, lender.totalDisputedClaimPaise)) *
                                  100
                              )
                            );
                            const colorClass =
                              idx % 2 === 0 ? 'bg-slate-900' : 'bg-red-700';
                            return (
                              <div
                                key={b.buyerGstin}
                                style={{ width: `${segPct}%` }}
                                title={`${b.buyerName}: ${formatInrFromPaise(b.disputedPaise)} (${b.sliceCount} slice)`}
                                className={`h-full ${colorClass} border-r border-white/30 flex items-center justify-center overflow-hidden`}
                              >
                                {segPct >= 22 && (
                                  <span className="text-[10px] font-mono text-white px-1.5 truncate">
                                    {b.buyerName.split(' ')[0]}: {segPct}%
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Principal + Discount & Buyer Breakdown */}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-600">
                      <div>
                        Principal: {formatInrFromPaise(lender.disputedPrincipalPaise)} ·
                        Accrued Discount: +{formatInrFromPaise(lender.disputedDiscountPaise)}
                      </div>
                      <div>
                        {disputedShareOfLenderBook}% of {lender.lenderKey} Book in Dispute
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Legend */}
              <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center gap-4 text-[11px] text-slate-600">
                <div className="flex items-center gap-1.5">
                  <span className="w-3 h-3 bg-slate-900 inline-block" />
                  <span>Primary Buyer Obligor Share</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="w-3 h-3 bg-red-700 inline-block" />
                  <span>Secondary Buyer Obligor Share</span>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Interactive Dispute Simulator (Raise Dispute on Open Invoice to Test Live Chart Response) */}
      {onRaiseDispute && disputableCandidates.length > 0 && (
        <div className="p-4 bg-slate-50 border border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-900">
                Simulate On-Chain Dispute (`raiseDispute`) to Test Live Distribution Shift
              </div>
              <div className="text-[11px] text-slate-600">
                Select any non-closed invoice and an MSP caller (`BuyerOrgMSP`, `Lender1OrgMSP`,
                `Lender2OrgMSP`, or `SellerOrgMSP`) to transition it to `DISPUTED`.
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Target ReceivableToken
              </label>
              <select
                value={selectedTokenToDispute || disputableCandidates[0]?.publicState.id || ''}
                onChange={(e) => setSelectedTokenToDispute(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 bg-white text-slate-900"
              >
                {disputableCandidates.map((cand) => (
                  <option key={cand.publicState.id} value={cand.publicState.id}>
                    {cand.publicState.id} · {cand.privateDetails?.invoiceNumber} (
                    {cand.publicState.status})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Initiating MSP Role
              </label>
              <select
                value={disputeInitiatorRole}
                onChange={(e) => setDisputeInitiatorRole(e.target.value as RoleView)}
                className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 bg-white text-slate-900"
              >
                <option value="BUYER">BuyerOrgMSP (Buyer)</option>
                <option value="LENDER_1">Lender1OrgMSP (SIDBI)</option>
                <option value="LENDER_2">Lender2OrgMSP (Kotak)</option>
                <option value="SELLER">SellerOrgMSP (Seller)</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                On-Chain Dispute Reason
              </label>
              <input
                type="text"
                value={disputeReasonInput}
                onChange={(e) => setDisputeReasonInput(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 bg-white text-slate-900"
              />
            </div>

            <div>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  const targetId =
                    selectedTokenToDispute || disputableCandidates[0]?.publicState.id;
                  if (!targetId) return;
                  await onRaiseDispute(targetId, disputeReasonInput, disputeInitiatorRole);
                  setSelectedTokenToDispute('');
                }}
                className="w-full px-3 py-1.5 text-xs font-semibold bg-red-800 text-white rounded hover:bg-red-700 transition-colors whitespace-nowrap disabled:opacity-50"
              >
                Raise On-Chain Dispute
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Detailed Disputed Receivables Breakdown Table */}
      <div className="space-y-2">
        <div className="text-xs font-semibold text-slate-800">
          On-Chain Disputed Receivables Register ({disputedInvoices.length})
        </div>
        <div className="overflow-x-auto border border-slate-200">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2 px-3 font-medium">Token ID / Invoice</th>
                <th className="py-2 px-3 font-medium">Anchor Buyer</th>
                <th className="py-2 px-3 font-medium">Raised By MSP</th>
                <th className="py-2 px-3 font-medium text-right">Lender 1 Claim</th>
                <th className="py-2 px-3 font-medium text-right">Lender 2 Claim</th>
                <th className="py-2 px-3 font-medium text-right">Face Value</th>
                <th className="py-2 px-3 font-medium">Dispute Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {disputedInvoices.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-4 px-3 text-center text-slate-500">
                    No disputed invoices currently on ledger.
                  </td>
                </tr>
              ) : (
                disputedInvoices.map((inv) => {
                  const pub = inv.publicState;
                  const priv = inv.privateDetails;
                  const l1Claim =
                    priv?.slices
                      .filter((s) => s.lenderOrg === 'Lender1OrgMSP')
                      .reduce((a, s) => a + s.principalPaise + s.discountPaise, 0) ?? 0;
                  const l2Claim =
                    priv?.slices
                      .filter((s) => s.lenderOrg === 'Lender2OrgMSP')
                      .reduce((a, s) => a + s.principalPaise + s.discountPaise, 0) ?? 0;

                  return (
                    <tr key={pub.id} className="hover:bg-slate-50/80">
                      <td className="py-2 px-3">
                        <div className="font-mono font-semibold text-slate-900">{pub.id}</div>
                        <div className="text-[11px] text-slate-500">{priv?.invoiceNumber}</div>
                      </td>
                      <td className="py-2 px-3">
                        <div className="font-medium text-slate-900">{priv?.buyerName}</div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {priv?.buyerGstin}
                        </div>
                      </td>
                      <td className="py-2 px-3 font-mono text-red-800 font-medium">
                        {pub.disputedByMsp ?? 'BuyerOrgMSP'}
                      </td>
                      <td className="py-2 px-3 font-mono tabular-nums text-right text-slate-900">
                        {formatInrFromPaise(l1Claim)}
                      </td>
                      <td className="py-2 px-3 font-mono tabular-nums text-right text-slate-900">
                        {formatInrFromPaise(l2Claim)}
                      </td>
                      <td className="py-2 px-3 font-mono tabular-nums text-right font-semibold text-slate-900">
                        {priv ? formatInrFromPaise(priv.faceValuePaise) : '—'}
                      </td>
                      <td className="py-2 px-3 text-slate-700 max-w-xs">
                        {pub.disputeReason ?? 'Disputed'}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
};
