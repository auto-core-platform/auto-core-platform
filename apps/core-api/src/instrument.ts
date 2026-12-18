import 'dotenv/config';
import * as Sentry from '@sentry/node';
import { redactEventPaths } from './common/logging/redact-request-path.js';
import { scrubRequestBody } from './common/logging/scrub-sentry-event.js';

const dsn = process.env.SENTRY_DSN;

if (dsn) {
  const tracesSampleRate = Number(process.env.SENTRY_TRACES_SAMPLE_RATE ?? 0.1);

  Sentry.init({
    dsn,
    environment:
      process.env.SENTRY_ENVIRONMENT || (process.env.NODE_ENV ?? 'development'),
    release: process.env.SENTRY_RELEASE,
    tracesSampleRate: Number.isFinite(tracesSampleRate)
      ? tracesSampleRate
      : 0.1,
    integrations: [Sentry.prismaIntegration()],
    beforeSend(event) {
      // AUT-411: tenant API keys travel in the Authorization header. Never send that header to error tracking.
      const headers = event.request?.headers;
      if (headers) {
        for (const name of Object.keys(headers)) {
          if (name.toLowerCase() === 'authorization') {
            delete headers[name];
          }
        }
      }
      // The approval link token sits in the path (ADR-0025 §7). Redact it everywhere in the event.
      // The autosign API key travels in the request body of the connection routes.
      return redactEventPaths(scrubRequestBody(event));
    },
    beforeSendTransaction(event) {
      return redactEventPaths(event);
    },
  });
}
