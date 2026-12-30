import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import {
  CreateTenantApiKeyDto,
  RenewTenantApiKeyDto,
  ListTenantApiKeyRequestsQueryDto,
  TenantApiKeyCreatedResponseDto,
  TenantApiKeyListResponseDto,
  TenantApiKeyRequestPageResponseDto,
  TenantApiKeyResponseDto,
} from './dto/tenant-api-key.dto.js';
import { TenantApiKeyService } from './tenant-api-key.service.js';

/**
 * Key management for OWNER and ADMIN sessions. These routes are not mapped to a public scope, so an API
 * key can never call them (deny by default, ADR-0026).
 */
@ApiTags('tenant-api-keys')
@UseGuards(PermissionGuard)
@Controller('tenant-api-keys')
export class TenantApiKeyController {
  constructor(private readonly tenantApiKeys: TenantApiKeyService) {}

  @Get()
  @ApiOkResponse({ type: TenantApiKeyListResponseDto })
  list(): Promise<TenantApiKeyListResponseDto> {
    return this.tenantApiKeys.list();
  }

  @Post()
  @ApiCreatedResponse({ type: TenantApiKeyCreatedResponseDto })
  create(
    @Body() dto: CreateTenantApiKeyDto,
  ): Promise<TenantApiKeyCreatedResponseDto> {
    return this.tenantApiKeys.create(dto);
  }

  @Post(':id/renew')
  @ApiCreatedResponse({ type: TenantApiKeyCreatedResponseDto })
  renew(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: RenewTenantApiKeyDto,
  ): Promise<TenantApiKeyCreatedResponseDto> {
    return this.tenantApiKeys.renew(id, dto);
  }

  @Get(':id/requests')
  @ApiOkResponse({ type: TenantApiKeyRequestPageResponseDto })
  listRequests(
    @Param('id', ResourceIdPipe) id: string,
    @Query() query: ListTenantApiKeyRequestsQueryDto,
  ): Promise<TenantApiKeyRequestPageResponseDto> {
    return this.tenantApiKeys.listRequests(id, query);
  }

  @Post(':id/revoke')
  @ApiOkResponse({ type: TenantApiKeyResponseDto })
  revoke(
    @Param('id', ResourceIdPipe) id: string,
  ): Promise<TenantApiKeyResponseDto> {
    return this.tenantApiKeys.revoke(id);
  }
}
