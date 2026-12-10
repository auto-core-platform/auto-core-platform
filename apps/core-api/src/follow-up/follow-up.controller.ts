import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  FollowUpEntryResponseDto,
  FollowUpHistoryQueryDto,
  FollowUpHistoryResponseDto,
  RecordFollowUpDto,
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
}
