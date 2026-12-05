import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import {
  CreateWebhookEndpointDto,
  WebhookEndpointListResponseDto,
  WebhookEndpointResponseDto,
  WebhookEndpointWithSecretResponseDto,
  WebhookTestPingResponseDto,
} from './dto/webhook-endpoint.dto.js';
import { WebhookEndpointService } from './webhook-endpoint.service.js';

/**
 * Webhook endpoint management for OWNER and ADMIN sessions (AUT-1156). Not mapped to a public scope, so an
 * API key can never call these routes. Create, rotate and test ping need the `public_api_write` flag.
 */
@ApiTags('webhook-endpoints')
@Controller('webhook-endpoints')
export class WebhookEndpointController {
  constructor(private readonly endpoints: WebhookEndpointService) {}

  @Get()
  @ApiOkResponse({ type: WebhookEndpointListResponseDto })
  list(): Promise<WebhookEndpointListResponseDto> {
    return this.endpoints.list();
  }

  @Post()
  @ApiCreatedResponse({ type: WebhookEndpointWithSecretResponseDto })
  create(
    @Body() dto: CreateWebhookEndpointDto,
  ): Promise<WebhookEndpointWithSecretResponseDto> {
    return this.endpoints.create(dto);
  }

  @Post(':id/rotate')
  @ApiCreatedResponse({ type: WebhookEndpointWithSecretResponseDto })
  rotate(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<WebhookEndpointWithSecretResponseDto> {
    return this.endpoints.rotate(id);
  }

  @Post(':id/test-ping')
  @HttpCode(200)
  @ApiOkResponse({ type: WebhookTestPingResponseDto })
  testPing(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<WebhookTestPingResponseDto> {
    return this.endpoints.testPing(id);
  }

  @Post(':id/revoke')
  @HttpCode(200)
  @ApiOkResponse({ type: WebhookEndpointResponseDto })
  revoke(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<WebhookEndpointResponseDto> {
    return this.endpoints.revoke(id);
  }
}
