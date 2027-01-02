import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { TenantMemberModule } from '../tenant-member/tenant-member.module.js';
import { TenantMemberRoleController } from './tenant-member-role.controller.js';
import { TenantMemberRoleService } from './tenant-member-role.service.js';
import { TenantRoleController } from './tenant-role.controller.js';
import { TenantRoleService } from './tenant-role.service.js';

@Module({
  imports: [PrismaModule, TenantMemberModule],
  controllers: [TenantRoleController, TenantMemberRoleController],
  providers: [TenantRoleService, TenantMemberRoleService],
})
export class TenantRoleModule {}
