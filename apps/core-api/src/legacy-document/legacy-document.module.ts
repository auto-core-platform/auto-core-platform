import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { CommonModule } from '../common/common.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { LegacyDocumentController } from './legacy-document.controller.js';
import { LegacyDocumentService } from './legacy-document.service.js';

@Module({
  imports: [PrismaModule, AuditModule, CommonModule],
  controllers: [LegacyDocumentController],
  providers: [LegacyDocumentService],
})
export class LegacyDocumentModule {}
