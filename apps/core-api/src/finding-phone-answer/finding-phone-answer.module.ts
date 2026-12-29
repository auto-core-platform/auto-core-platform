import { Module } from '@nestjs/common';
import { AgentProposalModule } from '../agent-proposal/agent-proposal.module.js';
import { CommonModule } from '../common/common.module.js';
import { DryRunModule } from '../dry-run/dry-run.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { WorkshopModule } from '../workshop/workshop.module.js';
import { FindingPhoneAnswerController } from './finding-phone-answer.controller.js';
import { FindingPhoneAnswerService } from './finding-phone-answer.service.js';

@Module({
  imports: [
    PrismaModule,
    CommonModule,
    DryRunModule,
    WorkshopModule,
    AgentProposalModule,
  ],
  controllers: [FindingPhoneAnswerController],
  providers: [FindingPhoneAnswerService],
})
export class FindingPhoneAnswerModule {}
