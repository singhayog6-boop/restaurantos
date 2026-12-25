/**
 * RestaurantOS — platform API proxy.
 *
 * The Super Admin console owns the platform's single data store. The Restaurant Client
 * app runs in "proxy mode": it serves its own frontend and forwards every /api request
 * to the platform process. Without this, the two desktop apps each keep an independent
 * JSON database and JWT secret, so signups, payments and tenant changes made in one app
 * are invisible in the other.
 *
 * The request body is streamed (not buffered) so uploads and large payloads stay cheap.
 */
import http from 'http';
import { URL } from 'url';
import type { Request, Response } from 'express';

const PLATFORM_UNREACHABLE_MESSAGE =
  'The RestaurantOS platform service is not running. Start "RestaurantOS SuperAdmin.exe" first, then reload this page.';

export function createPlatformProxy(platformApiUrl: string) {
  const target = new URL(platformApiUrl);

  return function platformProxy(req: Request, res: Response): void {
    // Preserve every incoming header (Authorization, X-Tenant-Id, content-type, ...) and
    // only rewrite the host so the upstream virtual host matches.
    const headers: http.OutgoingHttpHeaders = { ...req.headers, host: target.host };
    delete headers['content-length']; // recomputed by http for the streamed body
    delete headers['accept-encoding']; // avoid compressed bodies we would have to pipe verbatim

    const upstream = http.request(
      {
        hostname: target.hostname,
        port: target.port || 80,
        path: req.originalUrl,
        method: req.method,
        headers,
        timeout: 30_000,
      },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
        upstreamRes.pipe(res);
      },
    );

    upstream.on('timeout', () => upstream.destroy(new Error('Platform request timed out')));
    upstream.on('error', () => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      res.status(503).json({
        success: false,
        error: { code: 'PLATFORM_UNREACHABLE', message: PLATFORM_UNREACHABLE_MESSAGE },
      });
    });

    req.pipe(upstream);
  };
}
