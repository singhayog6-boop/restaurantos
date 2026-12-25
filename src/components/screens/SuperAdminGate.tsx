import React, { useEffect, useState } from 'react';
import { useStore } from '../../lib/store';
import { ShieldCheck } from 'lucide-react';
import { SuperAdminConsole } from './SuperAdminConsole';

export function SuperAdminGate() {
  const { currentUser, authToken, authLoading, authError, login, logout, refreshSession } = useStore();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [localError, setLocalError] = useState('');
  useEffect(() => { if (authToken) void refreshSession(); }, []);
  if (authToken && currentUser?.isPlatformAdmin) return <SuperAdminConsole />;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setLocalError('');
    try {
      await login(email.trim(), password);
      // State updates asynchronously; next render performs the role gate.
    } catch (error: any) { setLocalError(error?.message || 'Sign-in failed.'); }
  };
  return <main className="min-h-screen bg-neutral-950 text-neutral-100 flex items-center justify-center p-5"><form onSubmit={submit} className="w-full max-w-md rounded-2xl border border-neutral-800 bg-neutral-900 p-8 shadow-xl"><div className="mb-6 flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-900"><ShieldCheck className="h-6 w-6 text-emerald-300" /></div><p className="text-xs uppercase tracking-widest text-emerald-300">Restricted operator access</p><h1 className="mt-2 text-2xl font-bold">RestaurantOS Super Admin</h1><p className="mt-2 text-sm text-neutral-400">Sign in with your platform operator account. Restaurant accounts are not allowed here.</p>{authToken && !currentUser?.isPlatformAdmin && <div className="mt-4 rounded-lg border border-rose-900 bg-rose-950 p-3 text-sm text-rose-200">This account does not have Super Admin permissions. Sign out and use the platform operator account.<button type="button" onClick={() => void logout()} className="ml-2 underline">Sign out</button></div>}<label className="mt-5 block text-sm">Email<input autoComplete="username" type="email" required value={email} onChange={e=>setEmail(e.target.value)} className="mt-1 w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2.5 outline-none focus:border-emerald-500" /></label><label className="mt-4 block text-sm">Password<input autoComplete="current-password" type="password" required value={password} onChange={e=>setPassword(e.target.value)} className="mt-1 w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2.5 outline-none focus:border-emerald-500" /></label>{(localError || authError) && <p role="alert" className="mt-3 text-sm text-rose-300">{localError || authError}</p>}<button disabled={authLoading} className="mt-6 w-full rounded-lg bg-emerald-700 px-4 py-3 text-sm font-bold disabled:opacity-50">{authLoading ? 'Signing in…' : 'Sign in securely'}</button></form></main>;
}
