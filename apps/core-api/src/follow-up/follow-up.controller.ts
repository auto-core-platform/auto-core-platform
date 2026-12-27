import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { FollowUpCallReasonService } from './follow-up-call-reason.service.js';
import {
  CallReasonResponseDto,
  FollowUpEntryResponseDto,
  FollowUpHistoryQueryDto,
  FollowUpHistoryResponseDto,
  RecordCallReasonDto,
  RecordGewaehrleistungFollowUpDto,
} from './follow-up.dto.js';
import { FollowUpService } from './follow-up.service.js';

@ApiTags('FollowUp')
@Controller('follow-ups')
@UseGuards(PermissionGuard)
export class FollowUpController {
  constructor(
    private readonly followUps: FollowUpService,
    private readonly callReasons: FollowUpCallReasonService,
  ) {}

  @Get()
  @ApiOkResponse({ type: FollowUpHistoryResponseDto })
  history(@Query() query: FollowUpHistoryQueryDto) {
    return this.followUps.history(query);
  }

  @Post()
  @ApiCreatedResponse({ type: FollowUpEntryResponseDto })
  record(@Body() body: RecordGewaehrleistungFollowUpDto) {
    return this.followUps.record(body);
  }

  @Post('call-reasons')
  @ApiCreatedResponse({ type: CallReasonResponseDto })
  recordCallReason(@Body() body: RecordCallReasonDto) {
    return this.callReasons.record(body);
  }
}
