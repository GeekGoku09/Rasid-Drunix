import React, { useState } from 'react';
import {
  RoleScopedInvoiceDTO,
  formatInrFromPaise,
  formatPaiseExact,
} from '../types/rasid.ts';
import { StatusTimeline } from './StatusTimeline.tsx';

export const BuyerView: React.FC<{
  invoices: RoleScopedInvoiceDTO[];
  onAcceptInvoice: (tokenId: string) => Promise<void>;
  onRepayInvoice: (params: {
    tokenId: string;
    repaymentAmountPaise?: number;
    rail: 'UPI' | 'IMPS';
  }) => Promise<void>;
  onRaiseDispute: (tokenId: string, reason: string) => Promise<void>;
  onCloseToken: (tokenId: string) => Promise<void>;
  busy: boolean;
}> = ({ invoices, onAcceptInvoice, onRepayInvoice, onRaiseDispute, onCloseToken, busy }) => {
  const [selectedRail, setSelectedRail] = useState<'UPI' | 'IMPS'>('UPI');
  const [customPaiseByToken, setCustomPaiseByToken] = useState<Record<string, string>>({});

  const parentInvoices = invoices.filter((i) => !i.publicState.isChildToken);
  const pendingAcceptances = parentInvoices.filter((i) => i.publicState.status === 'CREATED');
  const payableInvoices = parentInvoices.filter((i) => i.publicState.status === 'PAID_OUT');
  const otherInvoices = parentInvoices.filter(
    (i) => i.publicState.status !== 'CREATED' && i.publicState.status !== 'PAID_OUT'
  );

  return (
    <div className="space-y-8">
      {/* Section 1: Pending Buyer Acceptances */}
      <section className="border border-slate-200 bg-white p-6 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              01. Pending E-Invoice Acceptances ({pendingAcceptances.length})
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              MSP Identity: <span className="font-mono text-slate-900">BuyerOrgMSP</span> ·
              Accepting an uploaded E-Invoice confirms goods delivery and lists the ReceivableToken
              for multi-lender fractional funding.
            </p>
          </div>
        </div>

        {pendingAcceptances.length === 0 ? (
          <div className="p-6 text-xs text-slate-500 bg-slate-50 border border-slate-200 text-center">
            No invoices currently in CREATED state awaiting Buyer acceptance. Upload a new E-Invoice
            from the Seller Desk to test Buyer acceptance.
          </div>
        ) : (
          <div className="space-y-4">
            {pendingAcceptances.map((inv) => {
              const pub = inv.publicState;
              const priv = inv.privateDetails;
              return (
                <div
                  key={pub.id}
                  className="p-4 border border-slate-200 bg-slate-50/50 flex flex-wrap items-center justify-between gap-4"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-sm">
                      <span className="font-mono font-bold text-slate-900">{pub.id}</span>
                      <span className="text-slate-400">·</span>
                      <span className="font-semibold text-slate-800">{priv?.invoiceNumber}</span>
                      <span className="text-slate-400">·</span>
                      <span className="text-xs text-slate-600">
                        Seller: <strong>{priv?.sellerName}</strong> ({priv?.sellerGstin})
                      </span>
                    </div>
                    <div className="text-xs text-slate-600">
                      {priv?.lineItemsSummary} · Due: <span className="font-mono">{pub.dueDate}</span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-500">
                      NIC Ack: {inv.offChainDocument?.nicAckNo ?? 'Verified'} · docHash:{' '}
                      {priv?.docHash.slice(0, 20)}…
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="text-right mr-2">
                      <div className="text-sm font-mono font-bold tabular-nums text-slate-900">
                        {priv ? formatInrFromPaise(priv.faceValuePaise) : '—'}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500">
                        {priv ? formatPaiseExact(priv.faceValuePaise) : ''}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        onRaiseDispute(
                          pub.id,
                          'Goods quantity mismatch flagged during Buyer GRN inspection'
                        )
                      }
                      className="px-3 py-2 text-xs font-medium text-red-800 border border-red-300 bg-white rounded hover:bg-red-50 transition-colors whitespace-nowrap"
                    >
                      Raise Dispute
                    </button>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onAcceptInvoice(pub.id)}
                      className="px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded hover:bg-slate-800 transition-colors whitespace-nowrap"
                    >
                      Accept Invoice & Offer Token
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 2: Invoices Ready for Buyer Maturity Repayment (PAID_OUT) */}
      <section className="border border-slate-200 bg-white p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              02. Financed Deliverables Ready for Repayment ({payableInvoices.length})
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              On repayment, the Orchestrator verifies collection UTR, invokes{' '}
              <span className="font-mono text-slate-800">recordRepayment</span>, and executes atomic
              waterfall payouts to Lender 1, Lender 2, Sub-Tier Child Tokens, and Seller Remainder.
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded">
            <button
              type="button"
              onClick={() => setSelectedRail('UPI')}
              className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                selectedRail === 'UPI'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              UPI 2.0 Collect
            </button>
            <button
              type="button"
              onClick={() => setSelectedRail('IMPS')}
              className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                selectedRail === 'IMPS'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              IMPS Corporate Rail
            </button>
          </div>
        </div>

        {payableInvoices.length === 0 ? (
          <div className="p-6 text-xs text-slate-500 bg-slate-50 border border-slate-200 text-center">
            No invoices are currently in PAID_OUT state awaiting Buyer repayment. Fund an offered
            invoice to 100% from the Lender 1 & Lender 2 Desks to trigger Seller payout first.
          </div>
        ) : (
          <div className="space-y-4">
            {payableInvoices.map((inv) => {
              const pub = inv.publicState;
              const priv = inv.privateDetails!;
              const customPaiseStr = customPaiseByToken[pub.id] ?? '';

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
                          Due: <span className="font-mono">{pub.dueDate}</span>
                        </span>
                      </div>
                      <div className="text-xs text-slate-600 mt-1">
                        Seller Paid Out UTR:{' '}
                        <span className="font-mono text-emerald-800">{pub.payoutReferenceUtr}</span>{' '}
                        · {priv.slices.length} Lender Slices · {priv.childAllocations.length} Child
                        Tokens
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <div className="text-right mr-2">
                        <div className="text-base font-mono font-bold tabular-nums text-slate-900">
                          {formatInrFromPaise(priv.faceValuePaise)}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500">
                          {formatPaiseExact(priv.faceValuePaise)}
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          onRepayInvoice({
                            tokenId: pub.id,
                            repaymentAmountPaise: priv.faceValuePaise,
                            rail: selectedRail,
                          })
                        }
                        className="px-4 py-2 text-xs font-semibold bg-emerald-800 text-white rounded hover:bg-emerald-700 transition-colors whitespace-nowrap"
                      >
                        Repay 100% ({formatInrFromPaise(priv.faceValuePaise)}) via {selectedRail}
                      </button>
                    </div>
                  </div>

                  {/* Optional Custom / Partial Paise Repayment for Waterfall Rounding Demo */}
                  <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs text-slate-600">
                      Optional Pro-Rata Shortfall / Odd-Paise Rounding Test: specify exact integer
                      paise to test Largest-Remainder waterfall reconciliation:
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        placeholder={String(priv.faceValuePaise)}
                        value={customPaiseStr}
                        onChange={(e) =>
                          setCustomPaiseByToken((prev) => ({
                            ...prev,
                            [pub.id]: e.target.value,
                          }))
                        }
                        className="w-40 px-2.5 py-1.5 text-xs font-mono tabular-nums border border-slate-300 bg-white"
                      />
                      <button
                        type="button"
                        disabled={busy || !customPaiseStr}
                        onClick={() =>
                          onRepayInvoice({
                            tokenId: pub.id,
                            repaymentAmountPaise: Math.round(Number(customPaiseStr)),
                            rail: selectedRail,
                          })
                        }
                        className="px-3 py-1.5 text-xs font-medium border border-slate-300 bg-slate-50 text-slate-800 rounded hover:bg-slate-100 transition-colors whitespace-nowrap disabled:opacity-50"
                      >
                        Repay Custom Paise
                      </button>
                    </div>
                  </div>

                  <StatusTimeline invoice={inv} onCloseToken={onCloseToken} />
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 3: In-Flight Funding & Settled Buyer Obligations */}
      <section className="space-y-4">
        <h2 className="text-lg font-semibold text-slate-900">
          03. Accepted, In-Funding & Settled Buyer Invoices ({otherInvoices.length})
        </h2>
        {otherInvoices.map((inv) => (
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
                  Seller: {inv.privateDetails?.sellerName}
                </span>
              </div>
              <div className="font-mono font-bold tabular-nums text-sm text-slate-900">
                {inv.privateDetails
                  ? formatInrFromPaise(inv.privateDetails.faceValuePaise)
                  : '—'}
              </div>
            </div>
            <StatusTimeline invoice={inv} onCloseToken={onCloseToken} />
          </div>
        ))}
      </section>
    </div>
  );
};
