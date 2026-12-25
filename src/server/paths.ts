/**
 * Portable module-directory resolution.
 *
 * The dev server runs as ESM (via tsx), where `import.meta.url` is correct, but the
 * packaged desktop build (scripts/build-exe.mjs) bundles everything into CommonJS,
 * where `import.meta` is empty and `fileURLToPath(undefined)` would throw. Falling
 * back to the CommonJS `__dirname` keeps both runtimes working.
 */
import path from 'path';
import { fileURLToPath } from 'url';

export function moduleDir(metaUrl: string | undefined): string {
  if (typeof metaUrl === 'string' && metaUrl.startsWith('file:')) {
    try {
      return path.dirname(fileURLToPath(metaUrl));
    } catch {
      /* fall through to the CommonJS fallback below */
    }
  }
  return typeof __dirname === 'string' && __dirname ? __dirname : process.cwd();
}
