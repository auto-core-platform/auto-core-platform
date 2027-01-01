import type { Server as HttpServer } from 'node:http';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { assertNoEmulatorHostsInProduction } from './auth/assert-no-emulator-hosts.js';
import { configureCoreHttpApp } from './common/http/configure-core-http-app.js';
import { enableGracefulShutdown } from './common/http/graceful-shutdown.js';
import { LogLevelService } from './common/logging/index.js';
import { RedactingLogger } from './common/logging/redacting-logger.js';
import {
  attachRuntimeMetrics,
  logRuntimeStart,
} from './common/observability/runtime-metrics.js';
import { validateEnv } from './config/env.js';
import { PdfWorkerModule } from './pdf-worker/pdf-worker.module.js';
import {
  inspectRuntimeDatabaseUrls,
  logRuntimeDatabaseUrlStatus,
  requireRuntimePooler,
} from './prisma/runtime-database-url-health.js';

async function bootstrap() {
  assertNoEmulatorHostsInProduction();
  const logger = new Logger('PdfWorkerBootstrap');
  const modulesLoadedMs = performance.now();
  const env = validateEnv();
  const runtimeDatabaseUrlStatus = inspectRuntimeDatabaseUrls();
  logRuntimeDatabaseUrlStatus(runtimeDatabaseUrlStatus);
  requireRuntimePooler(runtimeDatabaseUrlStatus);

  const app = await NestFactory.create(PdfWorkerModule, {
    logger: new RedactingLogger({
      logLevels: LogLevelService.getInitialNestLogLevels(),
    }),
  });
  const appCreatedMs = performance.now();

  configureCoreHttpApp(app, {
    frontendUrl: env.FRONTEND_URL,
    trustedProxyHops: env.TRUSTED_PROXY_HOPS,
    trustedProxyCidrs: env.TRUSTED_PROXY_CIDRS,
    nodeEnv: env.NODE_ENV,
  });

  const port = env.PORT || 3000;
  attachRuntimeMetrics(app.getHttpServer() as HttpServer);
  enableGracefulShutdown(app);
  await app.listen(port, '0.0.0.0');
  logger.log(`PDF worker is running on: http://0.0.0.0:${port}`);
  logRuntimeStart({ modulesLoadedMs, appCreatedMs });

  // Lazy Sentry init after listen() so the readiness probe succeeds immediately.
  void import('./instrument.js').catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn(`Lazy Sentry initialization failed: ${message}`);
  });
}

void bootstrap();
