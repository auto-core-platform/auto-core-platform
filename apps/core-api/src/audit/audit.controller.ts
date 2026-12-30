import {
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { assertTenantAdmin } from '../site/site.authorization.js';
import { AuditService } from './audit.service.js';
import {
  AuditEntityTypeListResponseDto,
  AuditIntegrityResponseDto,
  AuditLogListResponseDto,
  QueryAuditLogsDto,
} from './dto/index.js';

@ApiTags('Audit Logs')
@UseGuards(PermissionGuard)
@Controller('audit-logs')
export class AuditController {
  constructor(
    private readonly auditService: AuditService,
    private readonly tenantContext: TenantContextService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'List tenant audit logs',
    description:
      'Returns a paginated list of immutable business mutation and deletion audit records for the authenticated tenant.',
  })
  @ApiOkResponse({
    type: AuditLogListResponseDto,
    description: 'Paginated list of audit log entries',
  })
  findAll(@Query() query: QueryAuditLogsDto): Promise<AuditLogListResponseDto> {
    assertTenantAdmin(this.tenantContext);
    return this.auditService.findAll(query);
  }

  @Get('entity-types')
  @ApiOperation({
    summary: 'List audited entity types',
    description:
      'Returns the entity types that have audit entries for the authenticated tenant, for the audit log type filter.',
  })
  @ApiOkResponse({
    type: AuditEntityTypeListResponseDto,
    description: 'Entity types with audit entries',
  })
  findEntityTypes(): Promise<AuditEntityTypeListResponseDto> {
    assertTenantAdmin(this.tenantContext);
    return this.auditService.findEntityTypes();
  }

  @Get('integrity')
  @ApiOperation({
    summary: 'Read the last audit log integrity result',
    description:
      'Returns the stored result of the last integrity check (UNCHECKED when none ran yet) and the retention period. Does not walk the chain.',
  })
  @ApiOkResponse({
    type: AuditIntegrityResponseDto,
    description: 'Stored integrity check result',
  })
  getIntegrity(): Promise<AuditIntegrityResponseDto> {
    assertTenantAdmin(this.tenantContext);
    return this.auditService.getIntegrity();
  }

  @Post('integrity/check')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Run the audit log integrity check',
    description:
      'Chains pending entries and verifies the tenant hash chain incrementally (full re-walk once a day), then returns the result.',
  })
  @ApiOkResponse({
    type: AuditIntegrityResponseDto,
    description: 'Integrity check result',
  })
  runIntegrityCheck(): Promise<AuditIntegrityResponseDto> {
    assertTenantAdmin(this.tenantContext);
    return this.auditService.runIntegrityCheck();
  }
}
