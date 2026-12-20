import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { IDEMPOTENCY_KEY_HEADER } from '../../customer/customer-create-idempotency.service.js';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import {
  AutosignClientListResponseDto,
  AutosignConnectionListResponseDto,
  AutosignConnectionResponseDto,
  AutosignConnectionTestResponseDto,
  AutosignFailedRequestListResponseDto,
  AutosignRetryResponseDto,
  CreateAutosignConnectionDto,
  UpdateAutosignConnectionDto,
} from './autosign-connection.dto.js';
import { AutosignConnectionService } from './autosign-connection.service.js';
import { AutosignFailedRequestService } from './autosign-failed-request.service.js';

/** Settings → Integrationen → autosign (ADR-0049 §8.1). OWNER and ADMIN only; no response carries the API key. */
@ApiTags('settings')
@Controller('settings/integrations/autosign/connections')
@UseGuards(PermissionGuard)
export class AutosignConnectionController {
  constructor(
    private readonly connections: AutosignConnectionService,
    private readonly failed: AutosignFailedRequestService,
  ) {}

  @Get()
  @ApiOkResponse({ type: AutosignConnectionListResponseDto })
  list(): Promise<AutosignConnectionListResponseDto> {
    return this.connections.list();
  }

  @Post()
  @ApiCreatedResponse({ type: AutosignConnectionResponseDto })
  @ApiHeader({
    name: IDEMPOTENCY_KEY_HEADER,
    required: false,
    description:
      'Optional. The same key with the same body returns the first response and creates no second connection.',
  })
  create(
    @Body() dto: CreateAutosignConnectionDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<AutosignConnectionResponseDto> {
    return this.connections.create(dto, idempotencyKey);
  }

  @Patch(':id')
  @ApiOkResponse({ type: AutosignConnectionResponseDto })
  update(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: UpdateAutosignConnectionDto,
  ): Promise<AutosignConnectionResponseDto> {
    return this.connections.update(id, dto);
  }

  @Post(':id/test')
  @HttpCode(200)
  @ApiOkResponse({ type: AutosignConnectionTestResponseDto })
  test(
    @Param('id', ResourceIdPipe) id: string,
  ): Promise<AutosignConnectionTestResponseDto> {
    return this.connections.test(id);
  }

  @Get(':id/clients')
  @ApiOkResponse({ type: AutosignClientListResponseDto })
  clients(
    @Param('id', ResourceIdPipe) id: string,
  ): Promise<AutosignClientListResponseDto> {
    return this.connections.clients(id);
  }

  /** The dead-letter list: failed requests that were not retried yet (ADR-0049 §5.5). */
  @Get(':id/failed-requests')
  @ApiOkResponse({ type: AutosignFailedRequestListResponseDto })
  failedRequests(
    @Param('id', ResourceIdPipe) id: string,
  ): Promise<AutosignFailedRequestListResponseDto> {
    return this.failed.list(id);
  }

  /** "Erneut versuchen": a new request replaces the failed one, which stays `FAILED`. */
  @Post(':id/failed-requests/:requestId/retry')
  @HttpCode(200)
  @ApiOkResponse({ type: AutosignRetryResponseDto })
  @ApiHeader({
    name: IDEMPOTENCY_KEY_HEADER,
    required: false,
    description: 'Optional. A repeated call returns the same new request.',
  })
  retryFailedRequest(
    @Param('id', ResourceIdPipe) id: string,
    @Param('requestId', ResourceIdPipe) requestId: string,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<AutosignRetryResponseDto> {
    return this.failed.retry(id, requestId, idempotencyKey);
  }
}
