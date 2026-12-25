/**
 * RestaurantOS â€” Request Logger
 *
 * Lightweight structured request logging with ZERO per-request blocking IO:
 *  - every request is appended to an in-memory write buffer (with a ring so
 *    memory can never grow unbounded),
 *  - a 5s ticker batches the buffer into `data/logs/requests-YYYY-MM-DD.jsonl`,
 *  - 5xx responses are additionally flagged so incidents are greppable,
 *  - a bounded in-memory ring (last 2000 entries) survives power loss between
 *    flushes only as far as the file does â€” the file is the source of truth.
 */

import fs from 'fs';
import path from 'path';

interface LogLine {
  t: string;          // ISO timestamp
  ip: string;
  m: string;          // method
  p: string;          // url path
  s: number;          // status
  ms: number;         // duration
  err?: boolean;      // status >= 500
}

const RING_CAPACITY = 2000;
const FLUSH_INTERVAL_MS = 5000;

const ring: LogLine[] = [];
const pending: string[] = [];

let logsDir: string | null = null;
let flushTimer: ReturnType<typeof setInterval> | null = null;
let flushing = false;

function ensureDirs(): string {
  if (!logsDir) {
    logsDir = path.join(
      process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.resolve(process.cwd(), 'data'),
      'logs',
    );
    fs.mkdirSync(logsDir, { recursive: true });
  }
  return logsDir;
}

function pushLine(line: LogLine) {
  ring.push(line);
  if (ring.length > RING_CAPACITY) ring.shift();
  pending.push(JSON.stringify(line));
}

function flush(): void {
  if (flushing || pending.length === 0) return;
  flushing = true;
  const batch = pending.splice(0, pending.length);
  try {
    const dir = ensureDirs();
    const stamp = new Date().toISOString().slice(0, 10);
    // Group-by-day file: one file per calendar day, humbly grep-friendly.
    fs.appendFileSync(path.join(dir, `requests-${stamp}.jsonl`), batch.join('\n') + '\n', 'utf8');
  } catch (err) {
    // Logging must never take the server down. Re-queue a capped amount.
    if (pending.length < 10_000) pending.unshift(...batch.slice(-1000));
  } finally {
    flushing = false;
  }
}

/** Express middleware: records method/path/status/duration for every request. */
export function requestLogger(req: any, res: any, next: () => void): void {
  const startedAt = process.hrtime.bigint();
  const { method } = req;
  const url = (req.originalUrl || req.url || '').slice(0, 300);
  res.on('finish', () => {
    try {
      // /api/health is polled by tunnels and uptime probes; don't drown the log.
      if (url === '/api/health' && res.statusCode < 400) return;
      const ms = Number(process.hrtime.bigint() - startedAt) / 1e6;
      pushLine({
        t: new Date().toISOString(),
        ip: (req.ip || '').slice(0, 64),
        m: method,
        p: url,
        s: res.statusCode,
        ms: Math.round(ms),
        ...(res.statusCode >= 500 ? { err: true } : {}),
      });
    } catch { /* logging never breaks a response */ }
  });
  next();
}

/** Starts the background flusher (called once from server.ts). */
export function startRequestLogFlusher(): void {
  ensureDirs();
  if (!flushTimer) {
    flushTimer = setInterval(flush, FLUSH_INTERVAL_MS);
    flushTimer.unref?.();
  }
  // Best-effort final flush on shutdown signals.
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    try {
      process.on(signal, () => flush());
    } catch { /* handler is harmless if another exists */ }
  }
}
