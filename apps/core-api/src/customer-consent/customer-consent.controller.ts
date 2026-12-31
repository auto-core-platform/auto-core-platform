import {
  Body,
  Controller,
  Get,
  Param,
  ParseEnumPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiQuery } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { CustomerConsentService } from './customer-consent.service.js';
import { assertConsentLedgerAccess } from './customer-consent.controller-context.js';
import { CustomerConsentTemplateGrantService } from './customer-consent-template-grant.service.js';
import {
  ConsentTextsResponseDto,
  RecordConsentGrantsDto,
  RecordConsentGrantsResponseDto,
} from './dto/customer-consent-grant.dto.js';
import { CustomerConsentNewAddressService } from './customer-consent-new-address.service.js';
import {
  ConfirmNewAddressConsentDto,
  ConfirmNewAddressConsentResponseDto,
  NEW_ADDRESS_FIELDS,
  NewAddressConsentResponseDto,
  type NewAddressField,
} from './dto/customer-consent-new-address.dto.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  CommunicationEventResponseDto,
  CommunicationHistoryResponseDto,
  CommunicationPreferencesResponseDto,
  RecordCommunicationEventDto,
} from './dto/customer-consent.dto.js';

@UseGuards(PermissionGuard)
@Controller('customers')
export class CustomerConsentController {
  constructor(
    private readonly consentService: CustomerConsentService,
    private readonly tenantContext: TenantContextService,
    private readonly templateGrants: CustomerConsentTemplateGrantService,
    private readonly newAddress: CustomerConsentNewAddressService,
  ) {}

  @Get(':id/new-address-consent')
  @ApiOkResponse({ type: NewAddressConsentResponseDto })
  @ApiQuery({ name: 'field', enum: NEW_ADDRESS_FIELDS })
  async getNewAddressConsent(
    @Param('id') customerId: string,
    @Query(
      'field',
      new ParseEnumPipe({ email: 'email', phone: 'phone' } as const),
    )
    field: NewAddressField,
  ) {
    assertConsentLedgerAccess(this.tenantContext);
    return this.newAddress.getPending(customerId, field);
  }

  @Post(':id/new-address-consent')
  @ApiCreatedResponse({ type: ConfirmNewAddressConsentResponseDto })
  async confirmNewAddressConsent(
    @Param('id') customerId: string,
    @Body() body: ConfirmNewAddressConsentDto,
  ) {
    assertConsentLedgerAccess(this.tenantContext);
    return this.newAddress.confirm(customerId, body);
  }

  @Get(':id/communication-preferences')
  @ApiOkResponse({ type: CommunicationPreferencesResponseDto })
  @ApiQuery({ name: 'controller_legal_entity_id', required: false })
  async getPreferences(
    @Param('id') customerId: string,
    @Query('controller_legal_entity_id') controllerLegalEntityId?: string,
  ) {
    assertConsentLedgerAccess(this.tenantContext);
    return this.consentService.getCommunicationPreferences(
      customerId,
      controllerLegalEntityId,
    );
  }

  @Get(':id/communication-history')
  @ApiOkResponse({ type: CommunicationHistoryResponseDto })
  @ApiQuery({ name: 'controller_legal_entity_id', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  async getHistory(
    @Param('id') customerId: string,
    @Query('controller_legal_entity_id') controllerLegalEntityId?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    assertConsentLedgerAccess(this.tenantContext);
    const parsedPage = page ? parseInt(page, 10) : 1;
    const parsedSize = pageSize ? parseInt(pageSize, 10) : 25;
    return this.consentService.listCommunicationHistory(
      customerId,
      controllerLegalEntityId,
      Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1,
      Number.isFinite(parsedSize) && parsedSize > 0 ? parsedSize : 25,
    );
  }

  @Post(':id/communication-events')
  @ApiCreatedResponse({ type: CommunicationEventResponseDto })
  async recordEvent(
    @Param('id') customerId: string,
    @Body() body: RecordCommunicationEventDto,
  ) {
    assertConsentLedgerAccess(this.tenantContext);
    return this.consentService.recordCommunicationEvent(customerId, body);
  }

  @Get(':id/consent-texts')
  @ApiOkResponse({ type: ConsentTextsResponseDto })
  @ApiQuery({ name: 'controller_legal_entity_id', required: false })
  async getConsentTexts(
    @Param('id') customerId: string,
    @Query('controller_legal_entity_id') controllerLegalEntityId?: string,
  ) {
    assertConsentLedgerAccess(this.tenantContext);
    return this.templateGrants.getConsentTexts(
      customerId,
      controllerLegalEntityId,
    );
  }

  @Post(':id/consent-grants')
  @ApiCreatedResponse({ type: RecordConsentGrantsResponseDto })
  async recordGrants(
    @Param('id') customerId: string,
    @Body() body: RecordConsentGrantsDto,
  ) {
    assertConsentLedgerAccess(this.tenantContext);
    return this.templateGrants.recordGrants(customerId, body);
  }
}
