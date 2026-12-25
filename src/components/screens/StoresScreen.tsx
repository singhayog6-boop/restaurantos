/**
 * StoresScreen — the "multi-store side" of the workspace.
 * Shows which restaurant is active, lets the owner switch between their stores
 * (server-backed via X-Tenant-Id), and manages the store's physical outlets
 * (locations) with plan limits enforced by the server.
 */

import React, { useState } from 'react';
import { useStore } from '../../lib/store';
import {
  Store,
  Plus,
  Trash2,
  Pencil,
  ArrowLeft,
  CheckCircle2,
  MapPin,
  Phone,
  Building2,
  Loader2,
  Crown,
} from 'lucide-react';

export function StoresScreen() {
  const {
    activeTenant,
    memberships,
    outlets,
    switchTenant,
    addOutlet,
    deleteOutlet,
    updateOutlet,
    subscription,
    setCurrentScreen,
  } = useStore();

  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [switching, setSwitching] = useState<string | null>(null);

  const planName = subscription?.planId ? String(subscription.planId).toUpperCase() : 'CURRENT';

  const handleSwitch = async (tenantId: string) => {
    if (tenantId === activeTenant.id || switching) return;
    setSwitching(tenantId);
    setMsg(null);
    try {
      await switchTenant(tenantId);
      setMsg({ kind: 'ok', text: 'Switched store. Workspace reloaded.' });
    } catch (e: any) {
      setMsg({ kind: 'err', text: e?.message || 'Could not switch store.' });
    } finally {
      setSwitching(null);
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setMsg(null);
    const res = await addOutlet({ name: name.trim(), address: address.trim(), phone: phone.trim() });
    setBusy(false);
    if (res.ok) {
      setMsg({ kind: 'ok', text: `Outlet "${name.trim()}" added.` });
      setName('');
      setAddress('');
      setPhone('');
      setShowAdd(false);
    } else {
      setMsg({ kind: 'err', text: res.error });
    }
  };

  const handleDelete = async (id: string, outletName: string) => {
    if (!window.confirm(`Remove outlet "${outletName}"? Its QR codes stop working.`)) return;
    const res = await deleteOutlet(id);
    if (!res.ok) setMsg({ kind: 'err', text: res.error });
    else setMsg({ kind: 'ok', text: `Outlet "${outletName}" removed.` });
  };

  const startEdit = (o: any) => {
    setEditingId(o.id);
    setEditName(o.name || '');
    setEditAddress(o.address || '');
    setEditPhone(o.phone || '');
    setMsg(null);
  };

  const handleUpdate = async (id: string) => {
    if (!editName.trim()) return;
    setEditBusy(true);
    setMsg(null);
    const res = await updateOutlet(id, { name: editName.trim(), address: editAddress.trim(), phone: editPhone.trim() });
    setEditBusy(false);
    if (res.ok) {
      setMsg({ kind: 'ok', text: `Outlet "${editName.trim()}" updated.` });
      setEditingId(null);
    } else {
      setMsg({ kind: 'err', text: res.error });
    }
  };

  const inputCls = 'w-full px-3.5 py-2.5 rounded-lg border border-neutral-300 bg-white text-sm text-neutral-900 placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700 transition';

  return (
    <div className="min-h-screen bg-snow">
      <div className="max-w-4xl mx-auto px-6 py-8 space-y-6">
        <div>
          <button
            onClick={() => setCurrentScreen('overview')}
            className="text-xs text-neutral-500 hover:text-neutral-800 cursor-pointer inline-flex items-center gap-1 mb-2"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to dashboard
          </button>
          <h1 className="text-2xl font-bold tracking-tight text-neutral-900 flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-lg bg-emerald-800 text-white grid place-items-center">
              <Store className="w-5 h-5" />
            </span>
            Stores & Outlets
          </h1>
          <p className="text-sm text-neutral-500 mt-1">
            Every store keeps its own menu, tables, orders and analytics — nothing mixes.
          </p>
        </div>

        {msg && (
          <p
            role="status"
            className={`text-xs rounded-lg border p-3 ${
              msg.kind === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-rose-200 bg-rose-50 text-rose-700'
            }`}
          >
            {msg.text}
          </p>
        )}

        {/* My stores */}
        <section className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6 space-y-4">
          <div>
            <h2 className="text-base font-bold text-neutral-900 flex items-center gap-2">
              <Building2 className="w-4 h-4 text-emerald-700" /> Your stores · {memberships.length}
            </h2>
            <p className="text-[11px] text-neutral-500 mt-0.5">
              Switching reloads the full workspace for the selected restaurant.
            </p>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            {memberships.map((m) => {
              const t = m.tenant || {};
              const isActive = m.tenantId === activeTenant.id;
              return (
                <button
                  key={m.tenantId}
                  onClick={() => handleSwitch(m.tenantId)}
                  disabled={isActive || !!switching}
                  className={`p-4 rounded-xl border text-left transition-colors cursor-pointer disabled:cursor-default ${
                    isActive
                      ? 'border-emerald-300 bg-emerald-50 ring-1 ring-emerald-300'
                      : 'border-neutral-200 hover:border-neutral-300 hover:bg-neutral-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-neutral-900 truncate">
                      {t.name || m.tenantId}
                    </span>
                    {switching === m.tenantId ? (
                      <Loader2 className="w-4 h-4 animate-spin text-emerald-700 shrink-0" />
                    ) : isActive ? (
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded shrink-0">
                        Active
                      </span>
                    ) : (
                      <span className="text-[10px] font-medium text-neutral-400 shrink-0">Switch →</span>
                    )}
                  </div>
                  <p className="text-[11px] text-neutral-500 mt-1 truncate">
                    /m/{t.slug || m.tenantId} · {m.role}
                  </p>
                  {t.address && <p className="text-[11px] text-neutral-400 mt-0.5 truncate">{t.address}</p>}
                </button>
              );
            })}
          </div>

          <button
            onClick={() => setCurrentScreen('pricing')}
            className="w-full py-2.5 text-xs font-semibold text-emerald-800 border border-emerald-200 hover:bg-emerald-50 rounded-lg transition-colors cursor-pointer inline-flex items-center gap-1.5 justify-center"
          >
            <Plus className="w-3.5 h-3.5" /> Add another store
          </button>
        </section>

        {/* Outlets of the active store */}
        <section className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-neutral-900 flex items-center gap-2">
                <MapPin className="w-4 h-4 text-emerald-700" />
                Outlets · {activeTenant.name}
              </h2>
              <p className="text-[11px] text-neutral-500 mt-0.5">
                Physical locations of this store. Your plan (<span className="font-semibold">{planName}</span>) sets
                how many outlets you can run.
              </p>
            </div>
            <button
              onClick={() => setShowAdd((v) => !v)}
              className="px-4 py-2.5 text-sm font-medium text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg cursor-pointer inline-flex items-center gap-2"
            >
              <Plus className="w-4 h-4" /> Add outlet
            </button>
          </div>

          {showAdd && (
            <form onSubmit={handleAdd} className="p-4 rounded-xl border border-neutral-200 bg-neutral-50/60 space-y-3">
              <div className="grid sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 mb-1" htmlFor="out-name">Outlet name *</label>
                  <input id="out-name" className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Anna Nagar" required maxLength={80} />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 mb-1" htmlFor="out-addr">Address</label>
                  <input id="out-addr" className={inputCls} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Street, city" maxLength={160} />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 mb-1" htmlFor="out-phone">Phone</label>
                  <input id="out-phone" className={inputCls} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91…" maxLength={20} />
                </div>
              </div>
              <div className="flex items-center gap-3">
                <button type="submit" disabled={busy || !name.trim()} className="px-5 py-2.5 text-sm font-medium text-white bg-emerald-800 hover:bg-emerald-900 disabled:opacity-50 rounded-lg cursor-pointer">
                  {busy ? 'Adding…' : 'Create outlet'}
                </button>
                <button type="button" onClick={() => setShowAdd(false)} className="text-sm text-neutral-500 hover:text-neutral-800 cursor-pointer">Cancel</button>
              </div>
            </form>
          )}

          {outlets.length === 0 ? (
            <div className="py-8 text-center space-y-2">
              <MapPin className="w-8 h-8 text-neutral-300 mx-auto" />
              <p className="text-sm text-neutral-500">Loading outlets…</p>
            </div>
          ) : (
            <div className="divide-y divide-neutral-100">
              {outlets.map((o) => (
                <div key={o.id} className="py-3 space-y-2">
                  {editingId === o.id ? (
                    <div className="space-y-2 p-3 rounded-lg bg-neutral-50 border border-neutral-200">
                      <div className="grid sm:grid-cols-3 gap-2">
                        <input className={inputCls} value={editName} onChange={(e) => setEditName(e.target.value)} placeholder="Outlet name" maxLength={80} />
                        <input className={inputCls} value={editAddress} onChange={(e) => setEditAddress(e.target.value)} placeholder="Address" maxLength={160} />
                        <input className={inputCls} value={editPhone} onChange={(e) => setEditPhone(e.target.value)} placeholder="Phone" maxLength={20} />
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleUpdate(o.id)}
                          disabled={editBusy || !editName.trim()}
                          className="px-4 py-1.5 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 disabled:opacity-50 rounded-lg cursor-pointer"
                        >
                          {editBusy ? 'Saving…' : 'Save'}
                        </button>
                        <button type="button" onClick={() => setEditingId(null)} className="text-xs text-neutral-500 hover:text-neutral-800 cursor-pointer">Cancel</button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-3 group">
                      <span className="w-9 h-9 rounded-lg bg-emerald-50 border border-emerald-200 grid place-items-center shrink-0">
                        <MapPin className="w-4 h-4 text-emerald-700" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-neutral-900 truncate flex items-center gap-2">
                          {o.name}
                          <span className="font-mono text-[10px] text-neutral-400">{o.code}</span>
                          {o.isActive && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
                        </p>
                        <p className="text-[11px] text-neutral-500 truncate">
                          {o.address || 'No address yet'}
                          {o.phone && <span className="inline-flex items-center gap-1 ml-2"><Phone className="w-3 h-3" />{o.phone}</span>}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => startEdit(o)}
                          className="text-[11px] text-neutral-400 hover:text-emerald-700 opacity-60 group-hover:opacity-100 transition-opacity inline-flex items-center gap-1 cursor-pointer"
                          title="Edit outlet"
                        >
                          <Pencil className="w-3.5 h-3.5" /> Edit
                        </button>
                        <button
                          onClick={() => handleDelete(o.id, o.name)}
                          className="text-[11px] text-neutral-400 hover:text-rose-600 opacity-60 group-hover:opacity-100 transition-opacity inline-flex items-center gap-1 cursor-pointer"
                          title={outlets.length <= 1 ? 'Cannot remove the last outlet' : 'Remove outlet'}
                          disabled={outlets.length <= 1}
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Remove
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        <div className="flex items-start gap-2.5 p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
          <Crown className="w-4 h-4 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            Need more stores or outlets than your plan allows? Upgrade from Subscription & Billing — your existing
            data stays exactly as it is.
          </p>
        </div>

      </div>
    </div>
  );
}
