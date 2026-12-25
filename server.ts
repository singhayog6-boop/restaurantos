/**
 * RestaurantOS — Primary Full-Stack Server Entry Point
 *
 * Two shapes, chosen by environment:
 *
 *   1. Platform mode (SuperAdmin app, or `npm run dev`) — owns the JSON data store and
 *      mounts the full API surface plus the matching frontend build.
 *
 *   2. Proxy mode (Restaurant Client app) — when PLATFORM_API_URL is set this process
 *      serves only the client frontend and forwards every /api request to the platform
 *      process. This is what keeps the two desktop apps on ONE set of data: signups,
 *      payments, approvals and tenant changes all land in the platform's store.
 *
 * Everything DB-related is imported lazily so proxy mode never opens (or creates) a
 * second database.
 */

import express from 'express';
import path from 'path';
import fs from 'fs';
import { CONFIG } from './src/server/config';
import { errorHandler } from './src/server/errors';
import { createPlatformProxy } from './src/server/platform-proxy';
import { moduleDir } from './src/server/paths';
import { sweepStalePlacedOrders } from './src/server/lib/order-sweep';

const __dirname = moduleDir(import.meta.url);
const platformApiUrl = (process.env.PLATFORM_API_URL || '').trim();

async function startServer() {
  const app = express();
  const isProduction = process.env.NODE_ENV === 'production';

  app.disable('x-powered-by');

  // Reverse-proxy awareness. In production the app sits behind nginx (and sometimes a
  // tunnel/CDN in front of that), which terminate TLS and forward the real client address
  // in X-Forwarded-For. Rate limiting keys on req.ip, so without this every visitor would
  // look like the proxy itself and share one quota — a guaranteed 429 storm under load.
  // TRUST_PROXY_HOPS counts the proxies in front of the app (default 1 for plain nginx).
  const trustHops = Number.parseInt(process.env.TRUST_PROXY_HOPS || '', 10);
  app.set('trust proxy', Number.isFinite(trustHops) ? trustHops : (isProduction ? 1 : false));

  // Gzip compression for every response (static assets AND JSON APIs).
  // The 700KB+ app bundle drops to ~190KB over the wire — critical on mobile data.
  const { default: compression } = await import('compression');
  app.use(compression({ threshold: 1024 }));

  // Middleware & Security Headers
  // NOTE: body parsers are registered only in platform mode. In proxy mode the raw
  // request stream is piped straight through to the platform process, and a parser
  // would already have consumed it (leaving the upstream with an empty body).
  if (!platformApiUrl) {
    app.use(express.json({ limit: '10mb' }));
    app.use(express.urlencoded({ extended: true, limit: '10mb' }));
  }
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    if (isProduction) {
      // Browsers ignore HSTS over plain HTTP anyway; the tunnel/edge terminates TLS.
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    // CSP is enforced in BOTH modes — a dev server with no policy is how unsafe
    // patterns sneak into production. Development relaxes exactly two things:
    // Vite's inline/eval runtime and its HMR websocket.
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        // Tenant content can legitimately live on any external host (remote logos/images).
        "img-src 'self' data: blob: http: https:",
        "font-src 'self' data:",
        // React sets inline styles via the DOM style API (not CSP-affected); 'unsafe-inline'
        // keeps third-party-injected <style> tags from breaking.
        "style-src 'self' 'unsafe-inline'",
        isProduction
          ? "script-src 'self'"
          // Vite dev injects inline bootstrap scripts and uses eval for the HMR client.
          : "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
        isProduction
          ? "connect-src 'self'"
          // The dev HMR client talks to the Vite websocket on the same origin.
          : "connect-src 'self' ws: wss:",
        "frame-ancestors 'self'",
        "base-uri 'self'",
        "form-action 'self'",
        "object-src 'none'",
      ].join('; '),
    );
    // API responses must never be cached by browsers or shared caches.
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });

  if (platformApiUrl) {
    // ---- Proxy mode: thin client in front of the platform process ------------------
    const proxy = createPlatformProxy(platformApiUrl);

    // Health stays local so this app can report its own liveness plus platform reachability.
    app.get('/api/health', async (_req, res) => {
      let platformReachable = false;
      try {
        const check = await fetch(`${platformApiUrl}/api/health`, { signal: AbortSignal.timeout(2000) });
        platformReachable = check.ok;
      } catch {
        platformReachable = false;
      }
      res.json({
        status: 'HEALTHY',
        service: 'RestaurantOS Restaurant Suite',
        mode: 'proxy',
        platform: { url: platformApiUrl, reachable: platformReachable },
        timestamp: new Date().toISOString(),
      });
    });

    app.get('/manual', (_req, res) => {
      if (platformApiUrl) {
        return res.redirect(`${platformApiUrl}/manual`);
      }
      const manualPath = path.resolve(__dirname, 'docs', 'manual.html');
      if (fs.existsSync(manualPath)) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        return res.sendFile(manualPath);
      }
      return res.status(404).send('Owner manual not found.');
    });

    app.use('/api', proxy);
    console.log(`[RestaurantOS] Proxy mode: forwarding /api to ${platformApiUrl}`);
  } else {
    // ---- Platform mode: this process owns the database and the API -----------------
    // Imported lazily so a proxy-mode process never constructs the store.
    const { db } = await import('./src/server/database/db');
    const { recoverProvisioningJobs } = await import('./src/server/modules/provisioning/provisioning.service');
    const { authenticate } = await import('./src/server/middleware/auth');
    const { rateLimiter } = await import('./src/server/middleware/rate-limiter');
    const { authRouter } = await import('./src/server/modules/auth/auth.routes');
    const { plansRouter } = await import('./src/server/modules/plans/plans.routes');
    const { checkoutRouter } = await import('./src/server/modules/checkout/checkout.routes');
    const { paymentsRouter } = await import('./src/server/modules/payments/payments.routes');
    const { provisioningRouter } = await import('./src/server/modules/provisioning/provisioning.routes');
    const { tenantRouter } = await import('./src/server/modules/tenant/tenant.routes');
    const { publicRouter } = await import('./src/server/modules/public/public.routes');
    const { adminRouter } = await import('./src/server/modules/admin/admin.routes');
    const { requestLogger, startRequestLogFlusher } = await import('./src/server/middleware/request-logger');

    // Structured request logging (batched, non-blocking) + 5s flusher.
    app.use(requestLogger);
    startRequestLogFlusher();

    app.use(authenticate);
    // Health & Monitoring Endpoint
    // Public liveness response intentionally excludes tenant counts, memory stats, and queue details.
    app.get('/api/health', (_req, res) => {
      res.json({ status: 'HEALTHY', service: 'RestaurantOS Platform API', mode: 'platform', timestamp: new Date().toISOString() });
    });

    // Sensitive Endpoint Rate Limiters (60 requests / minute)
    const authLimiter = rateLimiter({ windowMs: 60 * 1000, maxRequests: 60 });
    // Guest QR endpoints are unauthenticated but reached by many distinct guest phones
    // sharing ONE restaurant Wi-Fi IP. A single shared quota used to 429 whole dining
    // rooms during a rush, so quota is split per traffic type with roomy per-minute caps:
    //   reads (menu/reviews/history)  3000/min/IP — heavy browsing bursts stay healthy
    //   writes (orders/messages/calls) 1200/min/IP — 20 orders/sec sustained, scripted abuse still blunted
    const publicReadLimiter = rateLimiter({ windowMs: 60 * 1000, maxRequests: 3000 });
    const publicWriteLimiter = rateLimiter({ windowMs: 60 * 1000, maxRequests: 1200 });
    const publicByMethod = (req: any, res: any, next: any) => (req.method === 'GET' ? publicReadLimiter(req, res, next) : publicWriteLimiter(req, res, next));

    // Mount API Domain Routes
    app.use('/api/auth', authLimiter, authRouter);
    app.use('/api/plans', plansRouter);
    app.use('/api/checkout', authLimiter, checkoutRouter);
    app.use('/api/payments', authLimiter, paymentsRouter);
    app.use('/api/provisioning', provisioningRouter);
    app.use('/api/tenant', tenantRouter);
    app.use('/api/public', publicByMethod, publicRouter);
    app.use('/api/admin', adminRouter);

    // 404 JSON for unknown API paths (audit recommendation: avoid HTML fallback for /api/*).
    app.use('/api', (_req, res) => {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'API endpoint not found.' } });
    });

    // Owner manual — authenticated only. NOT served from the public /docs/ route.
    // Sits behind the global authenticate middleware (cookie or Bearer token), so
    // only logged-in owners/staff can read it. Unauthenticated visitors are
    // redirected to the login screen.
    app.get('/manual', (req: any, res) => {
      if (!req.user) {
        return res.redirect('/#/auth?redirect=/manual');
      }
      const manualPath = path.resolve(__dirname, 'docs', 'manual.html');
      if (!fs.existsSync(manualPath)) {
        return res.status(404).send('Owner manual not found on this server.');
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(manualPath);
    });
    console.log('[RestaurantOS] Owner manual mounted at /manual (authenticated)');

    // Global Error Handler for API routes
    app.use(errorHandler);

    // Recover any QUEUED / RETRYABLE / stuck PROCESSING jobs after restart.
    // NOTE: `app.listen()` creates a new http.Server, so the 'listening' event
    // fires on that server — not on `app`. Store the hook here and invoke it
    // from the listen callback below, otherwise recovery silently never runs.
    app.set('restaurantos.recover', recoverProvisioningJobs);

    // Expose the store for the graceful shutdown hook below.
    app.set('restaurantos.db', db);

    // Daily rotating backups: one snapshot immediately after boot (guarantees at least one
    // recovery point even on a same-day crash), then every 24 hours. Keeps the newest 7.
    try {
      const result = db.createRotatingDailyBackup();
      if (result) console.log(`[DB] Daily backup created: ${result.file}`);
    } catch (err) {
      console.warn('[DB] Initial daily backup skipped:', err);
    }
    const dailyBackupTimer = setInterval(() => {
      try {
        const result = db.createRotatingDailyBackup();
        if (result) console.log(`[DB] Daily backup created: ${result.file}`);
      } catch { /* logged inside */ }
    }, 24 * 60 * 60 * 1000);
    dailyBackupTimer.unref?.();
  }

  // Vite Integration in Development / Static Serving in Production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const appMode = process.env.APP_MODE === 'superadmin' ? 'dist-superadmin' : 'dist-client';
    // Packaged desktop builds pass WEB_ROOT (an extracted frontend bundle on disk).
    const preferredDist = process.env.WEB_ROOT ? path.resolve(process.env.WEB_ROOT) : path.resolve(__dirname, appMode);
    const fallbackDist = path.resolve(__dirname, 'dist');
    if (process.env.APP_MODE && !fs.existsSync(path.join(preferredDist, 'index.html'))) {
      throw new Error(`APP_MODE=${process.env.APP_MODE} is set but ${appMode}/index.html is missing. Build the matching frontend before startup.`);
    }
    const distPath = fs.existsSync(path.join(preferredDist, 'index.html')) ? preferredDist : fallbackDist;
    const cacheHeaders = (res: import('express').Response, filePath: string) => {
      // Vite fingerprints files under /assets/<name>-<hash>.<ext>, so they are safe to cache
      // forever; HTML and everything else gets a modest cache with revalidation so deploys
      // propagate on the next navigation.
      if (filePath.includes(`${path.sep}assets${path.sep}`)) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      } else if (filePath.endsWith('.html')) {
        // HTML must never be cached: it references hashed asset bundles, and a stale
        // index.html pointing at a cleaned-up bundle breaks the whole app.
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
      } else if (/\.(woff2?|ttf)$/i.test(filePath)) {
        res.setHeader('Cache-Control', 'public, max-age=2592000');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=300, must-revalidate');
      }
    };
    app.use(express.static(distPath, { setHeaders: cacheHeaders }));

    // The SuperAdmin console rides along on the SAME server/origin at /platform so one
    // process (and one database owner) serves both apps — a standalone operator panel
    // is no longer required. Works for the client build (dist-client at root) and for
    // standalone superadmin servers (APP_MODE=superadmin).
    const superDist = path.resolve(__dirname, 'dist-superadmin');
    if (fs.existsSync(path.join(superDist, 'index.html'))) {
      app.use('/platform', express.static(superDist, { setHeaders: cacheHeaders }));
      // Missing superadmin asset: 404 instead of the SPA fallback (HTML for a .js
      // request is a MIME error that white-screens the console).
      app.get('/platform/assets/*', (_req, res) => {
        res.status(404).set('Cache-Control', 'no-store').end();
      });
      app.get(['/platform', '/platform/*'], (_req, res) => {
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(path.resolve(superDist, 'index.html'));
      });
    }

    // A missing hashed asset must 404, never fall through to index.html: returning
    // HTML for a .js request triggers "Expected a JavaScript-or-Wasm module script"
    // MIME errors and a white-screen on every lazy-loaded route.
    app.get('/assets/*', (_req, res) => {
      res.status(404).set('Cache-Control', 'no-store').end();
    });

    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  // Auto-cancel sweep: PLACED orders nobody confirmed for 2h are cancelled here
  // (kitchen board + bill settlement clear themselves). PREPARING-or-further orders
  // are never touched. Runs every minute; the first pass happens on boot.
  const runOrderAutoCancel = () => {
    try {
      const n = sweepStalePlacedOrders();
      if (n > 0) console.log(`[ORDERS] Auto-cancelled ${n} stale PLACED order(s) (2h rule)`);
    } catch (err) {
      console.warn('[ORDERS] Auto-cancel sweep failed:', err);
    }
  };
  runOrderAutoCancel();
  const orderAutoCancelTimer = setInterval(runOrderAutoCancel, 60_000);
  orderAutoCancelTimer.unref?.();

  const server = app.listen(CONFIG.port, CONFIG.host, () => {
    console.log(`[RestaurantOS] Server running at http://${CONFIG.host}:${CONFIG.port}`);
    // Restart recovery: requeue interrupted provisioning jobs once the API accepts traffic.
    const recover = app.get('restaurantos.recover') as undefined | (() => void);
    if (recover) {
      try { recover(); } catch (err) { console.error('[PROVISIONING] Startup recovery failed:', err); }
    }
  });

  // Surface listen errors (e.g. EADDRINUSE) as a clean fatal startup failure
  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`[RestaurantOS] Port ${CONFIG.port} is already in use. Close the other RestaurantOS window, or start with a different PORT.`);
    } else {
      console.error('[RestaurantOS] Fatal listen error:', err);
    }
    process.exit(1);
  });

  // Graceful shutdown: stop accepting connections, flush the debounced JSON store, exit.
  const db = app.get('restaurantos.db') as { flushIfDirty: () => void } | undefined;
  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[RestaurantOS] ${signal} received, shutting down...`);
    const force = setTimeout(() => {
      db?.flushIfDirty();
      process.exit(1);
    }, 10_000);
    force.unref();
    server.close(() => {
      db?.flushIfDirty();
      process.exit(0);
    });
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('[RestaurantOS] Fatal startup error:', err);
  process.exit(1);
});
