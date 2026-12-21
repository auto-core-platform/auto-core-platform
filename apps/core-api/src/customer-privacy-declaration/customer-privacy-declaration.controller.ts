import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  CreatePrivacyDeclarationSignatureRequestDto,
  PrivacyDeclarationRequestDto,
  PrivacyDeclarationsResponseDto,
} from './customer-privacy-declaration.dto.js';
import { EstimateSignatureOptionsDto } from '../workshop/dto/estimate-signature-options.dto.js';
import { CustomerPrivacyDeclarationOptionsService } from './customer-privacy-declaration-options.service.js';
import { CustomerPrivacyDeclarationService } from './customer-privacy-declaration.service.js';

/** Privacy declarations of a customer (ADR-0049 §8.1). Session auth; the permission is per route. */
@ApiTags('customers')
@Controller('customers/:id/privacy-declarations')
@UseGuards(PermissionGuard)
export class CustomerPrivacyDeclarationController {
  constructor(
    private readonly service: CustomerPrivacyDeclarationService,
    private readonly optionsService: CustomerPrivacyDeclarationOptionsService,
  ) {}

  @Post('signature-requests')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'A repeated call with the same key returns the first request.',
  })
  @ApiCreatedResponse({ type: PrivacyDeclarationRequestDto })
  @ApiNotFoundResponse({ description: 'Customer or controller not found.' })
  @ApiConflictResponse({
    description:
      'No published template for the customer type, or autosign is not set up.',
  })
  create(
    @Param('id', ResourceIdPipe) customerId: string,
    @Body() body: CreatePrivacyDeclarationSignatureRequestDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<PrivacyDeclarationRequestDto> {
    return this.service.createSignatureRequest(
      customerId,
      body,
      idempotencyKey?.trim() || undefined,
    );
  }

  @Get()
  @ApiQuery({ name: 'controller_legal_entity_id', required: false })
  @ApiOkResponse({ type: PrivacyDeclarationsResponseDto })
  @ApiNotFoundResponse({ description: 'Customer not found.' })
  list(
    @Param('id', ResourceIdPipe) customerId: string,
    @Query('controller_legal_entity_id') controllerLegalEntityId?: string,
  ): Promise<PrivacyDeclarationsResponseDto> {
    return this.service.getDeclarations(customerId, controllerLegalEntityId);
  }

  /** Tablets, default tablet and customer email for the signing choices of one controller (AUT-2736). */
  @Get('signature-options')
  @ApiQuery({ name: 'controller_legal_entity_id', required: false })
  @ApiOkResponse({ type: EstimateSignatureOptionsDto })
  @ApiNotFoundResponse({ description: 'Customer not found.' })
  options(
    @Param('id', ResourceIdPipe) customerId: string,
    @Query('controller_legal_entity_id') controllerLegalEntityId?: string,
  ): Promise<EstimateSignatureOptionsDto> {
    return this.optionsService.options(customerId, controllerLegalEntityId);
  }
}
