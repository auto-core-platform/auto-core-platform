import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  FollowUpEntryResponseDto,
  FollowUpHistoryQueryDto,
  FollowUpHistoryResponseDto,
  RecordFollowUpDto,
  RecordVehicleNoticeFollowUpDto,
} from './follow-up.dto.js';
import { FollowUpService } from './follow-up.service.js';

@ApiTags('FollowUp')
@Controller('follow-ups')
@UseGuards(PermissionGuard)
export class FollowUpController {
  constructor(private readonly followUps: FollowUpService) {}

  @Get()
  @ApiOkResponse({ type: FollowUpHistoryResponseDto })
  history(@Query() query: FollowUpHistoryQueryDto) {
    return this.followUps.history(query);
  }

  @Post()
  @ApiCreatedResponse({ type: FollowUpEntryResponseDto })
  record(@Body() body: RecordFollowUpDto) {
    return this.followUps.record(body);
  }

  @Get('vehicle-notices/:noticeId')
  @ApiOkResponse({ type: FollowUpHistoryResponseDto })
  vehicleNoticeHistory(@Param('noticeId', ResourceIdPipe) noticeId: string) {
    return this.followUps.historyForVehicleNotice(noticeId);
  }

  @Post('vehicle-notices')
  @ApiCreatedResponse({ type: FollowUpHistoryResponseDto })
  recordForVehicleNotices(@Body() body: RecordVehicleNoticeFollowUpDto) {
    return this.followUps.recordForVehicleNotices(body);
  }
}
