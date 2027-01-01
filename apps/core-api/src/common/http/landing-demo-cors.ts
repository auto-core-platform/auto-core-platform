import type {
  CorsOptions,
  CorsOptionsDelegate,
  INestApplication,
} from '@nestjs/common';
import type { Request } from 'express';
import { isLandingDemoAccessRequest } from '../../landing-demo-access/landing-demo-access.constants.js';

export function resolveLandingPageOrigins(
  landingPageOrigins = process.env.LANDING_PAGE_ORIGINS,
): string[] {
  return [
    ...new Set(
      landingPageOrigins
        ?.split(',')
        .map((origin) => origin.trim())
        .filter(Boolean) ?? [],
    ),
  ];
}

export function configureHttpCors(
  app: INestApplication,
  options: {
    dashboardOrigins: string[];
    landingPageOrigins?: string[];
  },
): void {
  const landingOrigins = options.landingPageOrigins ?? [];
  const landingCors: CorsOptions | null =
    landingOrigins.length > 0
      ? {
          origin: landingOrigins,
          credentials: false,
          methods: ['POST', 'OPTIONS'],
        }
      : null;

  const dashboardCors: CorsOptions = {
    origin: options.dashboardOrigins,
    credentials: true,
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE',
    // AUT-4434: the web app waits this long after a 429, also when it calls the API cross-origin.
    // AUT-4579: the order file's name and its signal file travel in headers.
    exposedHeaders: [
      'Retry-After',
      'Content-Disposition',
      'X-Order-Signal-File',
    ],
  };

  const corsFor: CorsOptionsDelegate<Request> = (req, callback) =>
    callback(
      null,
      landingCors && isLandingDemoAccessRequest(req)
        ? landingCors
        : dashboardCors,
    );
  app.enableCors(corsFor);
}
