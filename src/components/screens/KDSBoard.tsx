/**
 * Screen 8: Kitchen Display System (KDS)
 * High-visibility dark theme (#121417), high-contrast readability.
 *
 * Ticket anatomy (top to bottom): which restaurant, which order/table, which dishes to make.
 * Orders are bucketed by day so a carry-over ticket from yesterday can never be mistaken for
 * today's — there is always an explicit cross-day warning instead.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../../lib/store';
import { OrderStatus, RestaurantOrder } from '../../types';
import {
  CookingPot,
  Clock,
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
  Volume2,
  VolumeX,
  BellRing,
  CalendarDays,
  RefreshCw,
  AlertTriangle,
  XCircle,
  Mic,
  MicOff,
  Speaker,
} from 'lucide-react';
import {
  announceOrder,
  loadKitchenVoiceSettings,
  saveKitchenVoiceSettings,
  type KitchenVoiceSettings,
} from '../../lib/kitchen-voice';

type DayBucket = 'TODAY' | 'YESTERDAY' | 'EARLIER';

const BUCKET_LABEL: Record<DayBucket, string> = {
  TODAY: 'Today',
  YESTERDAY: 'Yesterday',
  EARLIER: 'Earlier',
};

/** Local-midnight day difference so "today" means the kitchen's today, not UTC's. */
function bucketOf(iso: string | undefined): DayBucket {
  if (!iso) return 'TODAY';
  const created = new Date(iso);
  if (Number.isNaN(created.getTime())) return 'TODAY';
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const startOfCreated = new Date(created);
  startOfCreated.setHours(0, 0, 0, 0);
  const days = Math.round((startOfToday.getTime() - startOfCreated.getTime()) / 86_400_000);
  if (days <= 0) return 'TODAY';
  if (days === 1) return 'YESTERDAY';
  return 'EARLIER';
}

/**
 * SOUND
 * =====
 * One AudioContext for the whole screen, created lazily.
 *
 * Why this used to be silent: browsers keep any AudioContext *suspended* until the user has
 * performed a real gesture on the page (autoplay policy). The old code created a brand-new
 * context inside the chime and closed it 1.5s later, so on a freshly loaded kitchen tab it
 * could never leave the "suspended" state — the beep simply never reached the speakers.
 *
 * Fix: keep a single shared context, unlock it from the first click/tap/key press, and tell
 * the operator on screen when the browser is still refusing to play.
 */
let audioCtx: AudioContext | null = null;

function ensureAudioContext(): AudioContext | null {
  if (audioCtx) return audioCtx;
  try {
    const Ctx: typeof AudioContext | undefined =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    audioCtx = new Ctx({ latencyHint: 'interactive' });
    return audioCtx;
  } catch {
    audioCtx = null;
    return null;
  }
}

/** Must run inside a user gesture to satisfy the browser autoplay policy. */
function unlockKitchenAudio(): void {
  const ctx = ensureAudioContext();
  if (!ctx || ctx.state === 'running') return;
  void ctx.resume().catch(() => undefined);
}

function audioIsRunning(): boolean {
  const ctx = ensureAudioContext();
  return !!ctx && ctx.state === 'running';
}

/** Two-tone chime (no media file — works offline / from a file:// bundle). false = browser blocked it. */
async function playNewOrderChime(): Promise<boolean> {
  const ctx = ensureAudioContext();
  if (!ctx) return false;
  if (ctx.state !== 'running') {
    // Last chance: resume() only succeeds if the user has already interacted with this origin.
    try { await ctx.resume(); } catch { return false; }
    // Read the state into a plain string AFTER the await: TypeScript keeps the
    // narrowing from the check above (it can't see resume() mutate ctx.state),
    // so comparing ctx.state directly would be flagged as an impossible branch.
    const stateAfterResume: string = ctx.state;
    if (stateAfterResume !== 'running') return false;
  }
  try {
    const start = ctx.currentTime + 0.03;
    [1046.5, 1568.0].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const t0 = start + i * 0.19;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.35, t0 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.55);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.6);
    });
    return true;
  } catch {
    return false;
  }
}

export function KDSBoard() {
  const { orders, updateOrderStatus, activeTenant, opsError, clearOpsError, refreshOrders, setCurrentScreen } = useStore();

  const [dayFilter, setDayFilter] = useState<DayBucket>('TODAY');
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [newTicketIds, setNewTicketIds] = useState<ReadonlySet<string>>(new Set());
  const [announcement, setAnnouncement] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  /** True while the browser is still refusing to play (no user gesture yet). */
  const [soundBlocked, setSoundBlocked] = useState<boolean>(false);

  // AI voice announcement — a cook hears "naya order, table 7" without looking up.
  const [voiceSettings, setVoiceSettings] = useState<KitchenVoiceSettings>(() => loadKitchenVoiceSettings());
  const [voicePanelOpen, setVoicePanelOpen] = useState(false);
  const voiceSettingsRef = useRef<KitchenVoiceSettings>(voiceSettings);
  useEffect(() => {
    voiceSettingsRef.current = voiceSettings;
    saveKitchenVoiceSettings(voiceSettings);
  }, [voiceSettings]);

  const seenIdsRef = useRef<Set<string> | null>(null);
  /** Screen-open time — orders older than this are backlog, not news. */
  const bootAtRef = useRef<number>(Date.now());
  const soundRef = useRef(soundEnabled);
  const announceTimer = useRef<number | null>(null);
  const newClearTimer = useRef<number | null>(null);
  const baseTitleRef = useRef<string>(document.title);

  useEffect(() => { soundRef.current = soundEnabled; }, [soundEnabled]);

  // Autoplay policy: the kitchen tab must be clicked / tapped / keyed at least once before any
  // beep is allowed. Unlock on the first gesture (and optimistically on load in case the user
  // already interacted with this origin), then keep reporting a still-blocked browser.
  useEffect(() => {
    const unlock = () => unlockKitchenAudio();
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'mousedown', 'touchstart', 'keydown'];
    events.forEach((e) => window.addEventListener(e, unlock, { passive: true }));
    unlockKitchenAudio();
    const probe = window.setInterval(() => setSoundBlocked(soundRef.current && !audioIsRunning()), 2000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, unlock as EventListener));
      window.clearInterval(probe);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep elapsed minutes honest: the tab may sit in the background for hours.
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  // Poll for new tickets while the KDS is open. Deliberately NOT gated on visibility: a kitchen
  // display is usually a background tab, so incoming orders must keep landing there.
  useEffect(() => {
    const id = window.setInterval(() => { void refreshOrders(); }, 8000);
    const onWake = () => { if (document.visibilityState === 'visible') void refreshOrders(); };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', onWake);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', onWake);
    };
  }, [refreshOrders]);

  // Detect tickets that just arrived, then announce them once.
  // Only orders placed *after* this screen opened count as news: the backlog already waiting
  // when the kitchen logged on must not beep like a brand-new ticket.
  useEffect(() => {
    const currentIds = orders.map((o) => o.id);
    if (seenIdsRef.current === null) {
      // First paint of this screen — everything already here is history, not news.
      seenIdsRef.current = new Set(currentIds);
      return;
    }
    const seen = seenIdsRef.current;
    const fresh = currentIds.filter((id) => !seen.has(id));
    currentIds.forEach((id) => seen.add(id));
    if (seen.size > 500) { seen.clear(); currentIds.forEach((id) => seen.add(id)); }
    if (!fresh.length) return;

    const bootAt = bootAtRef.current;
    const arrived = fresh.filter((id) => {
      const order = orders.find((o) => o.id === id);
      const created = order ? Date.parse(order.createdAt || '') : NaN;
      return !Number.isNaN(created) && created >= bootAt;
    });
    if (!arrived.length) return;

    setNewTicketIds((prev) => {
      const next = new Set(prev);
      arrived.forEach((id) => next.add(id));
      return next;
    });

    const first = orders.find((o) => o.id === arrived[0]);
    const table = first?.tableNumber ? `Table ${first.tableNumber}` : first?.orderType || 'Counter';
    const dishes = (first?.items || []).map((i) => `${i.quantity}× ${i.itemName}`).join(', ');
    setAnnouncement(
      `New order ${first?.orderNumber || ''} · ${table}${dishes ? ` — ${dishes}` : ''}` +
        (arrived.length > 1 ? `  (+${arrived.length - 1} more)` : '')
    );
    if (announceTimer.current) window.clearTimeout(announceTimer.current);
    announceTimer.current = window.setTimeout(() => setAnnouncement(null), 9000);

    if (soundRef.current) {
      void playNewOrderChime().then((ok) => setSoundBlocked(!ok));
    }
    // AI voice: announce the table the order landed on.
    if (first && voiceSettingsRef.current.enabled) {
      // If the browser refuses to play (no user gesture yet), show the "tap once" hint.
      void announceOrder(first, voiceSettingsRef.current).then((how) => {
        if (how === 'none') setSoundBlocked(true);
      });
    }

    if (newClearTimer.current) window.clearTimeout(newClearTimer.current);
    newClearTimer.current = window.setTimeout(() => {
      setNewTicketIds((prev) => {
        const next = new Set(prev);
        arrived.forEach((id) => next.delete(id));
        return next;
      });
    }, 60_000);

    return () => {
      if (announceTimer.current) window.clearTimeout(announceTimer.current);
      if (newClearTimer.current) window.clearTimeout(newClearTimer.current);
    };
  }, [orders]);

  // Unread badge in the browser tab while the kitchen is looking elsewhere.
  useEffect(() => {
    const update = () => {
      const n = newTicketIds.size;
      if (n > 0 && document.visibilityState === 'hidden') {
        document.title = `(${n}) new kitchen order${n > 1 ? 's' : ''} — ${activeTenant.name}`;
      } else {
        document.title = baseTitleRef.current;
      }
    };
    update();
    document.addEventListener('visibilitychange', update);
    window.addEventListener('focus', update);
    return () => {
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('focus', update);
      document.title = baseTitleRef.current;
    };
  }, [newTicketIds, activeTenant.name]);

  // Active kitchen orders (excluding completed or cancelled)
  const activeKitchenOrders = orders.filter(
    (o) => o.status !== 'COMPLETED' && o.status !== 'CANCELLED'
  );

  const counts = useMemo(() => {
    const c: Record<DayBucket, number> = { TODAY: 0, YESTERDAY: 0, EARLIER: 0 };
    for (const o of activeKitchenOrders) c[bucketOf(o.createdAt)] += 1;
    return c;
  }, [activeKitchenOrders]);

  const visibleOrders = useMemo(
    () =>
      activeKitchenOrders
        .filter((o) => bucketOf(o.createdAt) === dayFilter)
        .sort((a, b) => {
          const at = Date.parse(a.createdAt) || 0;
          const bt = Date.parse(b.createdAt) || 0;
          return bt - at;
        }),
    [activeKitchenOrders, dayFilter]
  );

  // Tickets that are live right now but hidden behind another date tab.
  const outsideActive = activeKitchenOrders.length - visibleOrders.length;

  const dismissNew = (id: string) => {
    setNewTicketIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };

  const advance = (id: string, status: OrderStatus) => {
    dismissNew(id);
    void updateOrderStatus(id, status);
  };

  // Inline two-step confirm for cancelling a ticket from the kitchen board.
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);
  const cancelOrder = (id: string) => {
    setConfirmCancelId(null);
    dismissNew(id);
    void updateOrderStatus(id, 'CANCELLED', 'Cancelled from kitchen display');
  };

  return (
    <div className="min-h-[calc(100vh-6rem)] bg-kds-bg text-neutral-100 p-6 flex flex-col">
      {opsError && (
        <div className="mx-4 mt-2 rounded border border-amber-600/40 bg-amber-950/50 px-3 py-2 text-sm text-amber-100 flex justify-between gap-2">
          <span>{opsError}</span>
          <button type="button" className="underline text-xs" onClick={() => clearOpsError?.()}>Dismiss</button>
        </div>
      )}

      {announcement && (
        <div
          role="status"
          aria-live="polite"
          className="mb-4 rounded-xl border border-emerald-600/50 bg-emerald-950/70 px-4 py-3 text-sm text-emerald-100 flex items-start gap-3 shadow-lg shadow-emerald-950/40"
        >
          <BellRing className="w-4 h-4 mt-0.5 shrink-0 text-emerald-300" />
          <div className="min-w-0">
            <p className="font-semibold text-emerald-200">New order received · {activeTenant.name}</p>
            <p className="text-xs text-emerald-100/90 break-words">{announcement}</p>
          </div>
          <button
            type="button"
            onClick={() => setAnnouncement(null)}
            className="ml-auto text-[11px] underline shrink-0 text-emerald-300 hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* KDS Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-kds-border shrink-0 mb-4">
        <div className="flex items-center gap-3">
          <button
            onClick={() => setCurrentScreen('pos')}
            className="flex items-center gap-1.5 text-xs font-semibold text-neutral-400 hover:text-white cursor-pointer shrink-0 mr-1"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to POS</span>
          </button>
          <div className="w-9 h-9 rounded-lg bg-emerald-700/20 text-emerald-400 flex items-center justify-center border border-emerald-600/30">
            <CookingPot className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight text-white">Kitchen Display System</h1>
              <span className="text-xs font-mono text-emerald-400 bg-emerald-950/60 px-2.5 py-0.5 rounded border border-emerald-800">
                LIVE
              </span>
            </div>
            <p className="text-xs text-neutral-400 font-mono mt-0.5">
              {activeTenant.name} · {activeKitchenOrders.length} Active Ticket{activeKitchenOrders.length === 1 ? '' : 's'} in Queue
            </p>
          </div>
        </div>

        {/* Day filter (replaces the old station buttons, which filtered nothing) & Sound */}
        <div className="flex items-center gap-3">
          <div className="flex items-center bg-kds-surface p-1 rounded-xl border border-kds-border text-xs">
            <CalendarDays className="w-3.5 h-3.5 text-neutral-500 mx-2 shrink-0" />
            {(['TODAY', 'YESTERDAY', 'EARLIER'] as DayBucket[]).map((bucket) => (
              <button
                key={bucket}
                onClick={() => setDayFilter(bucket)}
                aria-pressed={dayFilter === bucket}
                className={`px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer ${
                  dayFilter === bucket
                    ? 'bg-emerald-700 text-white shadow-xs'
                    : 'text-neutral-400 hover:text-white'
                }`}
              >
                {BUCKET_LABEL[bucket]}
                <span className={`ml-1.5 font-mono ${dayFilter === bucket ? 'text-emerald-100' : 'text-neutral-500'}`}>
                  {counts[bucket]}
                </span>
              </button>
            ))}
          </div>

          <button
            onClick={() => {
              // The click itself is the user gesture that unlocks the AudioContext.
              unlockKitchenAudio();
              const turningOn = !soundEnabled;
              setSoundEnabled(turningOn);
              setSoundBlocked(turningOn && !audioIsRunning());
              // Confirmation beep so the operator hears instantly that the chime is live.
              if (turningOn) void playNewOrderChime().then((ok) => setSoundBlocked(!ok));
            }}
            className={`p-2 rounded-xl border transition-colors cursor-pointer ${
              soundEnabled
                ? 'bg-emerald-900/30 border-emerald-700 text-emerald-400'
                : 'bg-kds-surface border-kds-border text-neutral-500'
            }`}
            title={soundEnabled ? 'New-order chime on — click after re-enabling to hear a test beep' : 'New-order chime muted'}
            aria-pressed={soundEnabled}
          >
            {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>

          {(soundEnabled || voiceSettings.enabled) && soundBlocked && (
            <span
              title="Browsers block all sound until you click or press a key on the page once."
              className="flex items-center gap-1.5 rounded-xl border border-amber-600/50 bg-amber-950/50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-300"
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              Tap once to allow voice announcements
            </span>
          )}

          {/* AI voice announcement — reads out the table of every new order */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setVoicePanelOpen((v) => !v)}
              aria-expanded={voicePanelOpen}
              aria-pressed={voiceSettings.enabled}
              title={voiceSettings.enabled
                ? `AI voice on — announces new orders in ${voiceSettings.language === 'hi' ? 'Hindi' : 'English'}`
                : 'AI voice announcement is off'}
              className={`p-2 rounded-xl border transition-colors cursor-pointer ${
                voiceSettings.enabled
                  ? 'bg-emerald-900/30 border-emerald-700 text-emerald-400'
                  : 'bg-kds-surface border-kds-border text-neutral-500'
              }`}
            >
              {voiceSettings.enabled ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
            </button>

            {voicePanelOpen && (
              <div className="absolute right-0 top-12 z-30 w-72 rounded-xl border border-kds-border bg-kds-surface p-4 space-y-3 text-xs text-neutral-200 shadow-2xl">
                <div>
                  <p className="font-bold text-white text-sm">AI voice announcement</p>
                  <p className="text-[11px] text-neutral-400 mt-0.5">
                    When a new order lands, the screen speaks the table number out loud. Nothing else — short announcements work best on a noisy kitchen floor.
                  </p>
                </div>

                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={voiceSettings.enabled}
                    onChange={(e) => setVoiceSettings((p) => ({ ...p, enabled: e.target.checked }))}
                    className="h-4 w-4 accent-emerald-600"
                  />
                  <span className="font-semibold">Voice announcements</span>
                </label>

                <div>
                  <p className="text-[11px] text-neutral-400 mb-1">Language</p>
                  <div className="flex gap-1.5">
                    {([['hi', 'Hindi'], ['en', 'English']] as const).map(([code, label]) => (
                      <button
                        key={code}
                        type="button"
                        onClick={() => setVoiceSettings((p) => ({ ...p, language: code }))}
                        className={`flex-1 px-2 py-1.5 rounded-lg font-semibold border cursor-pointer ${
                          voiceSettings.language === code
                            ? 'bg-emerald-700 text-white border-emerald-600'
                            : 'bg-transparent text-neutral-400 border-kds-border hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <p className="text-[11px] text-neutral-400">Volume</p>
                    <span className="font-mono text-[11px] text-emerald-300">{Math.round(voiceSettings.volume * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round(voiceSettings.volume * 100)}
                    onChange={(e) => setVoiceSettings((p) => ({ ...p, volume: Number(e.target.value) / 100 }))}
                    className="w-full accent-emerald-600"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => {
                    void announceOrder({ tableNumber: '7', orderType: 'DINE_IN' }, voiceSettings);
                  }}
                  className="w-full px-3 py-2 rounded-lg font-semibold bg-emerald-700 text-white hover:bg-emerald-600 cursor-pointer"
                >
                  Test announcement
                </button>

                <button
                  type="button"
                  onClick={() => setVoicePanelOpen(false)}
                  className="w-full text-[11px] text-neutral-400 hover:text-white cursor-pointer"
                >
                  Close
                </button>
              </div>
            )}
          </div>

          <button
            onClick={() => void refreshOrders()}
            className="p-2 rounded-xl border bg-kds-surface border-kds-border text-neutral-400 hover:text-white transition-colors cursor-pointer"
            title="Refresh tickets now"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Cross-day carry-over warning — never let yesterday's ticket hide inside today's pile */}
      {outsideActive > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-amber-600/50 bg-amber-950/40 px-4 py-2.5 text-xs text-amber-100">
          <AlertTriangleDot />
          <span className="font-medium">
            {outsideActive} active ticket{outsideActive === 1 ? '' : 's'} from another day
            {dayFilter === 'TODAY' ? ' (carried over)' : ''} not shown on this tab.
          </span>
          {(['TODAY', 'YESTERDAY', 'EARLIER'] as DayBucket[]).map((bucket) =>
            bucket !== dayFilter && counts[bucket] > 0 ? (
              <button
                key={bucket}
                type="button"
                onClick={() => setDayFilter(bucket)}
                className="rounded-lg border border-amber-500/60 bg-amber-900/40 px-2.5 py-1 font-semibold text-amber-100 hover:bg-amber-800/60 cursor-pointer"
              >
                Show {BUCKET_LABEL[bucket]} ({counts[bucket]})
              </button>
            ) : null
          )}
        </div>
      )}

      {/* Ticket Grid */}
      {visibleOrders.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center text-neutral-500 space-y-3">
          <CheckCircle2 className="w-12 h-12 text-emerald-500/50" />
          <p className="text-base font-semibold text-neutral-300">
            {activeKitchenOrders.length === 0 ? 'Kitchen Queue Clear' : `No ${BUCKET_LABEL[dayFilter].toLowerCase()} orders`}
          </p>
          <p className="text-xs text-neutral-500">
            {activeKitchenOrders.length === 0
              ? 'All current orders have been prepared and served.'
              : 'Pick another day above to review older tickets.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 overflow-y-auto">
          {visibleOrders.map((order) => {
            const elapsed = elapsedMinutes(order, nowMs);
            const isLate = elapsed > 20;
            const isWarning = elapsed > 12 && !isLate;
            const isNew = newTicketIds.has(order.id);

            return (
              <div
                key={order.id}
                className={`rounded-xl border bg-kds-surface flex flex-col justify-between overflow-hidden shadow-lg transition-[border-color,box-shadow] ${
                  isLate
                    ? 'border-rose-600/80 ring-1 ring-rose-600/50'
                    : isWarning
                    ? 'border-amber-500/80 ring-1 ring-amber-500/30'
                    : isNew
                    ? 'border-emerald-500/80 ring-1 ring-emerald-500/40 animate-pulse'
                    : 'border-kds-border'
                }`}
              >
                {/* Ticket Top Header — restaurant first, so a shared or multi-brand kitchen
                    knows at a glance whose ticket this is. */}
                <div
                  className={`p-3.5 border-b space-y-1.5 ${
                    isLate
                      ? 'bg-rose-950/40 border-rose-900/50'
                      : isWarning
                      ? 'bg-amber-950/40 border-amber-900/50'
                      : isNew
                      ? 'bg-emerald-950/50 border-emerald-800/60'
                      : 'bg-kds-elevated border-kds-border'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[11px] font-bold uppercase tracking-wide text-emerald-300">
                      {activeTenant.name}
                    </span>
                    {isNew && (
                      <span className="shrink-0 rounded bg-emerald-500 px-1.5 py-0.5 text-[9px] font-black tracking-wider text-emerald-950">
                        NEW
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono font-bold text-sm text-white truncate">{order.orderNumber}</span>
                      <span className="text-neutral-400 font-mono">·</span>
                      <span className="font-bold text-white text-xs whitespace-nowrap">
                        {order.tableNumber ? `Table ${order.tableNumber}` : 'Takeaway'}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => { void announceOrder(order, voiceSettingsRef.current); }}
                        title="Announce this order again"
                        aria-label={`Announce order ${order.orderNumber} again`}
                        className="p-1 rounded-md border border-kds-border text-neutral-400 hover:text-emerald-300 hover:border-emerald-700 cursor-pointer"
                      >
                        <Speaker className="w-3.5 h-3.5" />
                      </button>
                      <div className="flex items-center gap-1.5 font-mono text-xs font-bold">
                        <Clock className={`w-3.5 h-3.5 ${isLate ? 'text-rose-400' : isWarning ? 'text-amber-400' : 'text-neutral-400'}`} />
                        <span className={isLate ? 'text-rose-400' : isWarning ? 'text-amber-400' : 'text-neutral-300'}>
                          {formatElapsed(elapsed)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <p className="text-[11px] text-neutral-400">
                    Make{' '}
                    <span className="text-white font-semibold">
                      {order.items.reduce((sum, i) => sum + (i.quantity || 0), 0)} item
                      {order.items.reduce((sum, i) => sum + (i.quantity || 0), 0) === 1 ? '' : 's'}
                    </span>{' '}
                    for{' '}
                    <span className="text-white font-semibold">
                      {order.tableNumber ? `Table ${order.tableNumber}` : 'the counter'}
                    </span>
                  </p>
                </div>

                {/* Ticket Items */}
                <div className="p-4 space-y-3 flex-1">
                  {order.items.map((item, idx) => (
                    <div key={idx} className="flex items-start justify-between gap-3 text-xs border-b border-kds-border/50 pb-2.5 last:border-0 last:pb-0">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-emerald-400 text-sm">
                            {item.quantity}x
                          </span>
                          <span className="font-semibold text-white text-sm leading-tight">
                            {item.itemName}
                          </span>
                        </div>
                        {item.notes && (
                          <p className="text-[11px] text-amber-300 font-medium pl-6">
                            Note: {item.notes}
                          </p>
                        )}
                      </div>

                      <span
                        className={`w-2 h-2 rounded-full shrink-0 mt-1.5 ${
                          item.dietaryType === 'VEG' ? 'bg-emerald-500' : 'bg-rose-500'
                        }`}
                      />
                    </div>
                  ))}
                </div>

                {/* Status Progression Controls */}
                <div className="p-3 bg-kds-deep border-t border-kds-border space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-neutral-400 font-mono">
                    <span>STATUS: {order.status}</span>
                    <span>{order.orderType}</span>
                  </div>

                  {order.status === 'PLACED' && (
                    <button
                      onClick={() => advance(order.id, 'PREPARING')}
                      className="w-full py-2.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <span>Start Cooking</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}

                  {order.status === 'PREPARING' && (
                    <button
                      onClick={() => advance(order.id, 'READY')}
                      className="w-full py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <span>Mark Ready for Server</span>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    </button>
                  )}

                  {order.status === 'READY' && (
                    <button
                      onClick={() => advance(order.id, 'SERVED')}
                      className="w-full py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <span>Mark Served to Table</span>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    </button>
                  )}

                  {order.status === 'SERVED' && (
                    <div className="text-center py-2 text-xs font-semibold text-emerald-400">
                      Served · Awaiting POS Settlement
                    </div>
                  )}

                  {/* Kitchen cancel: only for orders not yet served (server validates the transition). */}
                  {(order.status === 'PLACED' || order.status === 'PREPARING') && confirmCancelId !== order.id && (
                    <button
                      onClick={() => setConfirmCancelId(order.id)}
                      className="w-full py-2 rounded-lg border border-rose-700/60 text-rose-400 hover:bg-rose-950/40 font-bold text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Cancel order</span>
                    </button>
                  )}
                  {(order.status === 'PLACED' || order.status === 'PREPARING') && confirmCancelId === order.id && (
                    <div className="flex gap-2">
                      <button
                        onClick={() => cancelOrder(order.id)}
                        className="flex-1 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs transition-colors cursor-pointer"
                      >
                        Yes, cancel this order
                      </button>
                      <button
                        onClick={() => setConfirmCancelId(null)}
                        className="flex-1 py-2 rounded-lg border border-neutral-600 text-neutral-300 hover:bg-neutral-800 font-bold text-xs transition-colors cursor-pointer"
                      >
                        Keep order
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Live elapsed time derived from createdAt; falls back to the server's cached value. */
function elapsedMinutes(order: RestaurantOrder, nowMs: number): number {
  const created = Date.parse(order.createdAt || '');
  if (Number.isNaN(created)) return order.elapsedMinutes ?? 0;
  return Math.max(0, Math.floor((nowMs - created) / 60_000));
}

/** Carried-over tickets can be hours old — "1260m" is unreadable next to "7m". */
function formatElapsed(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function AlertTriangleDot() {
  return (
    <span
      aria-hidden
      className="inline-block h-2 w-2 shrink-0 rounded-full bg-amber-400 animate-pulse"
    />
  );
}
