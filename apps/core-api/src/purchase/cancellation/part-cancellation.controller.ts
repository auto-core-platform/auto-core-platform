import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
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
  OnOrderPartDto,
  PartCancellationAnswerDto,
  PartCancellationDecisionDto,
  PartCancellationEntryDto,
  PartCancellationPreviewDto,
  PartCancellationPreviewResponseDto,
  PartCancellationRequestDto,
  PartCancellationWishDto,
} from './dto/part-cancellation.dto.js';
import { PartCancellationRequestService } from './part-cancellation-request.service.js';
import { PartCancellationService } from './part-cancellation.service.js';

@ApiTags('part-cancellations')
@Controller('part-cancellations')
@UseGuards(PermissionGuard)
export class PartCancellationController {
  constructor(
    private readonly cancellations: PartCancellationService,
    private readonly requests: PartCancellationRequestService,
  ) {}

  @Get()
  @ApiQuery({
    name: 'purchaseOrderId',
    required: false,
    schema: { type: 'string' },
  })
  @ApiOkResponse({ type: [PartCancellationEntryDto] })
  list(@Query('purchaseOrderId') purchaseOrderId?: string) {
    return this.cancellations.list(purchaseOrderId);
  }

  @Get('on-order')
  @ApiQuery({
    name: 'workshopOrderId',
    required: false,
    schema: { type: 'string' },
  })
  @ApiQuery({
    name: 'salesOrderId',
    required: false,
    schema: { type: 'string' },
  })
  @ApiOkResponse({ type: [OnOrderPartDto] })
  onOrder(
    @Query('workshopOrderId') workshopOrderId?: string,
    @Query('salesOrderId') salesOrderId?: string,
  ) {
    return this.cancellations.onOrder({ workshopOrderId, salesOrderId });
  }

  @Put('wishes')
  @HttpCode(204)
  @ApiNoContentResponse()
  wish(@Body() dto: PartCancellationWishDto): Promise<void> {
    return this.cancellations.recordWish(dto);
  }

  @Post('preview')
  @HttpCode(200)
  @ApiOkResponse({ type: PartCancellationPreviewResponseDto })
  preview(@Body() dto: PartCancellationPreviewDto) {
    return this.requests.preview(dto);
  }

  @Post('requests')
  @HttpCode(204)
  @ApiNoContentResponse()
  request(@Body() dto: PartCancellationRequestDto): Promise<void> {
    return this.requests.request(dto);
  }

  @Post(':id/decision')
  @HttpCode(204)
  @ApiNoContentResponse()
  decide(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: PartCancellationDecisionDto,
  ): Promise<void> {
    return this.cancellations.decide(id, dto);
  }

  @Post(':id/answer')
  @HttpCode(204)
  @ApiNoContentResponse()
  answer(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: PartCancellationAnswerDto,
  ): Promise<void> {
    return this.requests.answer(id, dto);
  }

  @Post(':id/close')
  @HttpCode(204)
  @ApiNoContentResponse()
  close(@Param('id', ResourceIdPipe) id: string): Promise<void> {
    return this.cancellations.close(id);
  }
}
