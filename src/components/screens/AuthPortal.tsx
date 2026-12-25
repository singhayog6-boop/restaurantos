import React, { useEffect, useState } from 'react';
import { useStore } from '../../lib/store';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/session-workspace';
import { UtensilsCrossed, ShieldCheck, ArrowRight } from 'lucide-react';
import type { ConsentGranted } from '../../types';

type AuthMode = 'signin' | 'signup' | 'forgot' | 'reset';
const CONSENT_KEY = 'ros_dpdp_consent';

export function AuthPortal() {
  const { login, register, authLoading, authError, setCurrentScreen } = useStore();
  const [mode, setMode] = useState<AuthMode>('signin');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [cNecessary, setCNecessary] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(CONSENT_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<ConsentGranted> & { v?: number };
      if (parsed.v !== 1) return;
      if (parsed.necessary) setCNecessary(true);
    } catch { /* ignore */ }
  }, []);

  const buildConsent = (): ConsentGranted => ({ necessary: cNecessary, analytics: false, marketing: false, profile: false, timestamp: Date.now() });

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(''); setSuccess('');
    if (mode === 'forgot') {
      setResetBusy(true);
      try {
        const res = await api.requestPasswordReset({ email: email.trim() });
        setSuccess(res.message || 'If an account exists, a reset token was issued. Check the server console in local/dev setups.');
        setMode('reset');
      } catch (e: unknown) { setError(errorMessage(e, 'Could not request a reset token.')); }
      finally { setResetBusy(false); }
      return;
    }
    if (mode === 'reset') {
      setResetBusy(true);
      try {
        const res = await api.confirmPasswordReset({ token: resetToken.trim(), newPassword });
        setSuccess(res.message || 'Password updated. Sign in with your new password.');
        setMode('signin'); setPassword(''); setResetToken(''); setNewPassword('');
      } catch (e: unknown) { setError(errorMessage(e, 'Could not reset the password.')); }
      finally { setResetBusy(false); }
      return;
    }
    try {
      const doBootstrap = async (token: string) => {
        const r = await fetch('/api/auth/bootstrap-workspace', { method:'POST', headers:{'Content-Type':'application/json', Authorization:`Bearer ${token}`}, body: JSON.stringify({ restaurantName: fullName ? `${fullName.split(' ')[0]}'s Restaurant` : 'My Restaurant' }) });
        if (!r.ok) throw new Error('Could not set up workspace.');
      };
      if (mode === 'signup') {
        if (!cNecessary) { setError('Please tick the required consent box to create your account.'); return; }
        const memberships = await register(email.trim(), fullName.trim(), password, phone.trim(), buildConsent());
        if (memberships.length === 0) {
          const token = localStorage.getItem('ros_access_token') || localStorage.getItem('ros_platform_token') || '';
          if (token) await doBootstrap(token);
          window.location.reload();
          return;
        }
        setCurrentScreen('overview');
      } else {
        const memberships = await login(email.trim(), password);
        if (memberships.length === 0) {
          const token = localStorage.getItem('ros_access_token') || localStorage.getItem('ros_platform_token') || '';
          if (token) await doBootstrap(token);
          window.location.reload();
          return;
        }
        setCurrentScreen('overview');
      }
    } catch (e: unknown) { setError(errorMessage(e, authError || 'Authentication failed. Please try again.')); }
  };

  return <main className="min-h-screen bg-mist flex items-center justify-center px-5 py-12 text-neutral-900">
    <div className="w-full max-w-5xl overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-md">
      <div aria-hidden="true" className="h-1 w-full bg-emerald-800" />
      <div className="grid md:grid-cols-2">
      <section className="hidden md:flex flex-col justify-between bg-emerald-950 p-10 text-white">
        <div className="flex items-center gap-3"><span className="rounded-xl bg-white/10 p-3"><UtensilsCrossed /></span><span className="text-xl font-bold">RestaurantOS</span></div>
        <div><p className="text-xs font-semibold uppercase tracking-[.2em] text-emerald-300">Open-source restaurant platform</p><h1 className="mt-4 text-4xl font-bold leading-tight">Your restaurant, one workspace.</h1><p className="mt-4 leading-7 text-emerald-100/80">Create an owner account, set up your restaurant, and manage POS, QR menu, kitchen, and reports. Free and self-hosted.</p></div>
        <div className="flex items-center gap-2 text-sm text-emerald-100/80"><ShieldCheck size={17} /> Your data stays on your installation.</div>
      </section>
      <section className="p-7 sm:p-10">
        <div className="md:hidden mb-8 flex items-center gap-2 font-bold text-xl"><UtensilsCrossed className="text-emerald-800" /> RestaurantOS</div>
        <div className="flex gap-2 rounded-xl bg-neutral-100 p-1"><button type="button" onClick={() => { setMode('signup'); setError(''); setSuccess(''); }} className={`flex-1 rounded-lg py-2.5 text-sm font-semibold ${mode === 'signup' ? 'bg-white shadow text-emerald-900' : 'text-neutral-600'}`}>Create account</button><button type="button" onClick={() => { setMode('signin'); setError(''); setSuccess(''); }} className={`flex-1 rounded-lg py-2.5 text-sm font-semibold ${mode === 'signin' ? 'bg-white shadow text-emerald-900' : 'text-neutral-600'}`}>Sign in</button></div>
        <h2 className="mt-7 text-2xl font-bold">{mode === 'signup' ? 'Create your free account' : mode === 'signin' ? 'Welcome back' : mode === 'forgot' ? 'Reset your password' : 'Choose a new password'}</h2>
        <p className="mt-2 text-sm text-neutral-500">{mode === 'signup' ? 'Create an owner account and start setting up your restaurant.' : mode === 'signin' ? 'Sign in to continue to your restaurant workspace.' : mode === 'forgot' ? 'Enter your email to request a reset token.' : 'Paste the reset token and set a new password.'}</p>
        <form onSubmit={submit} className="mt-6 space-y-4">
          {mode === 'signup' && <label className="block text-sm font-medium">Your name<input autoComplete="name" required value={fullName} onChange={e => setFullName(e.target.value)} className="mt-1.5 w-full rounded-xl border border-neutral-300 px-3.5 py-3 outline-none focus:border-emerald-700" placeholder="Your full name"/></label>}
          {(mode === 'signup' || mode === 'signin' || mode === 'forgot') && <label className="block text-sm font-medium">Email<input autoComplete="email" type="email" required value={email} onChange={e => setEmail(e.target.value)} className="mt-1.5 w-full rounded-xl border border-neutral-300 px-3.5 py-3 outline-none focus:border-emerald-700" placeholder="you@restaurant.com"/></label>}
          {mode === 'signup' && <label className="block text-sm font-medium">Phone (optional)<input autoComplete="tel" type="tel" value={phone} onChange={e => setPhone(e.target.value)} className="mt-1.5 w-full rounded-xl border border-neutral-300 px-3.5 py-3 outline-none focus:border-emerald-700" placeholder="+91"/></label>}
          {mode === 'reset' && <label className="block text-sm font-medium">Reset token<input autoComplete="one-time-code" required value={resetToken} onChange={e => setResetToken(e.target.value)} className="mt-1.5 w-full rounded-xl border border-neutral-300 px-3.5 py-3 font-mono text-sm outline-none focus:border-emerald-700" placeholder="Token from server console"/></label>}
          {(mode === 'signup' || mode === 'signin' || mode === 'reset') && <label className="block text-sm font-medium">{mode === 'reset' ? 'New password' : 'Password'}<input autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} type="password" minLength={mode === 'signin' ? 1 : 8} required value={mode === 'reset' ? newPassword : password} onChange={e => mode === 'reset' ? setNewPassword(e.target.value) : setPassword(e.target.value)} className="mt-1.5 w-full rounded-xl border border-neutral-300 px-3.5 py-3 outline-none focus:border-emerald-700" placeholder={mode === 'signin' ? 'Your password' : 'At least 8 characters'}/></label>}
          {mode === 'signup' && (
            <label className="flex items-start gap-2.5 cursor-pointer rounded-xl border border-neutral-200 bg-neutral-50 p-3">
              <input type="checkbox" required checked={cNecessary} onChange={(e) => { setCNecessary(e.target.checked); setError(''); }} className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-700 cursor-pointer" />
              <span className="text-xs leading-4 text-neutral-700">I agree to use this self-hosted RestaurantOS installation and understand my data is stored on this system. <a href="#/privacy" className="text-emerald-800 underline">Privacy</a> · <a href="#/terms" className="text-emerald-800 underline">Terms</a></span>
            </label>
          )}
          {(error || authError) && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error || authError}</p>}
          {success && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{success}</p>}
          <button disabled={authLoading || resetBusy} className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-800 px-4 py-3.5 font-semibold text-white hover:bg-emerald-900 disabled:opacity-50">{mode === 'signup' ? 'Create account and continue' : mode === 'signin' ? 'Sign in' : mode === 'forgot' ? (resetBusy ? 'Requesting…' : 'Request reset token') : (resetBusy ? 'Saving…' : 'Set new password')} <ArrowRight size={17} /></button>
        </form>
        {mode === 'signin' && <p className="mt-3 text-center text-xs text-neutral-500"><button type="button" onClick={() => { setMode('forgot'); setError(''); setSuccess(''); }} className="text-emerald-800 font-medium hover:underline cursor-pointer">Forgot password?</button></p>}
        {(mode === 'forgot' || mode === 'reset') && <p className="mt-3 text-center text-xs text-neutral-500"><button type="button" onClick={() => { setMode('signin'); setError(''); setSuccess(''); }} className="text-emerald-800 font-medium hover:underline cursor-pointer">← Back to sign in</button></p>}
      </section>
      </div>
    </div>
  </main>;
}
