import { PermissionGuard } from '../permissions/permission.guard.js';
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
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { MechanicAccessible } from '../common/decorators/mechanic-accessible.decorator.js';
import {
  AccountingProfileResponseDto,
  UpdateAccountingProfileDto,
} from '../finance/accounting-profile/dto/accounting-profile.dto.js';
import {
  ActiveSiteResponseDto,
  CreateLegalEntityDto,
  LegalEntityResponseDto,
  UpdateLegalEntityDto,
  CreateSiteDto,
  CreateSiteMembershipDto,
  MeSiteDto,
  MeSiteSetupDto,
  SetActiveSiteDto,
  UpdateSiteDto,
} from './dto/site.dto.js';
import {
  CreateLegalEntityBankAccountDto,
  LegalEntityBankAccountDto,
} from './dto/legal-entity-bank-account.dto.js';
import { LegalEntityBankAccountService } from './legal-entity-bank-account.service.js';
import { SiteService } from './site.service.js';

@ApiTags('legal-entities')
@UseGuards(PermissionGuard)
@Controller('legal-entities')
export class LegalEntityController {
  constructor(
    private readonly siteService: SiteService,
    private readonly bankAccounts: LegalEntityBankAccountService,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      'List legal entities (OWNER/ADMIN/ACCOUNTING, includes inactive by default)',
  })
  @ApiQuery({ name: 'includeInactive', required: false, type: Boolean })
  @ApiOkResponse({ type: [LegalEntityResponseDto] })
  listLegalEntities(@Query('includeInactive') includeInactive?: string) {
    // Ruling 53: GET /api/legal-entities includes inactive entities unless the
    // caller explicitly hides them with includeInactive=false.
    return this.siteService.listLegalEntities(includeInactive !== 'false');
  }

  @Get(':id/accounting-profile')
  @ApiOperation({
    summary:
      'Get accounting profile for a legal entity (OWNER/ADMIN/ACCOUNTING)',
  })
  @ApiOkResponse({ type: AccountingProfileResponseDto })
  getAccountingProfile(@Param('id') id: string) {
    return this.siteService.getAccountingProfile(id);
  }

  @Patch(':id/accounting-profile')
  @ApiOperation({
    summary: 'Update accounting profile for a legal entity (OWNER/ADMIN)',
  })
  @ApiOkResponse({ type: AccountingProfileResponseDto })
  updateAccountingProfile(
    @Param('id') id: string,
    @Body() dto: UpdateAccountingProfileDto,
  ) {
    return this.siteService.updateAccountingProfile(id, dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a legal entity (OWNER/ADMIN/ACCOUNTING)' })
  @ApiOkResponse({ type: LegalEntityResponseDto })
  getLegalEntity(@Param('id') id: string) {
    return this.siteService.getLegalEntity(id);
  }

  @Get(':id/bank-accounts')
  @ApiOperation({
    summary:
      'List the additional receiving accounts of a legal entity (OWNER/ADMIN/ACCOUNTING)',
  })
  @ApiOkResponse({ type: [LegalEntityBankAccountDto] })
  listBankAccounts(@Param('id') id: string) {
    return this.bankAccounts.list(id);
  }

  @Post(':id/bank-accounts')
  @ApiOperation({
    summary: 'Add an additional receiving account (OWNER/ADMIN)',
  })
  @ApiCreatedResponse({ type: LegalEntityBankAccountDto })
  addBankAccount(
    @Param('id') id: string,
    @Body() dto: CreateLegalEntityBankAccountDto,
  ) {
    return this.bankAccounts.add(id, dto);
  }

  @Delete(':id/bank-accounts/:accountId')
  @ApiOperation({
    summary: 'Remove an additional receiving account (OWNER/ADMIN)',
  })
  @HttpCode(204)
  removeBankAccount(
    @Param('id') id: string,
    @Param('accountId') accountId: string,
  ) {
    return this.bankAccounts.remove(id, accountId);
  }

  @Post()
  @ApiOperation({ summary: 'Create a legal entity (OWNER/ADMIN)' })
  @ApiOkResponse({ type: LegalEntityResponseDto })
  createLegalEntity(@Body() dto: CreateLegalEntityDto) {
    return this.siteService.createLegalEntity(dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a legal entity (OWNER/ADMIN)' })
  @ApiOkResponse({ type: LegalEntityResponseDto })
  updateLegalEntity(
    @Param('id') id: string,
    @Body() dto: UpdateLegalEntityDto,
  ) {
    return this.siteService.updateLegalEntity(id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Hard-delete an unused legal entity (OWNER/ADMIN)' })
  deleteLegalEntity(@Param('id') id: string) {
    return this.siteService.deleteLegalEntity(id);
  }
}

@ApiTags('sites')
@UseGuards(PermissionGuard)
@Controller('sites')
export class SiteController {
  constructor(private readonly siteService: SiteService) {}

  @Get()
  @ApiOperation({ summary: 'Active site directory or full list (OWNER/ADMIN)' })
  @ApiQuery({ name: 'includeInactive', required: false, type: Boolean })
  listSites(@Query('includeInactive') includeInactive?: string) {
    return this.siteService.listSites(includeInactive === 'true');
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a single site' })
  getSite(@Param('id') id: string) {
    return this.siteService.getSite(id);
  }

  @Post()
  @ApiOperation({ summary: 'Create a site (OWNER/ADMIN)' })
  createSite(@Body() dto: CreateSiteDto) {
    return this.siteService.createSite(dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a site (OWNER/ADMIN)' })
  updateSite(@Param('id') id: string, @Body() dto: UpdateSiteDto) {
    return this.siteService.updateSite(id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Hard-delete a pristine site (OWNER/ADMIN)' })
  deleteSite(@Param('id') id: string) {
    return this.siteService.deleteSite(id);
  }

  @Get(':id/memberships')
  @ApiOperation({ summary: 'List site memberships' })
  listSiteMemberships(@Param('id') id: string) {
    return this.siteService.listSiteMemberships(id);
  }

  @Post(':id/memberships')
  @ApiOperation({ summary: 'Add a site membership (OWNER/ADMIN)' })
  addSiteMembership(
    @Param('id') id: string,
    @Body() dto: CreateSiteMembershipDto,
  ) {
    return this.siteService.addSiteMembership(id, dto);
  }

  @Delete(':id/memberships/:userId')
  @ApiOperation({ summary: 'Remove a site membership (OWNER/ADMIN)' })
  removeSiteMembership(
    @Param('id') id: string,
    @Param('userId') userId: string,
  ) {
    return this.siteService.removeSiteMembership(id, userId);
  }
}

/**
 * Session-site recovery APIs (rulings 7–9, 47). These always work — even when
 * the caller's active site is missing/invalid — so the user can recover from
 * `ACTIVE_SITE_REQUIRED` without leaving the tenant.
 */
@ApiTags('me')
@Controller('me')
export class MeSiteController {
  constructor(private readonly siteService: SiteService) {}

  @Get('sites')
  @MechanicAccessible()
  @ApiOperation({
    summary: 'List activatable sites for the current session (ruling 47)',
  })
  @ApiOkResponse({ type: [MeSiteDto] })
  listMySites() {
    return this.siteService.listMySites();
  }

  @Get('site-setup')
  @MechanicAccessible()
  @ApiOperation({
    summary: 'Setup state and contact for a member without a site (AUT-3224)',
  })
  @ApiOkResponse({ type: MeSiteSetupDto })
  getSiteSetup() {
    return this.siteService.getSiteSetup();
  }

  @Patch('active-site')
  @MechanicAccessible()
  @ApiOperation({
    summary: 'Set the session active site (ruling 9)',
    description:
      'Validates tenant, site activity, active TenantMember and active SiteMembership before switching. Emits site:context_updated on user_{firebaseUid}.',
  })
  @ApiOkResponse({ type: ActiveSiteResponseDto })
  setActiveSite(@Body() dto: SetActiveSiteDto) {
    return this.siteService.setActiveSite(dto);
  }
}
