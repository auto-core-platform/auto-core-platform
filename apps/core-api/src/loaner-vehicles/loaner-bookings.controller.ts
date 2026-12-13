import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { MechanicAccessible } from '../common/decorators/mechanic-accessible.decorator.js';
import {
  CreateLoanerBookingDto,
  HandOverLoanerBookingDto,
  LoanerBookingListQueryDto,
  LoanerBookingListResponseDto,
  LoanerBookingResponseDto,
  LoanerOverdueQueryDto,
  LoanerReturnCostPreviewDto,
  ReturnLoanerBookingDto,
  UpdateLoanerBookingDto,
} from './dto/loaner-booking.dto.js';
import { LOANER_BOOKING_LIST_DEFAULT_LIMIT } from './loaner-booking-list.helpers.js';
import { LoanerVehiclesService } from './loaner-vehicles.service.js';

@ApiTags('Workshop')
@UseGuards(PermissionGuard)
@Controller('workshop/loaner-bookings')
export class LoanerBookingsController {
  constructor(private readonly loanerService: LoanerVehiclesService) {}

  @Get()
  @MechanicAccessible()
  @ApiOkResponse({ type: LoanerBookingListResponseDto })
  list(@Query() query: LoanerBookingListQueryDto) {
    const { status, ...rest } = query;
    return this.loanerService.listBookings({
      ...rest,
      statuses: status,
      limit: query.limit ?? LOANER_BOOKING_LIST_DEFAULT_LIMIT,
    });
  }

  @Get('overdue')
  @MechanicAccessible()
  @ApiOkResponse({ type: LoanerBookingListResponseDto })
  overdue(@Query() query: LoanerOverdueQueryDto) {
    return this.loanerService.listOverdue(query.asOf);
  }

  @Get('not-picked-up')
  @MechanicAccessible()
  @ApiOkResponse({ type: LoanerBookingListResponseDto })
  notPickedUp(@Query() query: LoanerOverdueQueryDto) {
    return this.loanerService.listNotPickedUp(query.asOf);
  }

  @Get(':id')
  @MechanicAccessible()
  @ApiOkResponse({ type: LoanerBookingResponseDto })
  getOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.loanerService.getBooking(id);
  }

  @Post()
  @ApiCreatedResponse({ type: LoanerBookingResponseDto })
  @ApiConflictResponse({ description: 'Overlapping active booking' })
  create(@Body() dto: CreateLoanerBookingDto) {
    return this.loanerService.createBooking(dto);
  }

  @Patch(':id')
  @ApiOkResponse({ type: LoanerBookingResponseDto })
  @ApiConflictResponse({ description: 'Overlapping active booking' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateLoanerBookingDto,
  ) {
    return this.loanerService.updateBooking(id, dto);
  }

  @Post(':id/cancel')
  @HttpCode(201)
  @ApiCreatedResponse({ type: LoanerBookingResponseDto })
  cancel(@Param('id', ParseUUIDPipe) id: string) {
    return this.loanerService.cancelBooking(id);
  }

  @Post(':id/no-show')
  @HttpCode(201)
  @ApiCreatedResponse({ type: LoanerBookingResponseDto })
  markNoShow(@Param('id', ParseUUIDPipe) id: string) {
    return this.loanerService.markNoShow(id);
  }

  @Post(':id/hand-over')
  @HttpCode(201)
  @ApiCreatedResponse({ type: LoanerBookingResponseDto })
  handOver(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: HandOverLoanerBookingDto,
  ) {
    return this.loanerService.handOverBooking(id, dto);
  }

  @Get(':id/return-cost-preview')
  @ApiOkResponse({ type: LoanerReturnCostPreviewDto })
  returnCostPreview(@Param('id', ParseUUIDPipe) id: string) {
    return this.loanerService.getReturnCostPreview(id);
  }

  @Post(':id/return')
  @HttpCode(201)
  @ApiCreatedResponse({ type: LoanerBookingResponseDto })
  returnBooking(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReturnLoanerBookingDto,
  ) {
    return this.loanerService.returnBooking(id, dto);
  }
}
