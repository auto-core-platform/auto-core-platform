import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { CommonModule } from '../common/index.js';
import { CustomerConsentModule } from '../customer-consent/customer-consent.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { FollowUpCallReasonService } from './follow-up-call-reason.service.js';
import { FollowUpConsentService } from './follow-up-consent.service.js';
import { FollowUpController } from './follow-up.controller.js';
import { FollowUpService } from './follow-up.service.js';

@Module({
  imports: [PrismaModule, AuditModule, CommonModule, CustomerConsentModule],
  controllers: [FollowUpController],
  providers: [
    FollowUpService,
    FollowUpConsentService,
    FollowUpCallReasonService,
  ],
  exports: [FollowUpService],
})
export class FollowUpModule {}
