import { Module } from '@nestjs/common';
import { AuditController } from './audit.controller.js';
import { AuditService } from './audit.service.js';
import { AuditAnchorService } from './audit-anchor.service.js';
import {
  AUDIT_ANCHOR_STORE,
  createAuditAnchorStore,
} from './audit-anchor.store.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { CommonModule } from '../common/common.module.js';

@Module({
  imports: [PrismaModule, CommonModule],
  controllers: [AuditController],
  providers: [
    AuditService,
    AuditAnchorService,
    { provide: AUDIT_ANCHOR_STORE, useFactory: () => createAuditAnchorStore() },
  ],
  exports: [AuditService],
})
export class AuditModule {}
