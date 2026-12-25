import fs from 'fs';
import path from 'path';
import { CONFIG } from '../../config';

const DATA = CONFIG.dataDir;

function readJson<T>(name: string, fallback: T): T {
  try { return JSON.parse(fs.readFileSync(path.resolve(DATA, name), 'utf8')) as T; } catch { return fallback; }
}
function writeJson(name: string, value: unknown): void {
  fs.mkdirSync(DATA, { recursive: true });
  const f = path.resolve(DATA, name);
  const tmp = `${f}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, f);
}

export interface FeatureFlag { key: string; label: string; description: string; enabled: boolean; tenantId: string | null; updatedAt: string; }
export interface SupportTicket { id: string; tenantId: string; tenantName: string; subject: string; message: string; status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED'; priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'; createdBy: string; createdAt: string; updatedAt: string; replies: { author: string; message: string; createdAt: string }[]; }
export interface ChangelogEntry { id: string; version: string; title: string; body: string; publishedAt: string; author: string; }

const FLAGS_FILE = 'feature-flags.json';
const TICKETS_FILE = 'support-tickets.json';
const CHANGELOG_FILE = 'changelog.json';

export function getFeatureFlags(): FeatureFlag[] { return readJson<FeatureFlag[]>(FLAGS_FILE, []); }
export function saveFeatureFlags(flags: FeatureFlag[]): void { writeJson(FLAGS_FILE, flags); }
export function getSupportTickets(): SupportTicket[] { return readJson<SupportTicket[]>(TICKETS_FILE, []); }
export function saveSupportTickets(tickets: SupportTicket[]): void { writeJson(TICKETS_FILE, tickets); }
export function getChangelog(): ChangelogEntry[] { return readJson<ChangelogEntry[]>(CHANGELOG_FILE, []); }
export function saveChangelog(entries: ChangelogEntry[]): void { writeJson(CHANGELOG_FILE, entries); }
