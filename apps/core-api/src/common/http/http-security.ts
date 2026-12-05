import type { Server as HttpServer } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import helmet from 'helmet';
import type { AppEnv } from '../../config/env.js';
import { resolveCorsOrigins } from './cors-origins.js';
import {
  configureHttpCors,
  resolveLandingPageOrigins,
} from './landing-demo-cors.js';

export interface HttpSecurityOptions {
  frontendUrl?: string;
  nodeEnv: AppEnv['NODE_ENV'];
  trustedProxyHops?: string;
}

// Direct Cloud Run URL: exactly one trusted hop (the Google front end).
export const DEFAULT_TRUSTED_PROXY_HOPS = 1;
const MAX_TRUSTED_PROXY_HOPS = 10;

// Express treats a number as "trust this many hops from the socket", so a
// client-supplied X-Forwarded-For entry is never taken as req.ip. A boolean
// `true` would trust every hop and is deliberately not expressible here.
export function resolveTrustedProxyHops(raw: string | undefined): number {
  const value = raw?.trim();
  if (!value) {
    return DEFAULT_TRUSTED_PROXY_HOPS;
  }
  if (!/^\d+$/.test(value) || Number(value) > MAX_TRUSTED_PROXY_HOPS) {
    throw new Error(
      `TRUSTED_PROXY_HOPS must be an integer between 0 and ${MAX_TRUSTED_PROXY_HOPS}`,
    );
  }
  return Number(value);
}

export function configureHttpSecurity(
  app: INestApplication,
  options: HttpSecurityOptions,
): void {
  const expressApplication = app.getHttpAdapter().getInstance() as {
    set(name: string, value: unknown): void;
  };
  expressApplication.set(
    'trust proxy',
    resolveTrustedProxyHops(options.trustedProxyHops),
  );

  if (options.nodeEnv === 'production') {
    app.use(helmet());
  }

  configureHttpCors(app, {
    dashboardOrigins: resolveCorsOrigins(options.frontendUrl, options.nodeEnv),
    landingPageOrigins: resolveLandingPageOrigins(),
  });
}

export interface UpgradeSocketErrorLogger {
  warn(message: string): void;
}

const SOCKET_ERROR_CODE_PATTERN = /^[A-Z][A-Z0-9_]{0,24}$/;

function toSocketErrorCode(error: unknown): string {
  const code = (error as { code?: unknown } | undefined)?.code;
  return typeof code === 'string' && SOCKET_ERROR_CODE_PATTERN.test(code)
    ? code
    : 'ERR_UPGRADE_SOCKET';
}

// An upgrade socket that errors without a listener is an uncaught exception,
// so the guard keeps the HTTP server (and the Socket.IO gateway) alive.
export function attachUpgradeSocketErrorHandler(
  server: HttpServer,
  logger: UpgradeSocketErrorLogger,
): void {
  server.on('upgrade', (_request, socket) => {
    socket.on('error', (error) => {
      logger.warn(
        `Aborted upgrade on socket error ${toSocketErrorCode(error)}`,
      );
      socket.destroy();
    });
  });
}
