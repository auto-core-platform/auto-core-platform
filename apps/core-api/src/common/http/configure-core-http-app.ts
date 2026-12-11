import type { INestApplication, NestInterceptor } from '@nestjs/common';
import {
  createGlobalValidationPipes,
  GlobalExceptionFilter,
} from '../index.js';
import { HttpLoggingInterceptor } from '../logging/index.js';
import { configureLoanerProtocolBodyParser } from './loaner-protocol-body-parser.js';
import { configureHttpSecurity } from './http-security.js';

export function configureCoreHttpApp(
  app: INestApplication,
  options: {
    frontendUrl?: string;
    trustedProxyHops?: string;
    trustedProxyCidrs?: string;
    nodeEnv: 'development' | 'production' | 'test';
    extraInterceptors?: NestInterceptor[];
  },
): void {
  app.setGlobalPrefix('api');
  configureLoanerProtocolBodyParser(app);
  app.useGlobalPipes(...createGlobalValidationPipes());
  app.useGlobalFilters(new GlobalExceptionFilter());
  app.useGlobalInterceptors(
    new HttpLoggingInterceptor(),
    ...(options.extraInterceptors ?? []),
  );
  configureHttpSecurity(app, {
    frontendUrl: options.frontendUrl,
    nodeEnv: options.nodeEnv,
    trustedProxyHops: options.trustedProxyHops,
    trustedProxyCidrs: options.trustedProxyCidrs,
  });
}
