import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { ResourceIdPipe } from '../../../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../../../permissions/permission.guard.js';
import { DunningEnabledGuard } from '../dunning-enabled.guard.js';
import {
  CancelDunningNoticeDto,
  DunningNoticeHistoryQueryDto,
  DunningNoticeRecordDto,
  SendDunningNoticeDto,
} from './dunning-notice-status.dto.js';
import { DunningNoticeStatusService } from './dunning-notice-status.service.js';

@ApiTags('finance-dunning')
@Controller('finance/dunning/notices')
@UseGuards(DunningEnabledGuard, PermissionGuard)
export class DunningNoticeStatusController {
  constructor(private readonly notices: DunningNoticeStatusService) {}

  /** Notices of one customer or invoice (or the latest ones), newest first, cancelled ones included. */
  @Get()
  @ApiOkResponse({ type: [DunningNoticeRecordDto] })
  history(
    @Query() query: DunningNoticeHistoryQueryDto,
  ): Promise<DunningNoticeRecordDto[]> {
    return this.notices.history(query);
  }

  @Post(':id/send')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: DunningNoticeRecordDto })
  send(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: SendDunningNoticeDto,
  ): Promise<DunningNoticeRecordDto> {
    return this.notices.markSent(id, dto.channel);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: DunningNoticeRecordDto })
  cancel(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: CancelDunningNoticeDto,
  ): Promise<DunningNoticeRecordDto> {
    return this.notices.cancel(id, dto.reason, dto.expectedStatus);
  }
}
