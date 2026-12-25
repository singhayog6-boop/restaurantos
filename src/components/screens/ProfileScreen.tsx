/**
 * ProfileScreen — Account settings for the signed-in user.
 * Sections: Profile details, Change password, Account deletion, Session (sign out).
 * DPDP Act 2023 compliant: users can delete their account and all personal data.
 */

import React, { useState } from 'react';
import { useStore } from '../../lib/store';
import { UserRound, KeyRound, LogOut, Trash2, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';

function initials(name: string): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function ProfileScreen() {
  const { currentUser, activeTenant, updateProfile, changePassword, logout, deleteAccount, setCurrentScreen } = useStore();

  const [fullName, setFullName] = useState(currentUser.fullName);
  const [phone, setPhone] = useState(currentUser.phone || '');
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileMsg, setProfileMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [pwSaving, setPwSaving] = useState(false);
  const [pwMsg, setPwMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [deleteTyping, setDeleteTyping] = useState('');
  const [deleteSaving, setDeleteSaving] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleProfileSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim()) return;
    setProfileSaving(true);
    setProfileMsg(null);
    const res = await updateProfile({ fullName: fullName.trim(), phone: phone.trim() });
    setProfileSaving(false);
    setProfileMsg(res.ok ? { kind: 'ok', text: 'Profile updated.' } : { kind: 'err', text: res.error });
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwMsg(null);
    if (newPw.length < 8) return setPwMsg({ kind: 'err', text: 'New password must be at least 8 characters.' });
    if (newPw !== confirmPw) return setPwMsg({ kind: 'err', text: 'New passwords do not match.' });
    setPwSaving(true);
    const res = await changePassword(curPw, newPw);
    setPwSaving(false);
    if (res.ok) {
      setPwMsg({ kind: 'ok', text: 'Password changed.' });
      setCurPw(''); setNewPw(''); setConfirmPw('');
    } else {
      setPwMsg({ kind: 'err', text: res.error });
    }
  };

  const handleLogout = async () => {
    await logout();
  };

  const openDeleteConfirm = () => {
    setDeleteTyping('');
    setDeleteError(null);
    setDeleteConfirm(true);
  };

  const closeDeleteConfirm = () => {
    setDeleteConfirm(false);
    setDeleteTyping('');
    setDeleteError(null);
  };

  const handleDeleteAccount = async () => {
    if (deleteTyping.trim().toLowerCase() !== 'delete my account') {
      return; // confirmation text must match exactly before deletion proceeds
    }
    setDeleteSaving(true);
    setDeleteError(null);
    try {
      const res = await deleteAccount();
      if (res.ok) {
        await logout();
        setCurrentScreen('home');
      } else {
        setDeleteSaving(false);
        setDeleteError(res.error || 'Account deletion failed.');
      }
    } catch {
      setDeleteSaving(false);
      setDeleteError('Account deletion failed. Please try again.');
    }
  };

  const inputCls = 'w-full px-3.5 py-2.5 rounded-lg border border-neutral-300 bg-white text-sm text-neutral-900 placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700 transition';
  const labelCls = 'block text-sm font-medium text-neutral-700 mb-1.5';

  return (
    <div className="min-h-screen bg-canvas">
      <div className="max-w-3xl mx-auto px-6 py-10 space-y-6">
        <div className="flex items-center gap-4">
          <div className="w-16 h-16 rounded-full bg-emerald-800 text-white grid place-items-center text-xl font-bold select-none">
            {initials(currentUser.fullName)}
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-neutral-900">{currentUser.fullName}</h1>
            <p className="text-sm text-neutral-500">{currentUser.email}</p>
            {activeTenant?.name && <p className="text-xs text-neutral-400 mt-0.5">{activeTenant.name}</p>}
          </div>
        </div>

        {/* Profile details */}
        <section className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6">
          <div className="flex items-center gap-2 mb-5">
            <UserRound className="w-5 h-5 text-emerald-700" />
            <h2 className="text-base font-semibold text-neutral-900">Profile details</h2>
          </div>
          <form onSubmit={handleProfileSave} className="space-y-4">
            <div>
              <label className={labelCls} htmlFor="profile-fullname">Full name</label>
              <input id="profile-fullname" className={inputCls} value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Your full name" />
            </div>
            <div>
              <label className={labelCls} htmlFor="profile-phone">Phone</label>
              <input id="profile-phone" className={inputCls} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 …" />
            </div>
            {profileMsg && (
              <div className={`flex items-center gap-2 text-sm ${profileMsg.kind === 'ok' ? 'text-emerald-700' : 'text-rose-600'}`}>
                {profileMsg.kind === 'ok' ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
                {profileMsg.text}
              </div>
            )}
            <button type="submit" disabled={profileSaving || !fullName.trim()} className="px-5 py-2.5 text-sm font-medium text-white bg-emerald-800 hover:bg-emerald-900 disabled:opacity-50 rounded-lg cursor-pointer inline-flex items-center gap-2">
              {profileSaving && <Loader2 className="w-4 h-4 animate-spin" />}
              Save changes
            </button>
          </form>
        </section>

        {/* Change password */}
        <section className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6">
          <div className="flex items-center gap-2 mb-5">
            <KeyRound className="w-5 h-5 text-emerald-700" />
            <h2 className="text-base font-semibold text-neutral-900">Change password</h2>
          </div>
          <form onSubmit={handlePasswordChange} className="space-y-4">
            <div>
              <label className={labelCls} htmlFor="pw-current">Current password</label>
              <input id="pw-current" type="password" className={inputCls} value={curPw} onChange={(e) => setCurPw(e.target.value)} placeholder="••••••••" />
            </div>
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className={labelCls} htmlFor="pw-new">New password</label>
                <input id="pw-new" type="password" className={inputCls} value={newPw} onChange={(e) => setNewPw(e.target.value)} placeholder="••••••••" />
              </div>
              <div>
                <label className={labelCls} htmlFor="pw-confirm">Confirm new password</label>
                <input id="pw-confirm" type="password" className={inputCls} value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} placeholder="••••••••" />
              </div>
            </div>
            {pwMsg && (
              <div className={`flex items-center gap-2 text-sm ${pwMsg.kind === 'ok' ? 'text-emerald-700' : 'text-rose-600'}`}>
                {pwMsg.kind === 'ok' ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
                {pwMsg.text}
              </div>
            )}
            <button type="submit" disabled={pwSaving || !curPw || !newPw} className="px-5 py-2.5 text-sm font-medium text-white bg-emerald-800 hover:bg-emerald-900 disabled:opacity-50 rounded-lg cursor-pointer inline-flex items-center gap-2">
              {pwSaving && <Loader2 className="w-4 h-4 animate-spin" />}
              Update password
            </button>
          </form>
        </section>

        {/* Account Deletion - DPDP Act 2023 Right to Erasure */}
        <section className="bg-white rounded-2xl border-2 border-neutral-100 p-6">
          <div className="flex items-center gap-2 mb-5">
            <Trash2 className="w-5 h-5 text-rose-600" />
            <h2 className="text-base font-semibold text-neutral-900">Delete your account</h2>
          </div>
          <p className="text-sm text-neutral-600 leading-relaxed mb-4">
            Under the DPDP Act 2023, you have the right to erasure. Deleting your account will permanently remove your
            personal profile data from our servers. Order records required for tax/accounting purposes may be retained
            as required by law but will be anonymized.
          </p>
          <div className="space-y-3">
            <div>
              <label className={labelCls}>Type "delete my account" to confirm</label>
              <input
                id="delete-confirm"
                className={inputCls}
                value={deleteTyping}
                onChange={(e) => setDeleteTyping(e.target.value)}
                placeholder="delete my account"
              />
            </div>
            <button
              onClick={openDeleteConfirm}
              disabled={deleteSaving}
              className="w-full px-5 py-2.5 text-sm font-medium text-rose-600 border border-rose-200 hover:bg-rose-50 rounded-lg cursor-pointer inline-flex items-center gap-2 disabled:opacity-50"
            >
              <Trash2 className="w-4 h-4" /> Delete account permanently
            </button>
          </div>
        </section>

        {/* Delete confirmation dialog */}
        {deleteConfirm && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
            <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-neutral-100">
              <div className="flex items-center gap-2 mb-3">
                <AlertCircle className="w-5 h-5 text-rose-600" />
                <h3 className="text-base font-semibold text-neutral-900">Delete account?</h3>
              </div>
              <p className="text-sm text-neutral-600 leading-relaxed mb-4">
                This action is irreversible. Your account, profile, and personal data will be permanently deleted from our servers.
                Restaurant order records required for tax law may be retained but anonymized.
              </p>
              <div className="space-y-2">
                <label className={labelCls}>Confirm by typing</label>
                <input
                  id="confirm-delete-input"
                  className={inputCls}
                  value={deleteTyping}
                  onChange={(e) => setDeleteTyping(e.target.value)}
                  placeholder="delete my account"
                  autoFocus
                />
                <p className="text-[10px] text-neutral-500">Type exactly: delete my account</p>
                {deleteError && (
                  <p role="alert" className="text-xs text-rose-600 font-medium">{deleteError}</p>
                )}
              </div>
              <div className="flex gap-3 mt-4">
                <button
                  onClick={closeDeleteConfirm}
                  className="flex-1 px-5 py-2.5 text-sm font-medium text-neutral-600 bg-neutral-50 border border-neutral-200 rounded-lg hover:bg-neutral-100 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  onClick={handleDeleteAccount}
                  disabled={deleteSaving || deleteTyping.toLowerCase() !== 'delete my account'}
                  className="flex-1 px-5 py-2.5 text-sm font-medium text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 rounded-lg cursor-pointer inline-flex items-center gap-2"
                >
                  {deleteSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                  Delete account
                </button>
              </div>
              <div className="mt-3 pt-2 border-t border-neutral-100">
                <p className="text-[10px] text-neutral-400">
                  <a href="#/terms" className="text-emerald-800 hover:underline">Terms</a>
                  {' · '}
                  <a href="#/privacy" className="text-emerald-800 hover:underline">Privacy Policy</a>
                  {' · '}
                  <a href="#/faq" className="text-emerald-800 hover:underline">FAQs</a>
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Session */}
        <section className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-neutral-900">Session</h2>
              <p className="text-sm text-neutral-500">Sign out of this device.</p>
            </div>
            <button onClick={handleLogout} className="px-4 py-2.5 text-sm font-medium text-rose-600 border border-rose-200 hover:bg-rose-50 rounded-lg cursor-pointer inline-flex items-center gap-2">
              <LogOut className="w-4 h-4" /> Sign out
            </button>
          </div>
        </section>

        <div className="pt-2">
          <button onClick={() => setCurrentScreen('overview')} className="text-sm text-neutral-500 hover:text-neutral-800 cursor-pointer">← Back to dashboard</button>
        </div>
      </div>
    </div>
  );
}
