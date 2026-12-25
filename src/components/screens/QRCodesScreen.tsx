/**
 * QR Codes Screen — dedicated owner page for every scannable table QR.
 * Live: reads tables straight from the store, so codes refresh the moment a
 * table is added or removed. Each code deep-links to /m/<slug>?table=<T>
 * and downloads as a printable PNG.
 */

import React, { useState } from 'react';
import { useStore } from '../../lib/store';
import { QRCodeImage } from '../common/QRCode';
import { QrCode, Plus, Trash2, RefreshCw, ArrowLeft, Printer, Info } from 'lucide-react';

export function QRCodesScreen() {
  const { activeTenant, tables, outlets, addTable, deleteTable, setCurrentScreen } = useStore();
  const [showAdd, setShowAdd] = useState(false);
  const [tNumber, setTNumber] = useState('');
  const [tSeats, setTSeats] = useState('4');
  const [tSection, setTSection] = useState('Main');
  const [tOutlet, setTOutlet] = useState('');  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const masterUrl = `${origin}/m/${activeTenant.slug}`;
  const numExists = tables.some((t) => t.tableNumber.toUpperCase() === tNumber.trim().toUpperCase());
  const validNum = tNumber.trim().length > 0 && tNumber.trim().length <= 16 && !numExists;

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!validNum) return;
    setBusy(true);
    setErr(null);
    const failure = await addTable({
      tableNumber: tNumber.trim(),
      seatingCapacity: Math.max(1, Math.min(50, parseInt(tSeats, 10) || 4)),
      section: tSection.trim() || 'Main',
      status: 'AVAILABLE',
      outletId: tOutlet || undefined,
    } as any);
    setBusy(false);
    if (failure) {
      setErr(failure);
      return;
    }
    setTNumber('');
    setTOutlet('');
    setTouched(false);
    setShowAdd(false);
  };

  const handleDelete = async (id: string, label: string) => {
    if (!confirm(`Remove ${label}? Its QR code will stop working.`)) return;
    await deleteTable(id);
  };

  return (
    <div className="min-h-screen bg-snow">
      <div className="max-w-5xl mx-auto px-6 py-8 space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <button
              onClick={() => setCurrentScreen('overview')}
              className="text-xs text-neutral-500 hover:text-neutral-800 cursor-pointer inline-flex items-center gap-1 mb-2"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to dashboard
            </button>
            <h1 className="text-2xl font-bold tracking-tight text-neutral-900 flex items-center gap-2.5">
              <span className="w-9 h-9 rounded-lg bg-emerald-800 text-white grid place-items-center">
                <QrCode className="w-5 h-5" />
              </span>
              QR Codes
            </h1>
            <p className="text-sm text-neutral-500 mt-1">
              Live codes for <span className="font-semibold text-neutral-700">{activeTenant.name}</span>.
              Any change here updates the codes instantly.
            </p>
          </div>
          <button
            onClick={() => setShowAdd((v) => !v)}
            className="px-4 py-2.5 text-sm font-medium text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg cursor-pointer inline-flex items-center gap-2"
          >
            <Plus className="w-4 h-4" /> Add table
          </button>
        </div>

        {/* Add table form */}
        {showAdd && (
          <form onSubmit={handleAdd} className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-5 space-y-4">
            <div className="grid sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-sm font-medium text-neutral-700 mb-1.5" htmlFor="qr-table-num">Table number</label>
                <input
                  id="qr-table-num"
                  value={tNumber}
                  onChange={(e) => setTNumber(e.target.value)}
                  onBlur={() => setTouched(true)}
                  placeholder="e.g. T4"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-neutral-300 bg-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700"
                />
                {touched && tNumber.trim() !== '' && !validNum && (
                  <p className="text-[11px] text-rose-600 mt-1">
                    {numExists ? 'That table already exists.' : '1-16 characters.'}
                  </p>
                )}
              </div>
              <div>
                <label className="block text-sm font-medium text-neutral-700 mb-1.5" htmlFor="qr-table-seats">Seats</label>
                <input
                  id="qr-table-seats"
                  type="number"
                  min={1}
                  max={50}
                  value={tSeats}
                  onChange={(e) => setTSeats(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-neutral-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-neutral-700 mb-1.5" htmlFor="qr-table-section">Section</label>
                <input
                  id="qr-table-section"
                  value={tSection}
                  onChange={(e) => setTSection(e.target.value)}
                  placeholder="Main"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-neutral-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700"
                />
              </div>
            </div>
            {outlets.length > 1 && (
              <div>
                <label className="block text-sm font-medium text-neutral-700 mb-1.5" htmlFor="qr-table-outlet">Outlet</label>
                <select
                  id="qr-table-outlet"
                  value={tOutlet}
                  onChange={(e) => setTOutlet(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-neutral-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700"
                >
                  <option value="">Default (first outlet)</option>
                  {outlets.map((o) => (
                    <option key={o.id} value={o.id}>{o.name} ({o.code})</option>
                  ))}
                </select>
              </div>
            )}
            {err && <p className="text-xs text-rose-600">{err}</p>}
            <div className="flex items-center gap-3">
              <button type="submit" disabled={busy || !validNum} className="px-5 py-2.5 text-sm font-medium text-white bg-emerald-800 hover:bg-emerald-900 disabled:opacity-50 rounded-lg cursor-pointer">
                {busy ? 'Adding…' : 'Create table + QR'}
              </button>
              <button type="button" onClick={() => setShowAdd(false)} className="text-sm text-neutral-500 hover:text-neutral-800 cursor-pointer">Cancel</button>
            </div>
          </form>
        )}

        {/* Master QR */}
        <section className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6">
          <div className="flex flex-wrap items-center gap-6">
            <QRCodeImage
              value={masterUrl}
              size={168}
              alt="Master menu QR"
              downloadable
              downloadName={`${activeTenant.slug}-menu.png`}
            />
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-bold text-neutral-900 flex items-center gap-2">
                <Printer className="w-4 h-4 text-emerald-700" /> Master menu QR
              </h2>
              <p className="text-sm text-neutral-500 mt-1 leading-relaxed">
                One code for the entrance, counter, or takeaway menu. Opens{' '}
                <span className="font-mono text-xs text-neutral-700">{masterUrl}</span> — the guest picks
                their table on the page.
              </p>
              <button
                onClick={() => window.print()}
                className="mt-3 px-3.5 py-2 text-xs font-medium text-emerald-800 border border-emerald-200 hover:bg-emerald-50 rounded-lg cursor-pointer"
              >
                Print this page
              </button>
            </div>
          </div>
        </section>

        {/* Per-table QRs */}
        <section className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-neutral-900 flex items-center gap-2">
                <RefreshCw className="w-4 h-4 text-emerald-700" /> Table codes · live
              </h2>
              <p className="text-[11px] text-neutral-500 mt-0.5">
                {tables.length} table{tables.length === 1 ? '' : 's'} · scan opens the menu with the table pre-selected
              </p>
            </div>
          </div>

          {tables.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <QrCode className="w-9 h-9 text-neutral-300 mx-auto" />
              <p className="text-sm text-neutral-600 font-medium">No tables yet</p>
              <p className="text-xs text-neutral-400">Add your first table to generate its QR code.</p>
              <button onClick={() => setShowAdd(true)} className="mt-1 px-4 py-2 text-sm font-medium text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg cursor-pointer inline-flex items-center gap-2">
                <Plus className="w-4 h-4" /> Add table
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
              {tables.map((t) => (
                <div key={t.id} className="p-3.5 bg-neutral-50 rounded-xl border border-neutral-200 flex flex-col items-center gap-2 group">
                  <span className="font-mono font-bold text-xs text-neutral-900">Table {t.tableNumber}</span>
                  <span className="text-[10px] text-neutral-400 -mt-1">{t.section} · {t.seatingCapacity} seats</span>
                  <QRCodeImage
                    value={`${origin}/m/${activeTenant.slug}?table=${encodeURIComponent(t.tableNumber)}`}
                    size={124}
                    alt={`QR for table ${t.tableNumber}`}
                    downloadable
                    downloadName={`${activeTenant.slug}-table-${t.tableNumber}.png`}
                  />
                  <button
                    onClick={() => handleDelete(t.id, `Table ${t.tableNumber}`)}
                    className="text-[11px] text-neutral-400 hover:text-rose-600 cursor-pointer inline-flex items-center gap-1 opacity-60 group-hover:opacity-100 transition-opacity"
                  >
                    <Trash2 className="w-3 h-3" /> Remove
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Tips */}
        <div className="flex items-start gap-2.5 p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
          <Info className="w-4 h-4 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            Print each code on a small standee and place it on the matching table. When a guest scans,
            the table number is filled in automatically and the order lands on your POS and kitchen
            display in real time.
          </p>
        </div>
      </div>
    </div>
  );
}
