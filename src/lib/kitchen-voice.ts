/**
 * Kitchen voice announcements.
 *
 * The cook should hear exactly one thing when a ticket lands:
 *
 *      "New order, table 7."   (or the Hindi equivalent)
 *
 * Nothing else — no dish names, no order number. Short announcements are the ones
 * that actually work on a noisy kitchen floor, and they never fail on a dish name
 * the voice engine cannot pronounce.
 *
 * Playback order (fastest + most reliable first):
 *  1. Pre-rendered clip  /voice/hi-table-7.mp3  — instant, offline, no network.
 *  2. Server AI voice    /api/tenant/announce.mp3 — synthesised on the fly for
 *     tables we have no clip for (table numbers above 24, unusual table names).
 *  3. Browser speech synthesis — last resort on devices with no system voice.
 */

export type KitchenVoiceLanguage = 'hi' | 'en';

export interface KitchenVoiceSettings {
  enabled: boolean;
  language: KitchenVoiceLanguage;
  /** 0..1 */
  volume: number;
}

const STORAGE_KEY = 'restaurantos_kitchen_voice';

/** Highest table number we pre-rendered a clip for. */
export const MAX_CLIP_TABLE = 24;

export const DEFAULT_KITCHEN_VOICE: KitchenVoiceSettings = {
  enabled: true,
  language: 'hi',
  volume: 1,
};

export function loadKitchenVoiceSettings(): KitchenVoiceSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_KITCHEN_VOICE };
    const parsed = JSON.parse(raw);
    return {
      enabled: parsed.enabled !== false,
      language: parsed.language === 'en' ? 'en' : 'hi',
      volume: typeof parsed.volume === 'number' ? Math.min(1, Math.max(0, parsed.volume)) : 1,
    };
  } catch {
    return { ...DEFAULT_KITCHEN_VOICE };
  }
}

export function saveKitchenVoiceSettings(settings: KitchenVoiceSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* storage blocked — settings stay for this session only */
  }
}

/** The sentence the kitchen hears: table only. */
export function buildOrderAnnouncement(
  order: { tableNumber?: string; orderType?: string },
  language: KitchenVoiceLanguage,
): string {
  const where = order.tableNumber
    ? (language === 'hi' ? `टेबल ${order.tableNumber}` : `table ${order.tableNumber}`)
    : (language === 'hi'
      ? (order.orderType === 'DELIVERY' ? 'डिलीवरी' : order.orderType === 'TAKEAWAY' ? 'टेकअवे' : 'काउंटर')
      : (order.orderType === 'DELIVERY' ? 'delivery' : order.orderType === 'TAKEAWAY' ? 'takeaway' : 'counter'));
  return language === 'hi' ? `नया ऑर्डर, ${where}` : `New order, ${where}`;
}

/** Which pre-rendered clip announces this ticket? null when we have none. */
export function clipForOrder(
  order: { tableNumber?: string; orderType?: string },
  language: KitchenVoiceLanguage,
): string | null {
  const digits = order.tableNumber?.match(/(\d+)/)?.[1];
  if (digits) {
    const n = Number(digits);
    if (n >= 1 && n <= MAX_CLIP_TABLE) return `/voice/${language}-table-${n}.mp3`;
    return null;
  }
  const type = order.orderType === 'DELIVERY' ? 'delivery' : order.orderType === 'TAKEAWAY' ? 'takeaway' : 'counter';
  return `/voice/${language}-${type}.mp3`;
}

/** Clip for the kitchen calling the counter: "table 5 is ready". */
export function clipForReady(
  tableNumber: string | undefined,
  _orderType: string | undefined,
  language: KitchenVoiceLanguage,
): string | null {
  const digits = tableNumber?.match(/(\d+)/)?.[1];
  if (digits) {
    const n = Number(digits);
    if (n >= 1 && n <= MAX_CLIP_TABLE) return `/voice/${language}-ready-${n}.mp3`;
  }
  // Counter / takeaway / delivery have no pre-rendered ready clip - the server AI
  // voice handles those (or the browser voice).
  return null;
}

/** Play a clip by URL (used for ready calls too). */
export async function playVoiceClip(src: string, settings: KitchenVoiceSettings): Promise<boolean> {
  return playClip(src, settings.volume);
}

/** Does this browser have any usable speech-synthesis voice? */
export function browserVoices(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !window.speechSynthesis) return [];
  return window.speechSynthesis.getVoices();
}

/** Speak through the browser's own voices. Resolves true when it actually spoke. */
export function speakWithBrowser(text: string, settings: KitchenVoiceSettings): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !window.speechSynthesis) { resolve(false); return; }
    try {
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = settings.language === 'hi' ? 'hi-IN' : 'en-IN';
      utter.volume = settings.volume;
      utter.rate = 1.02;
      const voices = browserVoices();
      const match = voices.find((v) => v.lang?.toLowerCase().startsWith(settings.language === 'hi' ? 'hi' : 'en'));
      if (match) utter.voice = match;
      let settled = false;
      utter.onend = () => { if (!settled) { settled = true; resolve(true); } };
      utter.onerror = () => { if (!settled) { settled = true; resolve(false); } };
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utter);
      window.setTimeout(() => { if (!settled) { settled = true; resolve(false); } }, 1500);
    } catch {
      resolve(false);
    }
  });
}

let currentAudio: HTMLAudioElement | null = null;

/**
 * Announce a ticket. Table number only.
 * Returns which path worked ("clip" | "server" | "browser" | "none").
 */
export async function announceOrder(
  order: { orderNumber?: string; tableNumber?: string; orderType?: string },
  settings: KitchenVoiceSettings,
): Promise<'clip' | 'server' | 'browser' | 'none'> {
  if (!settings.enabled) return 'none';

  // 1. Pre-rendered clip — instant, offline, no server round-trip.
  const clip = clipForOrder(order, settings.language);
  if (clip && (await playClip(clip, settings.volume))) return 'clip';

  // 2. Server AI voice for tables we have no clip for.
  const text = buildOrderAnnouncement(order, settings.language);
  if (await playServerVoice(text, settings)) return 'server';

  // 3. Browser voice.
  return (await speakWithBrowser(text, settings)) ? 'browser' : 'none';
}

/** Ask the server to synthesise the sentence and play it. */
async function playServerVoice(text: string, settings: KitchenVoiceSettings): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    const voice = settings.language === 'hi' ? 'hi-IN-MadhurNeural' : 'en-US-AriaNeural';
    const res = await fetch(
      `/api/tenant/announce.mp3?text=${encodeURIComponent(text)}&voice=${encodeURIComponent(voice)}`,
      { headers: authHeaders() },
    );
    if (!res.ok) return false;
    const blob = await res.blob();
    if (blob.size < 800) return false;
    return playClipObject(blob, settings.volume);
  } catch {
    return false;
  }
}

/** Play a clip URL; resolves true only when the browser actually played it. */
async function playClip(src: string, volume: number): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    const res = await fetch(src);
    if (!res.ok) return false;
    const blob = await res.blob();
    return playClipObject(blob, volume);
  } catch {
    return false;
  }
}

/** Play an audio blob. */
async function playClipObject(blob: Blob, volume: number): Promise<boolean> {
  try {
    currentAudio?.pause();
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    audio.volume = volume;
    currentAudio = audio;
    const played = await new Promise<boolean>((resolve) => {
      let done = false;
      const finish = (ok: boolean) => { if (!done) { done = true; resolve(ok); } };
      audio.onended = () => finish(true);
      audio.onerror = () => finish(false);
      audio.play().then(() => {
        // No audio device / blocked autoplay: do not hang the kitchen on it.
        window.setTimeout(() => finish(true), 6000);
      }).catch(() => finish(false));
      window.setTimeout(() => finish(false), 12_000);
    });
    if (!played) { try { audio.pause(); } catch { /* ignore */ } }
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return played;
  } catch {
    return false;
  }
}

function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  try {
    const token = localStorage.getItem('ros_access_token');
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const tenantId = localStorage.getItem('ros_tenant_id');
    if (tenantId) headers['X-Tenant-Id'] = tenantId;
  } catch {
    /* ignore */
  }
  return headers;
}
