import fs from 'fs';
import path from 'path';
import { CONFIG } from '../../config';

export interface ManualPaymentSettings {
  upiId: string;
  qrImageUrl: string;
  updatedAt?: string;
}

const settingsFile = path.resolve(CONFIG.dataDir, 'manual-payment-settings.json');

function readSavedSettings(): Partial<ManualPaymentSettings> {
  try {
    return JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as Partial<ManualPaymentSettings>;
  } catch {
    return {};
  }
}

export function getManualPaymentSettings(): ManualPaymentSettings {
  const saved = readSavedSettings();
  return {
    upiId: typeof saved.upiId === 'string' ? saved.upiId : CONFIG.manualPaymentUpiId,
    qrImageUrl: typeof saved.qrImageUrl === 'string' ? saved.qrImageUrl : CONFIG.manualPaymentQrUrl,
    updatedAt: saved.updatedAt,
  };
}

export function saveManualPaymentSettings(settings: ManualPaymentSettings): ManualPaymentSettings {
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  const saved = { ...settings, updatedAt: new Date().toISOString() };
  const tempFile = `${settingsFile}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(saved, null, 2), { mode: 0o600 });
  fs.renameSync(tempFile, settingsFile);
  return saved;
}
