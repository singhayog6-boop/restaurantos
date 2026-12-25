/**
 * Server-side AI voice for kitchen announcements.
 *
 * The kitchen display asks for the live order ("new order, table 7, 2 Paneer Tikka")
 * and this module turns it into speech. Two details matter:
 *
 *  1. Script mixing. A Hindi announcement contains Hindi words AND English dish names.
 *     Speaking "नया ऑर्डर, टेबल 7, 2 Paneer Tikka" with one Hindi voice mangles the
 *     English part (it is read with Hindi phonetics). So the text is split by script:
 *     the Devanagari part goes to the Hindi voice and the Latin part to a clear
 *     English voice, and the two MP3s are concatenated. That is exactly how an
 *     Indian kitchen actually talks — Hindi sentence, English dish names.
 *
 *  2. Voice quality for food. Dish names are English loanwords, so the English
 *     segment uses a general English neural voice (Aria/Jenny) which pronounces
 *     them correctly, instead of an Indian-English accent that can clip them.
 */
import { spawn } from 'child_process';

const PYTHON_BIN = '/opt/restaurantos/.voice-venv/bin/python';

export const HINDI_VOICE = 'hi-IN-MadhurNeural';
export const ENGLISH_VOICE = 'en-US-AriaNeural';
export const ENGLISH_VOICE_ALT = 'en-US-JennyNeural';

const ALLOWED_VOICES = new Set([
  HINDI_VOICE,
  'hi-IN-SwaraNeural',
  'en-US-AriaNeural',
  ENGLISH_VOICE_ALT,
  'en-IN-PrabhatNeural',
  'en-IN-NeerjaNeural',
]);

type Script = 'devanagari' | 'latin' | 'other';

function scriptOf(ch: string): Script {
  if (ch >= '\u0900' && ch <= '\u097F') return 'devanagari';
  if (/[A-Za-z]/.test(ch)) return 'latin';
  return 'other';
}

/** Split a sentence into runs of Devanagari / Latin / neutral text. */
export function splitByScript(text: string): Array<{ text: string; script: Script }> {
  const out: Array<{ text: string; script: Script }> = [];
  let current = '';
  let currentScript: Script = 'other';
  for (const ch of text) {
    const s = scriptOf(ch);
    const effective: Script = s === 'other' ? currentScript : s;
    if (current && effective !== currentScript) {
      out.push({ text: current, script: currentScript });
      current = '';
    }
    currentScript = effective;
    current += ch;
  }
  if (current) out.push({ text: current, script: currentScript });
  return out.filter((p) => p.text.trim().length > 0);
}

/** Synthesise one segment to an MP3 buffer. */
export function synthesizeMp3(text: string, voice: string): Promise<Buffer | null> {
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(PYTHON_BIN, ['-m', 'edge_tts', '--text', text, '--voice', voice, '--write-media', '-'], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch {
      resolve(null);
      return;
    }
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* already gone */ }
      resolve(null);
    }, 15_000);
    child.stdout?.on('data', (c: Buffer) => chunks.push(c));
    child.stderr?.on('data', () => { /* keep stderr quiet */ });
    child.on('error', () => { clearTimeout(timer); resolve(null); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 || !chunks.length) { resolve(null); return; }
      resolve(Buffer.concat(chunks));
    });
  });
}

/**
 * Build the announcement MP3 for a sentence.
 * Hindi requests are spoken in two parts (Hindi voice + English voice for dish names).
 */
export async function buildAnnouncementMp3(text: string, voice: string): Promise<Buffer | null> {
  const wantHindi = voice.startsWith('hi-');
  if (!wantHindi) {
    return synthesizeMp3(text, ALLOWED_VOICES.has(voice) ? voice : ENGLISH_VOICE);
  }

  const parts = splitByScript(text);
  const deva = parts.filter((p) => p.script === 'devanagari').map((p) => p.text).join(' ').trim();
  const latin = parts.filter((p) => p.script === 'latin').map((p) => p.text).join(' ').trim();

  const buffers: Buffer[] = [];
  if (deva) {
    const b = await synthesizeMp3(deva, HINDI_VOICE);
    if (b) buffers.push(b);
  }
  if (latin) {
    const b = await synthesizeMp3(latin, ENGLISH_VOICE);
    if (b) buffers.push(b);
  }
  if (!buffers.length) return null;
  return Buffer.concat(buffers);
}
