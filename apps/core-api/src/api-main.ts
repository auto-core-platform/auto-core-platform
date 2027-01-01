import './instrument.js';
import type { Server as HttpServer } from 'node:http';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { assertNoEmulatorHostsInProduction } from './auth/assert-no-emulator-hosts.js';
import { ApiRootModule } from './api-root.module.js';
import {
  ObserveInstrument,
  isObserveTelemetryConfigured,
} from './common/index.js';
import { configureCoreHttpApp } from './common/http/configure-core-http-app.js';
import { enableGracefulShutdown } from './common/http/graceful-shutdown.js';
import { attachUpgradeSocketErrorHandler } from './common/http/http-security.js';
import {
  attachRuntimeMetrics,
  logRuntimeStart,
} from './common/observability/runtime-metrics.js';
import { LogLevelService } from './common/logging/index.js';
import { RedactingLogger } from './common/logging/redacting-logger.js';
import { validateEnv } from './config/env.js';
import { assertE2eFullstackInMemoryPdfAllowed } from './e2e-fullstack/assert-in-memory-pdf-allowed.js';
import {
  inspectRuntimeDatabaseUrls,
  logRuntimeDatabaseUrlStatus,
  requireRuntimePooler,
} from './prisma/runtime-database-url-health.js';
import { ScheduledJobTriggerInterceptor } from './scheduler/scheduled-job-trigger.interceptor.js';
import {
  ScheduledJobTriggerService,
  runStartupScheduledJobTrigger,
} from './scheduler/scheduled-job-trigger.service.js';

async function bootstrap() {
  assertNoEmulatorHostsInProduction();
  const modulesLoadedMs = performance.now();
  const env = validateEnv();
  const runtimeDatabaseUrlStatus = inspectRuntimeDatabaseUrls();
  logRuntimeDatabaseUrlStatus(runtimeDatabaseUrlStatus);
  requireRuntimePooler(runtimeDatabaseUrlStatus);

  const observeTelemetry = isObserveTelemetryConfigured();
  const app = await NestFactory.create(ApiRootModule, {
    logger: new RedactingLogger({
      logLevels: LogLevelService.getInitialNestLogLevels(),
    }),
    routeConflictPolicy: {
      duplicate: 'warn',
      shadow: 'warn',
    },
    ...(observeTelemetry ? { instrument: ObserveInstrument } : {}),
  });
  const appCreatedMs = performance.now();

  const inMemoryPdfEnabled = process.env.E2E_FULLSTACK_IN_MEMORY_PDF === 'true';
  assertE2eFullstackInMemoryPdfAllowed(env.NODE_ENV, inMemoryPdfEnabled);
  if (inMemoryPdfEnabled) {
    const { installInMemoryInvoicePdfStorage } =
      await import('./e2e-fullstack/in-memory-invoice-pdf-storage.js');
    installInMemoryInvoicePdfStorage(app, { mockRenderer: false });
    const { installInMemoryMechanicMediaStorage } =
      await import('./e2e-fullstack/in-memory-mechanic-media-storage.js');
    installInMemoryMechanicMediaStorage();
  }

  configureCoreHttpApp(app, {
    frontendUrl: env.FRONTEND_URL,
    trustedProxyHops: env.TRUSTED_PROXY_HOPS,
    trustedProxyCidrs: env.TRUSTED_PROXY_CIDRS,
    nodeEnv: env.NODE_ENV,
    extraInterceptors: [
      new ScheduledJobTriggerInterceptor(app.get(ScheduledJobTriggerService)),
    ],
  });

  const port = env.PORT || 3000;
  const httpServer = app.getHttpServer() as HttpServer;
  attachUpgradeSocketErrorHandler(httpServer, new Logger('UpgradeSocketGuard'));
  attachRuntimeMetrics(httpServer);
  enableGracefulShutdown(app);
  await app.listen(port, '0.0.0.0');
  console.log(
    `Application is running on: http://0.0.0.0:${port} (Node.js ${process.version})`,
  );
  logRuntimeStart({ modulesLoadedMs, appCreatedMs });
  runStartupScheduledJobTrigger(app);
}
void bootstrap();
