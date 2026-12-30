import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import {
  CreateWebhookEndpointDto,
  ListWebhookDeliveriesQueryDto,
  ReplayWebhookDeliveriesDto,
  RotateWebhookSecretDto,
  WebhookDeliveryListResponseDto,
  WebhookReplayResponseDto,
  WebhookEndpointListResponseDto,
  WebhookEndpointResponseDto,
  WebhookEndpointWithSecretResponseDto,
  WebhookEventTypeListResponseDto,
  WebhookTestPingResponseDto,
} from './dto/webhook-endpoint.dto.js';
import { WebhookEndpointService } from './webhook-endpoint.service.js';

/**
 * Webhook endpoint management for OWNER and ADMIN sessions (AUT-1156). Not mapped to a public scope, so an
 * API key can never call these routes. Create, rotate and test ping need the `public_api_write` flag.
 */
@ApiTags('webhook-endpoints')
@UseGuards(PermissionGuard)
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
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: RotateWebhookSecretDto,
  ): Promise<WebhookEndpointWithSecretResponseDto> {
    return this.endpoints.rotate(id, dto);
  }

  @Post(':id/test-ping')
  @HttpCode(200)
  @ApiOkResponse({ type: WebhookTestPingResponseDto })
  testPing(
    @Param('id', ResourceIdPipe) id: string,
  ): Promise<WebhookTestPingResponseDto> {
    return this.endpoints.testPing(id);
  }

  @Post(':id/enable')
  @HttpCode(200)
  @ApiOkResponse({ type: WebhookEndpointResponseDto })
  enable(
    @Param('id', ResourceIdPipe) id: string,
  ): Promise<WebhookEndpointResponseDto> {
    return this.endpoints.enable(id);
  }

  @Get(':id/deliveries')
  @ApiOkResponse({ type: WebhookDeliveryListResponseDto })
  listDeliveries(
    @Param('id', ResourceIdPipe) id: string,
    @Query() query: ListWebhookDeliveriesQueryDto,
  ): Promise<WebhookDeliveryListResponseDto> {
    return this.endpoints.listDeliveries(id, query);
  }

  @Post(':id/replay')
  @HttpCode(200)
  @ApiOkResponse({ type: WebhookReplayResponseDto })
  replay(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: ReplayWebhookDeliveriesDto,
  ): Promise<WebhookReplayResponseDto> {
    return this.endpoints.replay(id, dto);
  }

  @Post(':id/revoke')
  @HttpCode(200)
  @ApiOkResponse({ type: WebhookEndpointResponseDto })
  revoke(
    @Param('id', ResourceIdPipe) id: string,
  ): Promise<WebhookEndpointResponseDto> {
    return this.endpoints.revoke(id);
  }
}

/** Catalog of event types an endpoint can subscribe to (AUT-2201). */
@ApiTags('webhook-endpoints')
@UseGuards(PermissionGuard)
@Controller('webhook-event-types')
export class WebhookEventTypeController {
  constructor(private readonly endpoints: WebhookEndpointService) {}

  @Get()
  @ApiOkResponse({ type: WebhookEventTypeListResponseDto })
  list(): Promise<WebhookEventTypeListResponseDto> {
    return this.endpoints.listEventTypes();
  }
}
