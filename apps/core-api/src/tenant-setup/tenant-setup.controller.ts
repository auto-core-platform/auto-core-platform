import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { loadTenantSetupStatus } from './tenant-setup-status.js';
import { TenantSetupStatusDto } from './tenant-setup.dto.js';

@ApiTags('tenant-setup')
@UseGuards(PermissionGuard)
@Controller('tenant-setup')
export class TenantSetupController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  @Get('status')
  @ApiOperation({
    summary: 'Setup progress of the active tenant (OWNER/ADMIN)',
  })
  @ApiOkResponse({ type: TenantSetupStatusDto })
  async getStatus() {
    return loadTenantSetupStatus(
      this.prisma,
      await this.tenantContext.getTenantId(),
    );
  }
}
