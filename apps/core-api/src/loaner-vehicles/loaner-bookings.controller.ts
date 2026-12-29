import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  CorrectLoanerReturnDto,
  CreateLoanerBookingDto,
  HandOverLoanerBookingDto,
  LoanerBookingListQueryDto,
  LoanerBookingListResponseDto,
  LoanerBookingResponseDto,
  LoanerOverdueQueryDto,
  LoanerReturnCostPreviewDto,
  LoanerReturnCostPreviewQueryDto,
  RecordLoanerContactDto,
  ReturnLoanerBookingDto,
  UpdateLoanerBookingDto,
} from './dto/loaner-booking.dto.js';
import { LoanerBookingDamagesResponseDto } from './dto/loaner-damage.dto.js';
import {
  LoanerChargeAddedDto,
  LoanerChargeListDto,
  LoanerChargeListInputDto,
} from './dto/loaner-charge.dto.js';
import { LoanerChargesService } from './loaner-charges.service.js';
import { LoanerVehiclesService } from './loaner-vehicles.service.js';

@ApiTags('Workshop')
@UseGuards(PermissionGuard)
@Controller('workshop/loaner-bookings')
export class LoanerBookingsController {
  constructor(
    private readonly loanerService: LoanerVehiclesService,
    private readonly chargesService: LoanerChargesService,
  ) {}

  @Get()
  @ApiOkResponse({ type: LoanerBookingListResponseDto })
  list(@Query() query: LoanerBookingListQueryDto) {
    const { status, ...rest } = query;
    // No limit: the current list (reserved, handed over) is returned whole; only the history pages.
    return this.loanerService.listBookings({ ...rest, statuses: status });
  }

  @Get('overdue')
  @ApiOkResponse({ type: LoanerBookingListResponseDto })
  overdue(@Query() query: LoanerOverdueQueryDto) {
    return this.loanerService.listOverdue(query.asOf);
  }

  @Get('not-picked-up')
  @ApiOkResponse({ type: LoanerBookingListResponseDto })
  notPickedUp(@Query() query: LoanerOverdueQueryDto) {
    return this.loanerService.listNotPickedUp(query.asOf);
  }

  @Get(':id')
  @ApiOkResponse({ type: LoanerBookingResponseDto })
  getOne(@Param('id', ResourceIdPipe) id: string) {
    return this.loanerService.getBooking(id);
  }

  @Get(':id/damages')
  @ApiOkResponse({ type: LoanerBookingDamagesResponseDto })
  damages(@Param('id', ResourceIdPipe) id: string) {
    return this.loanerService.getBookingDamages(id);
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
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: UpdateLoanerBookingDto,
  ) {
    return this.loanerService.updateBooking(id, dto);
  }

  @Post(':id/cancel')
  @HttpCode(201)
  @ApiCreatedResponse({ type: LoanerBookingResponseDto })
  cancel(@Param('id', ResourceIdPipe) id: string) {
    return this.loanerService.cancelBooking(id);
  }

  @Post(':id/contact')
  @HttpCode(201)
  @ApiCreatedResponse({ type: LoanerBookingResponseDto })
  recordContact(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: RecordLoanerContactDto,
  ) {
    return this.loanerService.recordContact(id, dto);
  }

  @Post(':id/no-show')
  @HttpCode(201)
  @ApiCreatedResponse({ type: LoanerBookingResponseDto })
  markNoShow(@Param('id', ResourceIdPipe) id: string) {
    return this.loanerService.markNoShow(id);
  }

  @Post(':id/hand-over')
  @HttpCode(201)
  @ApiCreatedResponse({ type: LoanerBookingResponseDto })
  handOver(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: HandOverLoanerBookingDto,
  ) {
    return this.loanerService.handOverBooking(id, dto);
  }

  @Get(':id/return-cost-preview')
  @ApiOkResponse({ type: LoanerReturnCostPreviewDto })
  returnCostPreview(
    @Param('id', ResourceIdPipe) id: string,
    @Query() query: LoanerReturnCostPreviewQueryDto,
  ) {
    return this.loanerService.getReturnCostPreview(id, query.returnedAt);
  }

  @Post(':id/return')
  @HttpCode(201)
  @ApiCreatedResponse({ type: LoanerBookingResponseDto })
  returnBooking(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: ReturnLoanerBookingDto,
  ) {
    return this.loanerService.returnBooking(id, dto);
  }

  @Get(':id/charges')
  @ApiOkResponse({ type: LoanerChargeListDto })
  charges(@Param('id', ResourceIdPipe) id: string) {
    return this.chargesService.list(id);
  }

  @Post(':id/charges')
  @HttpCode(201)
  @ApiCreatedResponse({ type: LoanerChargeAddedDto })
  addCharges(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: LoanerChargeListInputDto,
  ) {
    return this.chargesService.add(id, dto.charges);
  }

  @Post(':id/return-correction')
  @HttpCode(201)
  @ApiCreatedResponse({ type: LoanerBookingResponseDto })
  correctReturn(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: CorrectLoanerReturnDto,
  ) {
    return this.loanerService.correctReturn(id, dto);
  }
}
