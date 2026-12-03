import React, { useState } from 'react';
import {
  LedgerEventRecord,
  PaymentReceipt,
  formatInrFromPaise,
} from '../types/rasid.ts';

export const LedgerEventFeed: React.FC<{
  blockHeight: number;
  events: LedgerEventRecord[];
  settlements: PaymentReceipt[];
  activeAdapterName: string;
}> = ({ blockHeight, events, settlements, activeAdapterName }) => {
  const [tab, setTab] = useState<'events' | 'utr'>('events');
  const [expandedEventId, setExpandedEventId] = useState<string | null>(null);

  return (
    <aside className="border border-slate-200 bg-white flex flex-col h-full">
      {/* Header */}
      <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Drunix Ledger & UTR Live Feed
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Channel <span className="font-mono text-slate-700">rasid-msme-channel</span> · Block{' '}
            <span className="font-mono font-semibold text-slate-900 tabular-nums">#{blockHeight}</span>
          </p>
        </div>

        {/* Functional Tab Switcher */}
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded">
          <button
            type="button"
            onClick={() => setTab('events')}
            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              tab === 'events'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Chaincode ({events.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('utr')}
            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              tab === 'utr'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            UPI/IMPS UTRs ({settlements.length})
          </button>
        </div>
      </div>

      {/* Sub-bar showing Mock Disclosure */}
      <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
        Adapter: <span className="font-mono text-slate-800">{activeAdapterName}</span> · PDC:{' '}
        <span className="font-mono text-slate-800">pdc_invoice_details</span>
      </div>

      {/* Feed Content */}
      <div className="divide-y divide-slate-200 overflow-y-auto max-h-[760px]">
        {tab === 'events' ? (
          events.length === 0 ? (
            <div className="p-6 text-xs text-slate-500 text-center">
              No chaincode events emitted yet. Upload or accept an invoice to emit a transaction.
            </div>
          ) : (
            events.map((evt) => {
              const isExpanded = expandedEventId === evt.eventId;
              return (
                <div key={evt.eventId} className="p-3.5 hover:bg-slate-50/80 transition-colors">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5 text-xs">
                        <span className="font-mono font-semibold text-slate-900">
                          {evt.eventName}
                        </span>
                        <span className="text-slate-400">·</span>
                        <span className="font-mono text-slate-700">{evt.tokenId}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
                        Block #{evt.blockNumber} · {evt.callerMsp} · tx:{evt.txId.slice(0, 10)}…
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setExpandedEventId(isExpanded ? null : evt.eventId)}
                      className="text-[11px] font-medium text-slate-600 hover:text-slate-900 underline whitespace-nowrap"
                    >
                      {isExpanded ? 'Hide JSON' : 'Inspect'}
                    </button>
                  </div>

                  {isExpanded && (
                    <pre className="mt-2 p-2.5 bg-slate-900 text-slate-100 text-[11px] font-mono overflow-x-auto">
                      {JSON.stringify(evt.payload, null, 2)}
                    </pre>
                  )}
                </div>
              );
            })
          )
        ) : settlements.length === 0 ? (
          <div className="p-6 text-xs text-slate-500 text-center">
            No UPI/IMPS payment settlements recorded yet.
          </div>
        ) : (
          settlements.map((s) => (
            <div key={s.utr} className="p-3.5 hover:bg-slate-50/80 transition-colors space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-mono font-semibold text-emerald-800">{s.utr}</span>
                <span className="font-mono font-semibold tabular-nums text-slate-900">
                  {formatInrFromPaise(s.amountPaise)}
                </span>
              </div>
              <div className="text-[11px] text-slate-700">
                {s.legType} · <span className="font-mono">{s.payerVpa}</span> →{' '}
                <span className="font-mono">{s.payeeVpa}</span>
              </div>
              <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                Rail: {s.rail} (MOCK) · Key: {s.idempotencyKey} · Retries: {s.retryCount} ·{' '}
                {s.latencyMs}ms
              </div>
            </div>
          ))
        )}
      </div>
    </aside>
  );
};
