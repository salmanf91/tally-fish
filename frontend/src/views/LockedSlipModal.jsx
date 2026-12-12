import React from 'react';
import { Lock, AlertTriangle, X, Edit3, Trash2 } from 'lucide-react';

export default function LockedSlipModal({ entry, onClose, onEditEntry, onDeleteEntry }) {
  if (!entry) return null;

  const isHoldReview = entry.status === 'HOLD_REVIEW';

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white max-w-md w-full rounded-3xl p-5 border border-slate-200 shadow-xl space-y-4">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-bold text-slate-900">
                {entry.daily_sl_no != null && entry.daily_sl_no !== '' && entry.daily_sl_no !== '—'
                  ? `Entry #${entry.daily_sl_no}`
                  : 'Entry (No Slip #)'}
              </h3>
              {isHoldReview ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-300">
                  <AlertTriangle className="w-3 h-3 text-amber-600" /> Held for Review
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                  <Lock className="w-3 h-3 text-emerald-600" /> Locked
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              {entry.entry_date ? new Date(entry.entry_date).toLocaleDateString() : 'Today'}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Lock Alert Banner */}
        {isHoldReview ? (
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-medium">
            {entry.lockReason ||
              'Admin assigned purchase rates while this entry was offline. Edits have been diverted for Admin Review.'}
          </div>
        ) : (
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-medium">
            Rate set by admin, so this entry is locked for staff. Ask admin if something needs changing.
          </div>
        )}

        {/* Party & Remarks */}
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
            Vendor / Party
          </span>
          <h4 className="text-sm font-bold text-slate-900">{entry.party_name}</h4>
          <p className="text-xs text-slate-600 font-mono mt-1">{entry.remarks}</p>
        </div>

        {/* Vehicle & Weight Formula */}
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
            Weighbridge Weights
          </span>
          <p className="text-xs text-slate-600">
            Vehicle: <strong className="font-mono text-slate-800">{entry.vehicle_no}</strong>
          </p>
          <div className="font-mono text-xs font-bold text-slate-800 pt-1">
            {Number(entry.gross_loaded_kg).toLocaleString()} − {Number(entry.empty_tare_kg).toLocaleString()} − {Number(entry.ice_water_kg || 0).toLocaleString()} ={' '}
            <span className="text-emerald-700 text-sm font-black">{Number(entry.net_kg).toLocaleString()} kg</span>
          </div>
        </div>

        <div className="flex gap-2">
          {onEditEntry && (
            <button
              onClick={() => {
                onClose();
                onEditEntry(entry);
              }}
              className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-bold text-xs shadow-sm flex items-center justify-center gap-1.5 transition-colors"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>Edit Slip</span>
            </button>
          )}
          {onDeleteEntry && (
            <button
              onClick={() => {
                onClose();
                onDeleteEntry(entry);
              }}
              className="py-2.5 px-3 rounded-xl bg-rose-50 border border-rose-200 hover:bg-rose-100 text-rose-700 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete</span>
            </button>
          )}
          <button
            onClick={onClose}
            className={`py-2.5 rounded-xl bg-slate-100 text-slate-700 font-bold text-xs hover:bg-slate-200 transition-colors ${
              !onEditEntry ? 'w-full' : 'px-4'
            }`}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

