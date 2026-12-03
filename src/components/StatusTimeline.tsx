import React from 'react';
import {
  RoleScopedInvoiceDTO,
  TokenStatus,
  formatInrFromPaise,
  formatPaiseExact,
} from '../types/rasid.ts';

const LIFECYCLE_STEPS: TokenStatus[] = [
  'CREATED',
  'ACCEPTED',
  'OFFERED',
  'FUNDED',
  'PAID_OUT',
  'REPAID',
  'CLOSED',
];

export const StatusTimeline: React.FC<{
  invoice: RoleScopedInvoiceDTO;
  onCloseToken?: (tokenId: string) => void;
}> = ({ invoice, onCloseToken }) => {
  const { publicState, privateDetails } = invoice;
  const currentIdx = LIFECYCLE_STEPS.indexOf(publicState.status);
  const isDisputed = publicState.status === 'DISPUTED';

  return (
    <div className="space-y-4 pt-3 border-t border-slate-200">
      {/* Stepper Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-medium text-slate-600">
          On-Chain Lifecycle State ·{' '}
          <span className="font-mono font-semibold text-slate-900">{publicState.status}</span>
          {isDisputed && publicState.disputeReason && (
            <span className="text-red-700 ml-2">
              · Dispute ({publicState.disputedByMsp} · {publicState.disputeCase?.stage ?? 'OPEN_DISPUTE'}):{' '}
              {publicState.disputeReason}
            </span>
          )}
        </div>
        {publicState.status === 'REPAID' && onCloseToken && (
          <button
            type="button"
            onClick={() => onCloseToken(publicState.id)}
            className="px-3 py-1 text-xs font-medium bg-slate-900 text-white rounded hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            Finalize & Close Token (CLOSED)
          </button>
        )}
      </div>

      {/* Formal Dispute & Arbitration Docket Banner (if present) */}
      {publicState.disputeCase && (
        <div
          className={`p-3 border text-xs space-y-1 ${
            isDisputed
              ? 'border-red-300 bg-red-50/70 text-red-950'
              : 'border-emerald-300 bg-emerald-50/60 text-emerald-950'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 font-mono">
            <div>
              <span className="font-semibold">
                Dispute Case {publicState.disputeCase.caseId}
              </span>{' '}
              · Stage: <span className="font-semibold">{publicState.disputeCase.stage}</span> · Category:{' '}
              <span>{publicState.disputeCase.category}</span>
            </div>
            <div>
              Evidence Entries: {publicState.disputeCase.evidenceLogs.length}
              {publicState.disputeCase.assignedArbitratorMsp
                ? ` · Arbitrator: ${publicState.disputeCase.assignedArbitratorMsp}`
                : ''}
            </div>
          </div>
          {publicState.disputeCase.investigationNotes && (
            <div className="text-slate-700">
              <span className="font-semibold">Arbitrator Investigation:</span>{' '}
              {publicState.disputeCase.investigationNotes}
            </div>
          )}
          {publicState.disputeCase.ruling && (
            <div className="text-emerald-950 pt-1 border-t border-emerald-200/80">
              <span className="font-mono font-semibold">
                Binding Ruling ({publicState.disputeCase.ruling.rulingId} ·{' '}
                {publicState.disputeCase.ruling.outcome}):
              </span>{' '}
              {publicState.disputeCase.ruling.rulingSummary} (Face Value:{' '}
              {formatInrFromPaise(publicState.disputeCase.ruling.originalFaceValuePaise)} →{' '}
              {formatInrFromPaise(publicState.disputeCase.ruling.adjustedFaceValuePaise)})
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-7 gap-1.5">
        {LIFECYCLE_STEPS.map((step, idx) => {
          const isCompleted = !isDisputed && currentIdx >= idx;
          const isCurrent = !isDisputed && currentIdx === idx;
          return (
            <div
              key={step}
              className={`px-2 py-1.5 border text-left transition-colors ${
                isCurrent
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : isCompleted
                  ? 'border-emerald-700/30 bg-emerald-50/70 text-emerald-950'
                  : 'border-slate-200 bg-slate-50 text-slate-400'
              }`}
            >
              <div className="font-mono text-[10px] tabular-nums opacity-75">0{idx + 1}</div>
              <div className="font-mono text-[11px] font-semibold truncate">{step}</div>
            </div>
          );
        })}
      </div>

      {/* Funding Slices Breakdown */}
      {privateDetails && privateDetails.slices.length > 0 && (
        <div className="pt-2">
          <div className="text-xs font-semibold text-slate-800 mb-1.5">
            Pledged Lender Slices ({privateDetails.slices.length}) · Funded{' '}
            <span className="font-mono tabular-nums">{publicState.fundedPercentage}%</span> of Face Value
          </div>
          <div className="overflow-x-auto border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2 px-3 font-medium">Slice ID</th>
                  <th className="py-2 px-3 font-medium">Lender MSP</th>
                  <th className="py-2 px-3 font-medium text-right">Slice Face Value</th>
                  <th className="py-2 px-3 font-medium text-right">Principal Advanced (90%)</th>
                  <th className="py-2 px-3 font-medium text-right">Rate (bps)</th>
                  <th className="py-2 px-3 font-medium text-right">Discount Yield</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {privateDetails.slices.map((slice) => (
                  <tr key={slice.sliceId} className="hover:bg-slate-50/80">
                    <td className="py-2 px-3 font-mono text-slate-900">{slice.sliceId}</td>
                    <td className="py-2 px-3 text-slate-700">
                      {slice.lenderName} · <span className="font-mono text-[11px]">{slice.lenderOrg}</span>
                    </td>
                    <td className="py-2 px-3 font-mono tabular-nums text-right text-slate-900">
                      {formatInrFromPaise(slice.sliceFacePaise)}
                    </td>
                    <td className="py-2 px-3 font-mono tabular-nums text-right text-slate-800">
                      {formatInrFromPaise(slice.principalPaise)}
                    </td>
                    <td className="py-2 px-3 font-mono tabular-nums text-right text-slate-700">
                      {slice.discountBps} bps ({(slice.discountBps / 100).toFixed(2)}%)
                    </td>
                    <td className="py-2 px-3 font-mono tabular-nums text-right text-emerald-800 font-medium">
                      +{formatInrFromPaise(slice.discountPaise)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Carved Child Tokens (Stretch Goal) */}
      {privateDetails && privateDetails.childAllocations.length > 0 && (
        <div className="pt-1">
          <div className="text-xs font-semibold text-slate-800 mb-1.5">
            Carved Sub-Tier Supplier Child Tokens (Stretch Waterfall Allocation)
          </div>
          <div className="border border-slate-200 bg-slate-50/60 divide-y divide-slate-200">
            {privateDetails.childAllocations.map((child) => (
              <div
                key={child.childTokenId}
                className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div>
                  <span className="font-mono font-semibold text-slate-900">{child.childTokenId}</span>
                  <span className="mx-1.5 text-slate-400">·</span>
                  <span className="text-slate-800 font-medium">{child.subSupplierName}</span>
                  <span className="mx-1.5 text-slate-400">·</span>
                  <span className="font-mono text-slate-600">{child.subSupplierVpa}</span>
                </div>
                <div className="font-mono tabular-nums font-semibold text-slate-900">
                  {formatInrFromPaise(child.amountPaise)} ({formatPaiseExact(child.amountPaise)}) ·{' '}
                  <span className="text-emerald-800">{child.status}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Waterfall Settlement Reconciliation Table */}
      {privateDetails?.waterfall && (
        <div className="pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
            <div className="text-xs font-semibold text-slate-900">
              On-Chain Waterfall Settlement Reconciliation · Collection UTR:{' '}
              <span className="font-mono text-emerald-800">{privateDetails.waterfall.collectionUtr}</span>
            </div>
            <div className="text-xs font-mono tabular-nums text-emerald-800 font-medium">
              Reconciled Exact: {privateDetails.waterfall.reconciledExact ? 'YES (0 Paise Drift)' : 'NO'}
            </div>
          </div>
          <div className="overflow-x-auto border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-100 border-b border-slate-200 text-slate-700">
                <tr>
                  <th className="py-2 px-3 font-medium">Beneficiary Leg</th>
                  <th className="py-2 px-3 font-medium">Recipient VPA / Org</th>
                  <th className="py-2 px-3 font-medium text-right">Principal Paise</th>
                  <th className="py-2 px-3 font-medium text-right">Discount Paise</th>
                  <th className="py-2 px-3 font-medium text-right">Total Settled (INR / Paise)</th>
                  <th className="py-2 px-3 font-medium">Settlement UTR (Mock)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {privateDetails.waterfall.lenderPayouts.map((lp) => (
                  <tr key={lp.sliceId}>
                    <td className="py-2 px-3 font-medium text-slate-900">
                      Lender Slice ({lp.sliceId})
                    </td>
                    <td className="py-2 px-3 text-slate-700">
                      {lp.lenderName} · <span className="font-mono">{lp.lenderVpa}</span>
                    </td>
                    <td className="py-2 px-3 font-mono tabular-nums text-right text-slate-700">
                      {formatPaiseExact(lp.principalPaidPaise)}
                    </td>
                    <td className="py-2 px-3 font-mono tabular-nums text-right text-emerald-800">
                      +{formatPaiseExact(lp.discountPaidPaise)}
                    </td>
                    <td className="py-2 px-3 font-mono tabular-nums text-right font-semibold text-slate-900">
                      {formatInrFromPaise(lp.totalPaidPaise)} ({formatPaiseExact(lp.totalPaidPaise)})
                    </td>
                    <td className="py-2 px-3 font-mono text-slate-800">
                      {lp.settlementUtr ?? 'Settled'}
                    </td>
                  </tr>
                ))}

                {privateDetails.waterfall.childTokenPayouts.map((cp) => (
                  <tr key={cp.childTokenId} className="bg-amber-50/30">
                    <td className="py-2 px-3 font-medium text-slate-900">
                      Sub-Tier Child Token ({cp.childTokenId})
                    </td>
                    <td className="py-2 px-3 text-slate-700">
                      {cp.subSupplierName} · <span className="font-mono">{cp.subSupplierVpa}</span>
                    </td>
                    <td className="py-2 px-3 font-mono tabular-nums text-right text-slate-700">
                      {formatPaiseExact(cp.paidPaise)}
                    </td>
                    <td className="py-2 px-3 font-mono tabular-nums text-right text-slate-500">
                      0 paise
                    </td>
                    <td className="py-2 px-3 font-mono tabular-nums text-right font-semibold text-slate-900">
                      {formatInrFromPaise(cp.paidPaise)} ({formatPaiseExact(cp.paidPaise)})
                    </td>
                    <td className="py-2 px-3 font-mono text-slate-800">
                      {cp.settlementUtr ?? 'Settled'}
                    </td>
                  </tr>
                ))}

                <tr>
                  <td className="py-2 px-3 font-medium text-slate-900">
                    Seller Remainder (Retention Release)
                  </td>
                  <td className="py-2 px-3 text-slate-700">
                    {privateDetails.sellerName} · <span className="font-mono">{privateDetails.sellerVpa}</span>
                  </td>
                  <td className="py-2 px-3 font-mono tabular-nums text-right text-slate-700">
                    {formatPaiseExact(privateDetails.waterfall.sellerRemainderPaise)}
                  </td>
                  <td className="py-2 px-3 font-mono tabular-nums text-right text-slate-500">
                    0 paise
                  </td>
                  <td className="py-2 px-3 font-mono tabular-nums text-right font-semibold text-slate-900">
                    {formatInrFromPaise(privateDetails.waterfall.sellerRemainderPaise)} (
                    {formatPaiseExact(privateDetails.waterfall.sellerRemainderPaise)})
                  </td>
                  <td className="py-2 px-3 font-mono text-slate-800">
                    {privateDetails.waterfall.sellerRemainderUtr ?? 'N/A'}
                  </td>
                </tr>

                <tr className="bg-slate-50 font-semibold">
                  <td colSpan={4} className="py-2 px-3 text-slate-900">
                    Total Reconciled Waterfall Distribution
                  </td>
                  <td className="py-2 px-3 font-mono tabular-nums text-right text-emerald-900">
                    {formatInrFromPaise(privateDetails.waterfall.totalDistributedPaise)} (
                    {formatPaiseExact(privateDetails.waterfall.totalDistributedPaise)})
                  </td>
                  <td className="py-2 px-3 font-mono text-emerald-800">
                    = Buyer Repayment
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
