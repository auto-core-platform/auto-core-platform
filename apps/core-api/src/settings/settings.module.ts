import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { CustomerCreateIdempotencyService } from '../customer/customer-create-idempotency.service.js';
import { AutosignModule } from '../integrations/autosign/autosign.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { SignatureModule } from '../signature/signature.module.js';
import { AutosignConnectionController } from './autosign/autosign-connection.controller.js';
import { AutosignConnectionService } from './autosign/autosign-connection.service.js';
import { AutosignFailedRequestService } from './autosign/autosign-failed-request.service.js';
import { CatalogProviderSettingsController } from './catalog-provider-settings.controller.js';
import { CatalogProviderSettingsService } from './catalog-provider-settings.service.js';

@Module({
  imports: [PrismaModule, AuditModule, AutosignModule, SignatureModule],
  controllers: [
    CatalogProviderSettingsController,
    AutosignConnectionController,
  ],
  providers: [
    CatalogProviderSettingsService,
    AutosignConnectionService,
    AutosignFailedRequestService,
    CustomerCreateIdempotencyService,
  ],
})
export class SettingsModule {}
