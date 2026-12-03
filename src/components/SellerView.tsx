import React, { useState } from 'react';
import {
  RoleScopedInvoiceDTO,
  formatInrFromPaise,
  formatPaiseExact,
} from '../types/rasid.ts';
import { StatusTimeline } from './StatusTimeline.tsx';

export const SellerView: React.FC<{
  invoices: RoleScopedInvoiceDTO[];
  onUploadInvoice: (payload: {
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
    dueDate: string;
  }) => Promise<void>;
  onCarveChildToken: (params: {
    parentTokenId: string;
    subSupplierGstin: string;
    subSupplierName: string;
    amountPaise: number;
    subSupplierVpa: string;
  }) => Promise<void>;
  onCloseToken: (tokenId: string) => Promise<void>;
  busy: boolean;
}> = ({ invoices, onUploadInvoice, onCarveChildToken, onCloseToken, busy }) => {
  const [irn, setIrn] = useState(
    () => `a4f9c2e81b03d746592837465a1b2c3d4e5f60718293a4b5c6d7e8f9a0b1${Math.floor(1000 + Math.random() * 9000)}`
  );
  const [invoiceNumber, setInvoiceNumber] = useState(
    () => `INV-BPG-2026-${Math.floor(1000 + Math.random() * 8999)}`
  );
  const [buyerPreset, setBuyerPreset] = useState<'TATA' | 'MAHINDRA'>('TATA');
  const [lineItemsSummary, setLineItemsSummary] = useState(
    '350x Precision CNC Planetary Gear Carrier Sets (HSN 87084000)'
  );
  const [faceValueRupees, setFaceValueRupees] = useState('1000000'); // ₹10,00,000
  const [dueDate, setDueDate] = useState('2026-12-15');

  // Stretch Goal Child Token Form state
  const [carvingTokenId, setCarvingTokenId] = useState<string | null>(null);
  const [childSupplierName, setChildSupplierName] = useState(
    'Kaveri Alloy Castings Tier-2 MSME (Mock)'
  );
  const [childSupplierGstin, setChildSupplierGstin] = useState('27MOCKV3003K1Z1');
  const [childSupplierVpa, setChildSupplierVpa] = useState('kaverialloys.tier2@mockupi');
  const [childAmountRupees, setChildAmountRupees] = useState('50000'); // ₹50,000

  const randomizeEInvoice = () => {
    const suffix = Math.floor(1000 + Math.random() * 8999);
    const hex = Array.from({ length: 64 }, () =>
      Math.floor(Math.random() * 16).toString(16)
    ).join('');
    setIrn(hex);
    setInvoiceNumber(`INV-BPG-2026-${suffix}`);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const faceValuePaise = Math.round(Number(faceValueRupees) * 100);
    const buyer =
      buyerPreset === 'TATA'
        ? {
            gstin: '27MOCKB2002C1Z9',
            name: 'Tata AutoComp Systems Demo (Mock)',
            vpa: 'tataautocomp.corp@mockupi',
          }
        : {
            gstin: '29MOCKB4004M1Z3',
            name: 'Mahindra Electric Mobility Demo (Mock)',
            vpa: 'mahindra.ev@mockupi',
          };

    await onUploadInvoice({
      irn,
      invoiceNumber,
      sellerGstin: '27MOCKS1001F1Z5',
      sellerName: 'Bharat Precision Gears MSME (Mock)',
      sellerVpa: 'bharatgears.msme@mockupi',
      buyerGstin: buyer.gstin,
      buyerName: buyer.name,
      buyerVpa: buyer.vpa,
      lineItemsSummary,
      faceValuePaise,
      dueDate,
    });
    randomizeEInvoice();
  };

  const handleDuplicateIrnAttempt = async () => {
    const existingParent = invoices.find(
      (i) => !i.publicState.isChildToken && i.privateDetails?.irn
    );
    if (!existingParent || !existingParent.privateDetails) return;
    await onUploadInvoice({
      irn: existingParent.privateDetails.irn,
      invoiceNumber: `${existingParent.privateDetails.invoiceNumber}-DUP`,
      sellerGstin: '27MOCKS1001F1Z5',
      sellerName: 'Bharat Precision Gears MSME (Mock)',
      sellerVpa: 'bharatgears.msme@mockupi',
      buyerGstin: existingParent.privateDetails.buyerGstin,
      buyerName: existingParent.privateDetails.buyerName,
      buyerVpa: existingParent.privateDetails.buyerVpa,
      lineItemsSummary: 'Duplicate Financing Attempt on Existing IRN',
      faceValuePaise: existingParent.privateDetails.faceValuePaise,
      dueDate: existingParent.publicState.dueDate,
    });
  };

  const parentInvoices = invoices.filter((inv) => !inv.publicState.isChildToken);

  return (
    <div className="space-y-8">
      {/* Section 1: Upload E-Invoice & Mint ReceivableToken */}
      <section className="border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              01. Upload GSTN E-Invoice & Mint ReceivableToken
            </h2>
            <p className="text-xs text-slate-600 mt-1">
              MSP Identity: <span className="font-mono text-slate-900">SellerOrgMSP</span> ·
              Verifier: <span className="font-mono text-slate-800">MockEInvoiceVerifier</span> ·
              Full JSON stored off-chain; only <span className="font-mono">docHash</span> &{' '}
              <span className="font-mono">irnHash</span> written on-chain
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={randomizeEInvoice}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              Generate New IRN
            </button>
            <button
              type="button"
              disabled={busy || parentInvoices.length === 0}
              onClick={handleDuplicateIrnAttempt}
              className="px-3 py-1.5 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-300 rounded hover:bg-amber-100 transition-colors whitespace-nowrap disabled:opacity-50"
            >
              Test Duplicate IRN Guard
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Invoice Number
              </label>
              <input
                type="text"
                required
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 bg-white text-slate-900 focus:outline-none focus:border-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Corporate Buyer Organization (Mock GSTIN)
              </label>
              <select
                value={buyerPreset}
                onChange={(e) => setBuyerPreset(e.target.value as 'TATA' | 'MAHINDRA')}
                className="w-full px-3 py-2 text-xs border border-slate-300 bg-white text-slate-900 focus:outline-none focus:border-slate-900"
              >
                <option value="TATA">Tata AutoComp Systems Demo (27MOCKB2002C1Z9)</option>
                <option value="MAHINDRA">Mahindra Electric Mobility Demo (29MOCKB4004M1Z3)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Invoice Face Value (INR) · Stored as Integer Paise
              </label>
              <input
                type="number"
                min="1000"
                step="1"
                required
                value={faceValueRupees}
                onChange={(e) => setFaceValueRupees(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 bg-white text-slate-900 focus:outline-none focus:border-slate-900"
              />
              <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-1">
                = {formatPaiseExact(Math.round((Number(faceValueRupees) || 0) * 100))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                64-Char NIC E-Invoice Reference Number (IRN — Mock Synthetic)
              </label>
              <input
                type="text"
                required
                value={irn}
                onChange={(e) => setIrn(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 bg-slate-50 text-slate-800 focus:outline-none focus:border-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Maturity / Due Date
              </label>
              <input
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 bg-white text-slate-900 focus:outline-none focus:border-slate-900"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
            <div className="text-xs text-slate-500">
              Guardrail active: Real PAN/Aadhaar patterns are rejected; GSTINs must include{' '}
              <span className="font-mono text-slate-700">MOCK</span> or{' '}
              <span className="font-mono text-slate-700">DEMO</span>.
            </div>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded hover:bg-slate-800 transition-colors whitespace-nowrap disabled:opacity-50"
            >
              {busy ? 'Minting on Drunix…' : 'Verify E-Invoice & Mint ReceivableToken'}
            </button>
          </div>
        </form>
      </section>

      {/* Section 2: Seller Receivable Portfolio, Payout Confirmation & Sub-Tier Child Token Carving */}
      <section className="space-y-4">
        <div className="flex items-baseline justify-between">
          <h2 className="text-lg font-semibold text-slate-900">
            02. Tokenised Receivables, Payout Confirmations & Sub-Tier Child Tokens (
            {parentInvoices.length})
          </h2>
          <span className="text-xs text-slate-500">
            Advance Ratio: 90% Upfront Principal · 10% Retention Released in Waterfall
          </span>
        </div>

        {parentInvoices.map((inv) => {
          const pub = inv.publicState;
          const priv = inv.privateDetails;
          const canCarveChild =
            pub.status === 'ACCEPTED' || pub.status === 'OFFERED';
          const isCarvingThis = carvingTokenId === pub.id;

          return (
            <div key={pub.id} className="border border-slate-200 bg-white p-5 space-y-4">
              {/* Top Row */}
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-bold text-slate-900">{pub.id}</span>
                    <span className="text-slate-400">·</span>
                    <span className="text-sm font-semibold text-slate-800">
                      {priv?.invoiceNumber ?? 'Private Invoice'}
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="text-xs text-slate-600">
                      Buyer: <strong className="text-slate-900">{priv?.buyerName}</strong> (
                      <span className="font-mono">{priv?.buyerGstin}</span>)
                    </span>
                  </div>

                  <div className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span>Due: {pub.dueDate}</span>
                    <span>·</span>
                    <span className="font-mono">irnHash: {pub.irnHash.slice(0, 16)}…</span>
                    {priv && (
                      <>
                        <span>·</span>
                        <span className="font-mono">
                          Off-chain docHash: {priv.docHash.slice(0, 16)}…
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="text-right">
                  <div className="text-base font-mono font-bold tabular-nums text-slate-900">
                    {priv ? formatInrFromPaise(priv.faceValuePaise) : '—'}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500">
                    {priv ? formatPaiseExact(priv.faceValuePaise) : ''}
                  </div>
                </div>
              </div>

              {/* Upfront Payout Confirmation Banner when PAID_OUT / REPAID / CLOSED */}
              {pub.payoutReferenceUtr && priv && (
                <div className="p-3 bg-emerald-50/70 border border-emerald-700/25 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-semibold text-emerald-950">
                      Upfront Principal Payout Disbursed to Seller ({priv.sellerVpa})
                    </span>
                    <span className="mx-2 text-emerald-700">·</span>
                    <span className="font-mono text-emerald-900">
                      UTR: {pub.payoutReferenceUtr} (Mock UPI/IMPS)
                    </span>
                  </div>
                  <div className="font-mono font-semibold tabular-nums text-emerald-950">
                    Disbursed: {formatInrFromPaise(priv.fundedPrincipalPaise)} (
                    {formatPaiseExact(priv.fundedPrincipalPaise)})
                  </div>
                </div>
              )}

              {/* Stretch Goal: Carve Child Token Control */}
              {canCarveChild && (
                <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs text-slate-600">
                    Stretch Goal: Carve a Child ReceivableToken from this accepted invoice so a
                    Tier-2 sub-supplier is paid directly in the same repayment waterfall.
                  </div>
                  <button
                    type="button"
                    onClick={() => setCarvingTokenId(isCarvingThis ? null : pub.id)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-800 border border-slate-300 rounded hover:bg-slate-50 transition-colors whitespace-nowrap"
                  >
                    {isCarvingThis ? 'Cancel Child Token' : '+ Carve Sub-Tier Child Token'}
                  </button>
                </div>
              )}

              {isCarvingThis && (
                <div className="p-4 bg-slate-50 border border-slate-200 space-y-3">
                  <div className="text-xs font-semibold text-slate-900">
                    Carve Child ReceivableToken for Tier-2 Sub-Supplier (Paid in Parent Waterfall)
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Tier-2 Sub-Supplier Name
                      </label>
                      <input
                        type="text"
                        value={childSupplierName}
                        onChange={(e) => setChildSupplierName(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Sub-Supplier Mock GSTIN
                      </label>
                      <input
                        type="text"
                        value={childSupplierGstin}
                        onChange={(e) => setChildSupplierGstin(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Sub-Supplier UPI VPA
                      </label>
                      <input
                        type="text"
                        value={childSupplierVpa}
                        onChange={(e) => setChildSupplierVpa(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Child Token Amount (INR)
                      </label>
                      <input
                        type="number"
                        min="1000"
                        max="80000"
                        value={childAmountRupees}
                        onChange={(e) => setChildAmountRupees(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-slate-300 bg-white"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        await onCarveChildToken({
                          parentTokenId: pub.id,
                          subSupplierGstin: childSupplierGstin,
                          subSupplierName: childSupplierName,
                          amountPaise: Math.round(Number(childAmountRupees) * 100),
                          subSupplierVpa: childSupplierVpa,
                        });
                        setCarvingTokenId(null);
                      }}
                      className="px-3.5 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded hover:bg-slate-800 transition-colors whitespace-nowrap"
                    >
                      Mint Linked Child Token on Drunix
                    </button>
                  </div>
                </div>
              )}

              {/* Lifecycle & Waterfall Timeline */}
              <StatusTimeline invoice={inv} onCloseToken={onCloseToken} />
            </div>
          );
        })}
      </section>
    </div>
  );
};
