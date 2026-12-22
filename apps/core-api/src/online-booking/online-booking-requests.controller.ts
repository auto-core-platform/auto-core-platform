import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Query,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  AcceptBookingRequestDto,
  BookingRequestDecisionResponseDto,
  BookingRequestHistoryQueryDto,
  BookingRequestHistoryResponseDto,
  BookingRequestListResponseDto,
  BookingRequestSummaryResponseDto,
  BookingRequestMatchResponseDto,
  RejectBookingRequestDto,
} from './dto/online-booking-requests.dto.js';
import {
  BookingRetentionHoldResponseDto,
  SetBookingRetentionHoldDto,
} from './dto/online-booking-retention.dto.js';
import { OnlineBookingRetentionService } from './online-booking-retention.service.js';
import { OnlineBookingDecisionService } from './online-booking-decision.service.js';
import { OnlineBookingEnabledGuard } from './online-booking-enabled.guard.js';

@ApiTags('online-booking')
@UseGuards(PermissionGuard)
@Controller('online-booking/requests')
export class OnlineBookingRequestsController {
  constructor(
    private readonly decisions: OnlineBookingDecisionService,
    private readonly retention: OnlineBookingRetentionService,
  ) {}

  @Get()
  @UseGuards(OnlineBookingEnabledGuard)
  @ApiOperation({ summary: 'Open (held) booking requests of the active site' })
  @ApiOkResponse({ type: BookingRequestListResponseDto })
  list() {
    return this.decisions.list();
  }

  @Get('summary')
  @UseGuards(OnlineBookingEnabledGuard)
  @ApiOperation({
    summary: 'Count and soonest expiry of the open booking requests',
  })
  @ApiOkResponse({ type: BookingRequestSummaryResponseDto })
  summary() {
    return this.decisions.summary();
  }

  @Get(':id/match')
  @UseGuards(OnlineBookingEnabledGuard)
  @ApiOperation({
    summary: 'Preview the customer and vehicle an accept would use',
  })
  @ApiOkResponse({ type: BookingRequestMatchResponseDto })
  match(@Param('id', ResourceIdPipe) id: string) {
    return this.decisions.match(id);
  }

  /** Not behind the feature flag, like the retention job: stored requests stay visible and can be held. */
  @Get('history')
  @ApiOperation({
    summary: 'Decided and expired booking requests of the active site',
  })
  @ApiOkResponse({ type: BookingRequestHistoryResponseDto })
  history(@Query() query: BookingRequestHistoryQueryDto) {
    return this.decisions.history(query);
  }

  @Post(':id/accept')
  @UseGuards(OnlineBookingEnabledGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Accept a held booking request and schedule its order',
  })
  @ApiOkResponse({ type: BookingRequestDecisionResponseDto })
  accept(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: AcceptBookingRequestDto,
  ) {
    return this.decisions.accept(id, dto);
  }

  @Post(':id/reject')
  @UseGuards(OnlineBookingEnabledGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reject a held booking request and free its slot' })
  @ApiOkResponse({ type: BookingRequestDecisionResponseDto })
  reject(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: RejectBookingRequestDto,
  ) {
    return this.decisions.reject(id, dto);
  }

  @Post(':id/retention-hold')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Set or lift the Sperrvermerk that keeps a request from retention',
  })
  @ApiOkResponse({ type: BookingRetentionHoldResponseDto })
  setRetentionHold(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: SetBookingRetentionHoldDto,
  ) {
    return this.retention.setHold(id, dto.hold);
  }
}
