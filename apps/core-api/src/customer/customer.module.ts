import { Module } from '@nestjs/common';
import { CustomerService } from './customer.service.js';
import { CustomerActivityService } from './activity/customer-activity.service.js';
import { CustomerController } from './customer.controller.js';
import { CustomerNotesController } from './notes/customer-notes.controller.js';
import { CustomerNotesService } from './notes/customer-notes.service.js';
import { CustomerNoteRetentionService } from './notes/customer-note-retention.service.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { CustomFieldsModule } from '../custom-fields/custom-fields.module.js';
import { ScopeContextModule } from '../auth/scope-context/scope-context.module.js';
import { CustomerCreateIdempotencyService } from './customer-create-idempotency.service.js';
import { CustomerListService } from './customer-list.service.js';
import { CustomerMergeController } from './merge/customer-merge.controller.js';
import { CustomerMergeService } from './merge/customer-merge.service.js';

@Module({
  imports: [PrismaModule, AuditModule, CustomFieldsModule, ScopeContextModule],
  controllers: [
    CustomerController,
    CustomerMergeController,
    CustomerNotesController,
  ],
  providers: [
    CustomerService,
    CustomerCreateIdempotencyService,
    CustomerListService,
    CustomerMergeService,
    CustomerActivityService,
    CustomerNotesService,
    CustomerNoteRetentionService,
  ],
  exports: [
    CustomerService,
    CustomerActivityService,
    CustomerNotesService,
    CustomerNoteRetentionService,
  ],
})
export class CustomerModule {}
