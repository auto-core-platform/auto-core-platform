import { Module } from '@nestjs/common';
import { AuditModule } from '../../audit/audit.module.js';
import { CommonModule } from '../../common/common.module.js';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { ScannerIntegrationController } from './admin/scanner-integration.controller.js';
import { ScannerIntegrationService } from './admin/scanner-integration.service.js';
import { ScannerAuthGuard } from './scanner-auth.guard.js';
import { ScannerAuthService } from './scanner-auth.service.js';
import { ScannerLookupService } from './scanner-lookup.service.js';
import { ScannerRequestLogInterceptor } from './scanner-request-log.interceptor.js';
import { ScannerRequestLogService } from './scanner-request-log.service.js';
import { ScannerRequestResolver } from './scanner-request-resolver.service.js';

/**
 * autoscan scanner integration foundation (ADR-0044 section 2): auth guard, request log and the resolver for
 * installation, user link, module flag and permission. The SOAP endpoint (AS-1b) builds on it.
 */
@Module({
  imports: [PrismaModule, CommonModule, AuditModule],
  controllers: [ScannerIntegrationController],
  providers: [
    ScannerIntegrationService,
    ScannerLookupService,
    ScannerAuthService,
    ScannerAuthGuard,
    ScannerRequestLogService,
    ScannerRequestLogInterceptor,
    ScannerRequestResolver,
  ],
  // The guard and the interceptor are instantiated in the module of the controller that uses them, so their
  // dependencies are exported with them.
  exports: [
    ScannerAuthGuard,
    ScannerAuthService,
    ScannerRequestLogService,
    ScannerRequestLogInterceptor,
    ScannerRequestResolver,
  ],
})
export class ScannerModule {}
