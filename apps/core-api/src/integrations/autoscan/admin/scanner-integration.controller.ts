import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { PermissionGuard } from '../../../permissions/permission.guard.js';
import { ResourceIdPipe } from '../../../common/pipes/resource-id.pipe.js';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import {
  CreateScannerInstallationDto,
  CreateScannerIntegrationDto,
  CreateScannerStorageMappingDto,
  CreateScannerUserLinkDto,
  ListScannerRequestsQueryDto,
  ScannerIntegrationListResponseDto,
  ScannerIntegrationResponseDto,
  ScannerIntegrationWithSecretsResponseDto,
  ScannerOptionsResponseDto,
  ScannerRequestLogPageResponseDto,
  SetScannerEntryBlockedDto,
  UpdateScannerIntegrationDto,
} from './scanner-integration.dto.js';
import { ScannerDuplicateWritePageResponseDto } from './scanner-duplicate-writes.dto.js';
import { ScannerDuplicateWritesService } from './scanner-duplicate-writes.service.js';
import { ScannerIntegrationService } from './scanner-integration.service.js';

/**
 * Settings → Integrations → Scanner (autoscan) for OWNER and ADMIN sessions (ADR-0044 section 11). Not mapped
 * to a public scope, so an API key can never call these routes.
 */
@ApiTags('scanner-integrations')
@UseGuards(PermissionGuard)
@Controller('scanner-integrations')
export class ScannerIntegrationController {
  constructor(
    private readonly integrations: ScannerIntegrationService,
    private readonly duplicateWrites: ScannerDuplicateWritesService,
  ) {}

  @Get()
  @ApiOkResponse({ type: ScannerIntegrationListResponseDto })
  list(): Promise<ScannerIntegrationListResponseDto> {
    return this.integrations.list();
  }

  @Get('options')
  @ApiOkResponse({ type: ScannerOptionsResponseDto })
  options(): Promise<ScannerOptionsResponseDto> {
    return this.integrations.options();
  }

  @Post()
  @ApiCreatedResponse({ type: ScannerIntegrationWithSecretsResponseDto })
  create(
    @Body() dto: CreateScannerIntegrationDto,
  ): Promise<ScannerIntegrationWithSecretsResponseDto> {
    return this.integrations.create(dto);
  }

  @Patch(':id')
  @ApiOkResponse({ type: ScannerIntegrationResponseDto })
  update(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: UpdateScannerIntegrationDto,
  ): Promise<ScannerIntegrationResponseDto> {
    return this.integrations.update(id, dto);
  }

  @Post(':id/rotate')
  @ApiCreatedResponse({ type: ScannerIntegrationWithSecretsResponseDto })
  rotate(
    @Param('id', ResourceIdPipe) id: string,
  ): Promise<ScannerIntegrationWithSecretsResponseDto> {
    return this.integrations.rotate(id);
  }

  @Post(':id/revoke')
  @HttpCode(200)
  @ApiOkResponse({ type: ScannerIntegrationResponseDto })
  revoke(
    @Param('id', ResourceIdPipe) id: string,
  ): Promise<ScannerIntegrationResponseDto> {
    return this.integrations.revoke(id);
  }

  @Post(':id/installations')
  @ApiCreatedResponse({ type: ScannerIntegrationResponseDto })
  addInstallation(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: CreateScannerInstallationDto,
  ): Promise<ScannerIntegrationResponseDto> {
    return this.integrations.addInstallation(id, dto);
  }

  @Delete(':id/installations/:installationRowId')
  @ApiOkResponse({ type: ScannerIntegrationResponseDto })
  removeInstallation(
    @Param('id', ResourceIdPipe) id: string,
    @Param('installationRowId', ResourceIdPipe) installationRowId: string,
  ): Promise<ScannerIntegrationResponseDto> {
    return this.integrations.removeInstallation(id, installationRowId);
  }

  @Patch(':id/installations/:installationRowId')
  @ApiOkResponse({ type: ScannerIntegrationResponseDto })
  setInstallationBlocked(
    @Param('id', ResourceIdPipe) id: string,
    @Param('installationRowId', ResourceIdPipe) installationRowId: string,
    @Body() dto: SetScannerEntryBlockedDto,
  ): Promise<ScannerIntegrationResponseDto> {
    return this.integrations.setInstallationBlocked(
      id,
      installationRowId,
      dto.blocked,
    );
  }

  @Post(':id/installations/:installationRowId/mappings')
  @ApiCreatedResponse({ type: ScannerIntegrationResponseDto })
  addMapping(
    @Param('id', ResourceIdPipe) id: string,
    @Param('installationRowId', ResourceIdPipe) installationRowId: string,
    @Body() dto: CreateScannerStorageMappingDto,
  ): Promise<ScannerIntegrationResponseDto> {
    return this.integrations.addMapping(id, installationRowId, dto);
  }

  @Delete(':id/mappings/:mappingId')
  @ApiOkResponse({ type: ScannerIntegrationResponseDto })
  removeMapping(
    @Param('id', ResourceIdPipe) id: string,
    @Param('mappingId', ResourceIdPipe) mappingId: string,
  ): Promise<ScannerIntegrationResponseDto> {
    return this.integrations.removeMapping(id, mappingId);
  }

  @Post(':id/user-links')
  @ApiCreatedResponse({ type: ScannerIntegrationResponseDto })
  addUserLink(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: CreateScannerUserLinkDto,
  ): Promise<ScannerIntegrationResponseDto> {
    return this.integrations.addUserLink(id, dto);
  }

  @Delete(':id/user-links/:linkId')
  @ApiOkResponse({ type: ScannerIntegrationResponseDto })
  removeUserLink(
    @Param('id', ResourceIdPipe) id: string,
    @Param('linkId', ResourceIdPipe) linkId: string,
  ): Promise<ScannerIntegrationResponseDto> {
    return this.integrations.removeUserLink(id, linkId);
  }

  @Patch(':id/user-links/:linkId')
  @ApiOkResponse({ type: ScannerIntegrationResponseDto })
  setUserLinkBlocked(
    @Param('id', ResourceIdPipe) id: string,
    @Param('linkId', ResourceIdPipe) linkId: string,
    @Body() dto: SetScannerEntryBlockedDto,
  ): Promise<ScannerIntegrationResponseDto> {
    return this.integrations.setUserLinkBlocked(id, linkId, dto.blocked);
  }

  /** "Mögliche Doppelbuchungen": flagged scanner writes of the tenant. Read only. */
  @Get('duplicate-writes')
  @ApiOkResponse({ type: ScannerDuplicateWritePageResponseDto })
  listDuplicateWrites(
    @Query() query: ListScannerRequestsQueryDto,
  ): Promise<ScannerDuplicateWritePageResponseDto> {
    return this.duplicateWrites.list(query.page, query.pageSize);
  }

  @Get(':id/requests')
  @ApiOkResponse({ type: ScannerRequestLogPageResponseDto })
  listRequests(
    @Param('id', ResourceIdPipe) id: string,
    @Query() query: ListScannerRequestsQueryDto,
  ): Promise<ScannerRequestLogPageResponseDto> {
    return this.integrations.listRequests(id, query);
  }
}
