import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import { isAppMode, resolveAppMode } from './src/app-mode.ts';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, rootDir, '');
  const isBuildMode = isAppMode(mode);
  const processMode = process.env.APP_MODE?.trim();
  const envMode = env.APP_MODE?.trim();
  const legacyViteMode = env.VITE_APP_MODE?.trim();

  if (command === 'build' && !isBuildMode) {
    throw new Error(`Unsupported Vite build mode=${mode}; use --mode client or --mode superadmin.`);
  }
  if (mode !== 'development' && !isBuildMode) {
    throw new Error(`Unsupported Vite application mode=${mode}; use development, client, or superadmin.`);
  }

  // A recognized Vite mode is the explicit frontend selection. In particular,
  // dedicated production builds must not inherit the server's APP_MODE from a
  // generic .env file. APP_MODE remains a runtime server setting and is only used
  // for the default `vite` development mode.
  const hasExplicitAppMode = isBuildMode || isAppMode(mode);
  const appMode = hasExplicitAppMode
    ? resolveAppMode(mode, command === 'build' ? 'Vite build mode' : 'Vite mode')
    : resolveAppMode(processMode || envMode || legacyViteMode || 'client', 'APP_MODE');

  // In default development mode, fail clearly if the runtime and compatibility
  // aliases disagree. With an explicit Vite app mode, that selected mode wins.
  if (!hasExplicitAppMode) {
    for (const [name, configured] of [['APP_MODE', processMode || envMode], ['VITE_APP_MODE', legacyViteMode]] as const) {
      if (configured && configured !== appMode) {
        throw new Error(`${name}=${configured} conflicts with the selected application mode=${appMode}. Remove the conflicting override.`);
      }
    }
  }

  return {
    plugins: [react(), tailwindcss()],
    // One-time URL salt for hashed assets. During the missing-chunk incident the
    // server answered asset URLs with index.html and nginx marked it immutable for
    // 30d, so browsers still hold HTML under the old asset URLs. New filenames force
    // a fresh fetch. Bump the tag only when that poisoning must be busted again.
    build: {
      rollupOptions: {
        output: {
          entryFileNames: `assets/[name]-[hash]${process.env.ASSET_URL_TAG || '-r2'}.js`,
          chunkFileNames: `assets/[name]-[hash]${process.env.ASSET_URL_TAG || '-r2'}.js`,
          assetFileNames: `assets/[name]-[hash]${process.env.ASSET_URL_TAG || '-r2'}[extname]`,
        },
      },
    },
    // The SuperAdmin build can be mounted under the same origin as the owner client
    // (server serves it at /platform), so its asset URLs are base-prefixed.
    base: command === 'build' && appMode === 'superadmin' ? '/platform/' : '/',
    define: {
      // Application selection is derived from Vite's validated mode. VITE_APP_MODE
      // remains a compatibility alias for existing App.tsx references, not an input.
      'import.meta.env.VITE_APP_MODE': JSON.stringify(appMode),
    },
    resolve: {
      alias: {
        '@': path.resolve(rootDir, 'src'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
      // This dev server is also exposed through a public tunnel so the app can be demoed
      // from a phone. Vite's DNS-rebinding guard rejects unknown Host headers (403
      // "Blocked request. This host is not allowed") and tunnel hostnames change on every
      // restart, so allow whatever host the request arrives with. API routes are unaffected.
      allowedHosts: true,
    },
  };
});
