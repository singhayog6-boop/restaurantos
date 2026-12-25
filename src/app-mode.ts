export const APP_MODES = ['client', 'superadmin'] as const;

export type AppMode = (typeof APP_MODES)[number];

export function isAppMode(value: string | undefined): value is AppMode {
  return APP_MODES.includes(value as AppMode);
}

export function resolveAppMode(value: string | undefined, source: string): AppMode {
  const candidate = value?.trim();
  if (!isAppMode(candidate)) {
    throw new Error(`Unsupported ${source}=${candidate || '(empty)'}; expected ${APP_MODES.join(' or ')}.`);
  }
  return candidate;
}
