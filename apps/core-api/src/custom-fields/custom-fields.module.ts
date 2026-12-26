import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { CommonModule } from '../common/common.module.js';
import { SignatureModule } from '../signature/signature.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { CustomFieldsEnabledGuard } from './custom-fields-enabled.guard.js';
import { CustomFieldsGdprService } from './custom-fields-gdpr.service.js';
import { CustomFieldsController } from './custom-fields.controller.js';
import { CustomFieldsService } from './custom-fields.service.js';

@Module({
  imports: [PrismaModule, AuditModule, SignatureModule, CommonModule],
  controllers: [CustomFieldsController],
  providers: [
    CustomFieldsService,
    CustomFieldsGdprService,
    CustomFieldsEnabledGuard,
  ],
  exports: [CustomFieldsService, CustomFieldsGdprService],
})
export class CustomFieldsModule {}
