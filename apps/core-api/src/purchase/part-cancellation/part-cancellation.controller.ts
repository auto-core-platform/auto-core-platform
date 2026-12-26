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
import {
  ApiNoContentResponse,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import {
  AnswerPartCancellationDto,
  DecidePartCancellationDto,
  OnOrderPartDto,
  PartCancellationDto,
  PartCancellationRequestDraftDto,
  PartCancellationWishDto,
  RequestPartCancellationDto,
} from '../dto/part-cancellation.dto.js';
import { PartCancellationService } from './part-cancellation.service.js';

const ID_LIST_LIMIT = 200;

const optional = { required: false, schema: { type: 'string' as const } };

@ApiTags('part-cancellations')
@Controller('part-cancellations')
@UseGuards(PermissionGuard)
export class PartCancellationController {
  constructor(private readonly service: PartCancellationService) {}

  @Get()
  @ApiQuery({ name: 'purchaseOrderId', ...optional })
  @ApiOkResponse({ type: [PartCancellationDto] })
  list(@Query('purchaseOrderId') purchaseOrderId?: string) {
    return this.service.list(purchaseOrderId);
  }

  @Get('on-order')
  @ApiQuery({ name: 'workshopOrderId', ...optional })
  @ApiQuery({ name: 'workshopLineItemIds', ...optional })
  @ApiQuery({ name: 'salesOrderId', ...optional })
  @ApiOkResponse({ type: [OnOrderPartDto] })
  onOrder(
    @Query('workshopOrderId') workshopOrderId?: string,
    @Query('workshopLineItemIds') workshopLineItemIds?: string,
    @Query('salesOrderId') salesOrderId?: string,
  ) {
    return this.service.onOrder({
      workshopOrderId,
      workshopLineItemIds: workshopLineItemIds
        ?.split(',')
        .slice(0, ID_LIST_LIMIT),
      salesOrderId,
    });
  }

  @Post('wish')
  @HttpCode(204)
  @ApiNoContentResponse()
  wish(@Body() dto: PartCancellationWishDto): Promise<void> {
    return this.service.wish(dto);
  }

  @Get(':id/request-draft')
  @ApiQuery({ name: 'language', ...optional })
  @ApiOkResponse({ type: PartCancellationRequestDraftDto })
  requestDraft(
    @Param('id', ResourceIdPipe) id: string,
    @Query('language') language?: string,
  ) {
    return this.service.requestDraft(id, language === 'en' ? 'en' : 'de');
  }

  @Post(':id/request')
  @HttpCode(204)
  @ApiNoContentResponse()
  request(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: RequestPartCancellationDto,
  ): Promise<void> {
    return this.service.request(id, dto);
  }

  @Post(':id/answer')
  @HttpCode(204)
  @ApiNoContentResponse()
  answer(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: AnswerPartCancellationDto,
  ): Promise<void> {
    return this.service.answer(id, dto);
  }

  @Post(':id/decide')
  @HttpCode(204)
  @ApiNoContentResponse()
  decide(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: DecidePartCancellationDto,
  ): Promise<void> {
    return this.service.decide(id, dto);
  }
}
