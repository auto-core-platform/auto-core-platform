import { Module } from '@nestjs/common';
import { NotificationSenderModule } from '../notifications/notification-sender.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { TenantMemberController } from './tenant-member.controller.js';
import { TenantInvitationService } from './tenant-member.invitation.js';
import { TenantMemberService } from './tenant-member.service.js';

@Module({
  imports: [PrismaModule, NotificationSenderModule],
  controllers: [TenantMemberController],
  providers: [TenantMemberService, TenantInvitationService],
  exports: [TenantMemberService],
})
export class TenantMemberModule {}
