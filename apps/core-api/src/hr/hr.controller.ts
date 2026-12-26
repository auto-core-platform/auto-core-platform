import {
  UseGuards,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import {
  ApiBody,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  LeavePlannedOrdersResponseDto,
  QueryLeavePlannedOrdersDto,
} from './dto/hr-leave-planned-orders.dto.js';
import { HrLeavePlannedOrdersService } from './hr-leave-planned-orders.service.js';
import { MechanicAccessible } from '../common/decorators/mechanic-accessible.decorator.js';
import {
  CancelHrAttendanceDto,
  CorrectHrAttendanceDto,
  CreateHrAttendanceDto,
  CreateHrAttendanceBreakDto,
  CreateHrAttendanceShiftDto,
  QueryHrAttendanceDto,
  QueryMyAttendanceDto,
  QueryHrAttendanceSummaryDto,
  AttendanceDayTotalsDto,
  AttendanceReportContextDto,
  AttendanceCalendarDayDto,
  AttendanceHomeSitesDto,
  QueryAttendanceHomeSitesDto,
} from './dto/hr-attendance.dto.js';
import {
  AttendanceDaySummaryDto,
  AttendanceEventResponseDto,
  ClockResponseDto,
  HrMeResponseDto,
  PunchClockDto,
  PunchResponseDto,
} from './dto/hr-clock.dto.js';
import {
  CancelLeaveDto,
  CreateEmployeeLeaveDto,
  CreateMyLeaveDto,
  LeaveNoticeResponseDto,
  LeaveSettingsDto,
  LeaveBalanceResponseDto,
  LeavePreviewResponseDto,
  LeaveRequestResponseDto,
  MyLeaveResponseDto,
  PatchLeaveBalanceDto,
  QueryHrLeaveDto,
  QueryLeavePreviewDto,
  QueryMyLeaveDto,
  RejectLeaveDto,
  UpdateLeaveRequestDto,
} from './dto/hr-leave.dto.js';
import {
  SickInterruptionDto,
  SickInterruptionResponseDto,
  SickInterruptionUndoDto,
} from './dto/hr-leave-sick.dto.js';
import {
  CreateEmployeeWorkScheduleDto,
  EmployeeWorkScheduleResponseDto,
  EmployeeWorkScheduleVersionResponseDto,
  UpdateEmployeeWorkScheduleDto,
  WorkScheduleLeavePreviewResponseDto,
} from './dto/hr-work-schedule.dto.js';
import { HrAttendanceCalendarService } from './hr-attendance-calendar.service.js';
import {
  CreateHrAttendanceRequestDto,
  HrAttendanceRequestResponseDto,
  QueryMyAttendanceEntriesDto,
  RejectHrAttendanceRequestDto,
} from './dto/hr-attendance-request.dto.js';
import { HrAttendanceCorrectionService } from './hr-attendance-correction.service.js';
import { HrAttendanceRequestService } from './hr-attendance-request.service.js';
import { HrAttendanceService } from './hr-attendance.service.js';
import { HrAttendanceShiftService } from './hr-attendance-shift.service.js';
import { HrLeaveSickService } from './hr-leave-sick.service.js';
import { HrLeaveService } from './hr-leave.service.js';
import { HrWorkScheduleService } from './hr-work-schedule.service.js';
import { PermissionGuard } from '../permissions/permission.guard.js';

@ApiTags('HR')
@Controller('hr')
@UseGuards(PermissionGuard)
export class HrController {
  constructor(
    private readonly attendance: HrAttendanceService,
    private readonly attendanceCorrection: HrAttendanceCorrectionService,
    private readonly attendanceShift: HrAttendanceShiftService,
    private readonly leave: HrLeaveService,
    private readonly leaveSick: HrLeaveSickService,
    private readonly workSchedule: HrWorkScheduleService,
    private readonly attendanceCalendar: HrAttendanceCalendarService,
    private readonly attendanceRequest: HrAttendanceRequestService,
    private readonly leavePlannedOrders: HrLeavePlannedOrdersService,
  ) {}

  @Get('me')
  @MechanicAccessible()
  @ApiOperation({
    summary: 'Get current linked employee profile and attendance state',
  })
  @ApiResponse({ status: 200, type: HrMeResponseDto })
  async me(): Promise<HrMeResponseDto> {
    return this.attendance.getMeProfile();
  }

  @Get('me/clock')
  @MechanicAccessible()
  @ApiOperation({
    summary: 'Get current attendance clock state and today events',
  })
  @ApiResponse({ status: 200, type: ClockResponseDto })
  async clock(): Promise<ClockResponseDto> {
    return this.attendance.getMyClock();
  }

  @Post('me/clock')
  @MechanicAccessible()
  @ApiOperation({
    summary: 'Punch attendance clock (Come to work, Pause, Doctor, Go home)',
  })
  @ApiResponse({ status: 201, type: PunchResponseDto })
  async punch(@Body() dto: PunchClockDto): Promise<PunchResponseDto> {
    return this.attendance.punchMe(dto.type, dto.note);
  }

  @Get('me/attendance')
  @MechanicAccessible()
  @ApiOperation({ summary: 'Get my own attendance entries of one day' })
  @ApiResponse({ status: 200, type: [AttendanceEventResponseDto] })
  async myAttendanceEntries(
    @Query() query: QueryMyAttendanceEntriesDto,
  ): Promise<AttendanceEventResponseDto[]> {
    return this.attendanceRequest.listMyEntries(query.day);
  }

  @Get('me/attendance-requests')
  @MechanicAccessible()
  @ApiOperation({
    summary: 'Get my latest correction requests and their state',
  })
  @ApiResponse({ status: 200, type: [HrAttendanceRequestResponseDto] })
  async myAttendanceRequests(): Promise<HrAttendanceRequestResponseDto[]> {
    return this.attendanceRequest.listMine();
  }

  @Post('me/attendance-requests')
  @MechanicAccessible()
  @ApiOperation({
    summary: 'Ask for a correction of a wrong or forgotten punch',
  })
  @ApiResponse({ status: 201, type: HrAttendanceRequestResponseDto })
  async createAttendanceRequest(
    @Body() dto: CreateHrAttendanceRequestDto,
  ): Promise<HrAttendanceRequestResponseDto> {
    return this.attendanceRequest.create(dto);
  }

  @Get('attendance-requests')
  @ApiOperation({ summary: 'Open correction requests (OWNER/ADMIN only)' })
  @ApiResponse({ status: 200, type: [HrAttendanceRequestResponseDto] })
  async pendingAttendanceRequests(): Promise<HrAttendanceRequestResponseDto[]> {
    return this.attendanceRequest.listPending();
  }

  @Post('attendance-requests/:id/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Book an open correction request (OWNER/ADMIN only)',
  })
  @ApiResponse({ status: 200, type: HrAttendanceRequestResponseDto })
  async approveAttendanceRequest(
    @Param('id', ResourceIdPipe) id: string,
  ): Promise<HrAttendanceRequestResponseDto> {
    return this.attendanceRequest.approve(id);
  }

  @Post('attendance-requests/:id/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Reject an open correction request with a reason (OWNER/ADMIN only)',
  })
  @ApiResponse({ status: 200, type: HrAttendanceRequestResponseDto })
  async rejectAttendanceRequest(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: RejectHrAttendanceRequestDto,
  ): Promise<HrAttendanceRequestResponseDto> {
    return this.attendanceRequest.reject(id, dto);
  }

  @Get('me/attendance/events')
  @MechanicAccessible()
  @ApiOperation({
    summary: 'Get my own attendance events for a date range (max 31 days)',
  })
  @ApiResponse({ status: 200, type: [AttendanceEventResponseDto] })
  async myAttendance(
    @Query() query: QueryMyAttendanceDto,
  ): Promise<AttendanceEventResponseDto[]> {
    return this.attendance.getMyAttendance(query);
  }

  @Get('me/attendance/day-totals')
  @MechanicAccessible()
  @ApiOperation({
    summary:
      'Get my own work, break and doctor totals per local day for a date range (max 31 days)',
  })
  @ApiResponse({ status: 200, type: [AttendanceDayTotalsDto] })
  async myAttendanceDayTotals(
    @Query() query: QueryMyAttendanceDto,
  ): Promise<AttendanceDayTotalsDto[]> {
    return this.attendance.getMyAttendanceDayTotals(query);
  }

  @Get('attendance')
  @ApiOperation({
    summary:
      'Get team attendance event log for date range (OWNER/ADMIN/ACCOUNTING, max 31 days)',
  })
  @ApiResponse({ status: 200, type: [AttendanceEventResponseDto] })
  async getAttendance(
    @Query() query: QueryHrAttendanceDto,
  ): Promise<AttendanceEventResponseDto[]> {
    return this.attendance.getAttendance(query);
  }

  @Get('attendance/day-totals')
  @ApiOperation({
    summary:
      'Get work, break and doctor totals per employee and local day for a date range (OWNER/ADMIN/ACCOUNTING, max 31 days)',
  })
  @ApiResponse({ status: 200, type: [AttendanceDayTotalsDto] })
  async attendanceDayTotals(
    @Query() query: QueryHrAttendanceDto,
  ): Promise<AttendanceDayTotalsDto[]> {
    return this.attendance.getAttendanceDayTotals(query);
  }

  @Get('attendance/report-context')
  @ApiOperation({
    summary:
      'Get the tenant time zone and employee names of the month report (OWNER/ADMIN/ACCOUNTING)',
  })
  @ApiResponse({ status: 200, type: AttendanceReportContextDto })
  async attendanceReportContext(): Promise<AttendanceReportContextDto> {
    return this.attendance.getAttendanceReportContext();
  }

  @Get('attendance/calendar')
  @ApiOperation({
    summary:
      'Get absences, holidays and scheduled working days per employee and local day (OWNER/ADMIN/ACCOUNTING, max 31 days)',
  })
  @ApiResponse({ status: 200, type: [AttendanceCalendarDayDto] })
  async attendanceCalendarDays(
    @Query() query: QueryHrAttendanceDto,
  ): Promise<AttendanceCalendarDayDto[]> {
    return this.attendanceCalendar.getCalendarDays(query);
  }

  @Get('attendance/home-sites')
  @ApiOperation({
    summary:
      'Get the active sites and the home site of every employee on a day (OWNER/ADMIN/ACCOUNTING)',
  })
  @ApiResponse({ status: 200, type: AttendanceHomeSitesDto })
  async attendanceHomeSites(
    @Query() query: QueryAttendanceHomeSitesDto,
  ): Promise<AttendanceHomeSitesDto> {
    return this.attendanceCalendar.getHomeSites(query.day);
  }

  @Get('attendance/summary')
  @ApiOperation({
    summary:
      'Get work, break and doctor totals of one employee day (OWNER/ADMIN only)',
  })
  @ApiResponse({ status: 200, type: AttendanceDaySummaryDto })
  async attendanceSummary(
    @Query() query: QueryHrAttendanceSummaryDto,
  ): Promise<AttendanceDaySummaryDto> {
    return this.attendance.getAttendanceSummary(query);
  }

  @Get('attendance/:employeeId/clock')
  @ApiOperation({
    summary: 'Get the current clock state for an employee (OWNER/ADMIN only)',
  })
  @ApiResponse({ status: 200, type: ClockResponseDto })
  async employeeClock(
    @Param('employeeId', ResourceIdPipe) employeeId: string,
  ): Promise<ClockResponseDto> {
    return this.attendance.getEmployeeClock(employeeId);
  }

  @Post('attendance')
  @ApiOperation({
    summary:
      'Punch attendance or create correction for employee (OWNER/ADMIN only)',
  })
  @ApiResponse({ status: 201, type: PunchResponseDto })
  async punchEmployee(
    @Body() dto: CreateHrAttendanceDto,
  ): Promise<PunchResponseDto> {
    return this.attendance.punchEmployee(dto);
  }

  @Post('attendance/shift')
  @ApiOperation({
    summary:
      'Add a whole shift (Kommen, optional breaks, Gehen) in one transaction, also into a gap of the history (OWNER/ADMIN only)',
  })
  @ApiResponse({ status: 201, type: PunchResponseDto })
  async createShift(
    @Body() dto: CreateHrAttendanceShiftDto,
  ): Promise<PunchResponseDto> {
    return this.attendanceShift.createShift(dto);
  }

  @Post('attendance/break')
  @ApiOperation({
    summary:
      'Add a break (Pause and the Kommen that ends it) inside a shift in one transaction (OWNER/ADMIN only)',
  })
  @ApiResponse({ status: 201, type: PunchResponseDto })
  async createBreak(
    @Body() dto: CreateHrAttendanceBreakDto,
  ): Promise<PunchResponseDto> {
    return this.attendanceShift.createBreak(dto);
  }

  @Post('attendance/:eventId/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Cancel an attendance event with a reason; the original stays in the history (OWNER/ADMIN only)',
  })
  @ApiResponse({ status: 200, type: PunchResponseDto })
  async cancelAttendance(
    @Param('eventId', ResourceIdPipe) eventId: string,
    @Body() dto: CancelHrAttendanceDto,
  ): Promise<PunchResponseDto> {
    return this.attendanceCorrection.cancel(eventId, dto);
  }

  @Post('attendance/:eventId/correct')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Correct type or time of an attendance event as a new linked event (OWNER/ADMIN only)',
  })
  @ApiResponse({ status: 200, type: PunchResponseDto })
  async correctAttendance(
    @Param('eventId', ResourceIdPipe) eventId: string,
    @Body() dto: CorrectHrAttendanceDto,
  ): Promise<PunchResponseDto> {
    return this.attendanceCorrection.correct(eventId, dto);
  }

  @Post('attendance/:eventId/confirm-review')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Confirm a flagged shift as right; the punches stay unchanged (OWNER/ADMIN only)',
  })
  @ApiResponse({ status: 200, type: PunchResponseDto })
  async confirmAttendanceReview(
    @Param('eventId', ResourceIdPipe) eventId: string,
  ): Promise<PunchResponseDto> {
    return this.attendanceCorrection.confirmReview(eventId);
  }

  @Get('me/leave')
  @MechanicAccessible()
  @ApiOperation({
    summary: 'Get my leave bookings, allowance, and remaining days for a year',
  })
  @ApiResponse({ status: 200, type: MyLeaveResponseDto })
  async getMyLeave(
    @Query() query: QueryMyLeaveDto,
  ): Promise<MyLeaveResponseDto> {
    return this.leave.getMyLeave(query.year);
  }

  @Post('me/leave')
  @MechanicAccessible()
  @ApiOperation({
    summary: 'Book leave for current linked employee',
  })
  @ApiResponse({ status: 201, type: LeaveRequestResponseDto })
  async createMyLeave(
    @Body() dto: CreateMyLeaveDto,
  ): Promise<LeaveRequestResponseDto> {
    return this.leave.createMyLeave(dto);
  }

  @Post('leave')
  @ApiOperation({
    summary: 'Book leave for an employee (OWNER/ADMIN only)',
  })
  @ApiResponse({ status: 201, type: LeaveRequestResponseDto })
  async createEmployeeLeave(
    @Body() dto: CreateEmployeeLeaveDto,
  ): Promise<LeaveRequestResponseDto> {
    return this.leave.createEmployeeLeave(dto);
  }

  @Post('leave/sick-interruption')
  @ApiOperation({
    summary:
      'Book sick leave during booked vacation in one step (OWNER/ADMIN only)',
  })
  @ApiResponse({ status: 201, type: SickInterruptionResponseDto })
  async createSickInterruption(
    @Body() dto: SickInterruptionDto,
  ): Promise<SickInterruptionResponseDto> {
    return this.leaveSick.interrupt(dto);
  }

  @Post('leave/sick-interruption/undo')
  @HttpCode(204)
  @ApiOperation({ summary: 'Undo a sick interruption (OWNER/ADMIN only)' })
  @ApiResponse({ status: 204 })
  async undoSickInterruption(
    @Body() dto: SickInterruptionUndoDto,
  ): Promise<void> {
    return this.leaveSick.undo(dto);
  }

  @Get('leave/settings')
  @ApiOperation({ summary: 'Leave approval setting of the tenant' })
  @ApiResponse({ status: 200, type: LeaveSettingsDto })
  async getLeaveSettings(): Promise<LeaveSettingsDto> {
    return this.leave.getLeaveSettings();
  }

  @Patch('leave/settings')
  @ApiOperation({
    summary: 'Set whether self-booked leave needs approval (OWNER/ADMIN only)',
  })
  @ApiResponse({ status: 200, type: LeaveSettingsDto })
  async updateLeaveSettings(
    @Body() dto: LeaveSettingsDto,
  ): Promise<LeaveSettingsDto> {
    return this.leave.updateLeaveSettings(dto);
  }

  @Get('me/leave/notices')
  @MechanicAccessible()
  @ApiOperation({
    summary: 'Get unread leave decision/change notices for current employee',
  })
  @ApiResponse({ status: 200, type: [LeaveNoticeResponseDto] })
  async listMyLeaveNotices(): Promise<LeaveNoticeResponseDto[]> {
    return this.leave.listMyLeaveNotices();
  }

  @Post('me/leave/notices/:id/read')
  @HttpCode(HttpStatus.OK)
  @MechanicAccessible()
  @ApiOperation({
    summary: 'Mark an employee leave notice as read',
  })
  @ApiResponse({ status: 200 })
  async markMyLeaveNoticeRead(
    @Param('id', ResourceIdPipe) id: string,
  ): Promise<void> {
    return this.leave.markMyLeaveNoticeRead(id);
  }

  @Get('leave/pending')
  @ApiOperation({ summary: 'Open leave requests (OWNER/ADMIN only)' })
  @ApiResponse({ status: 200, type: [LeaveRequestResponseDto] })
  async listPendingLeave(): Promise<LeaveRequestResponseDto[]> {
    return this.leave.listPendingLeave();
  }

  @Get('leave/notices')
  @ApiOperation({
    summary: 'Unread employee leave cancellation notices (OWNER/ADMIN only)',
  })
  @ApiResponse({ status: 200, type: [LeaveNoticeResponseDto] })
  async listManagerLeaveNotices(): Promise<LeaveNoticeResponseDto[]> {
    return this.leave.listManagerLeaveNotices();
  }

  @Post('leave/notices/:id/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Mark a manager leave notice as read (OWNER/ADMIN only)',
  })
  @ApiResponse({ status: 200 })
  async markManagerLeaveNoticeRead(
    @Param('id', ResourceIdPipe) id: string,
  ): Promise<void> {
    return this.leave.markManagerLeaveNoticeRead(id);
  }

  @Post('leave/:id/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve an open leave request (OWNER/ADMIN only)' })
  @ApiResponse({ status: 200, type: LeaveRequestResponseDto })
  async approveLeave(
    @Param('id', ResourceIdPipe) id: string,
  ): Promise<LeaveRequestResponseDto> {
    return this.leave.approveLeave(id);
  }

  @Post('leave/:id/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reject an open leave request with a reason (OWNER/ADMIN only)',
  })
  @ApiResponse({ status: 200, type: LeaveRequestResponseDto })
  async rejectLeave(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: RejectLeaveDto,
  ): Promise<LeaveRequestResponseDto> {
    return this.leave.rejectLeave(id, dto);
  }

  @Post('leave/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @MechanicAccessible()
  @ApiOperation({
    summary: 'Cancel a leave booking (own future leave or OWNER/ADMIN)',
  })
  @ApiBody({ type: CancelLeaveDto, required: false })
  @ApiResponse({ status: 200, type: LeaveRequestResponseDto })
  async cancelLeave(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: CancelLeaveDto,
  ): Promise<LeaveRequestResponseDto> {
    return this.leave.cancelLeave(id, dto);
  }

  @Get('leave/preview')
  @MechanicAccessible()
  @ApiOperation({
    summary:
      'Preview chargeable days and remaining leave before booking (employeeId: OWNER/ADMIN only)',
  })
  @ApiResponse({ status: 200, type: LeavePreviewResponseDto })
  async previewLeave(
    @Query() query: QueryLeavePreviewDto,
  ): Promise<LeavePreviewResponseDto> {
    return this.leave.previewLeave(query);
  }

  @Get('leave/planned-orders')
  @MechanicAccessible()
  @ApiOperation({
    summary:
      'Open planned orders overlapping a leave range (employeeId: OWNER/ADMIN only)',
  })
  @ApiResponse({ status: 200, type: LeavePlannedOrdersResponseDto })
  async listLeavePlannedOrders(
    @Query() query: QueryLeavePlannedOrdersDto,
  ): Promise<LeavePlannedOrdersResponseDto> {
    return this.leavePlannedOrders.listPlannedOrders(query);
  }

  @Get('leave')
  @ApiOperation({
    summary: 'Get team leave bookings for date range (OWNER/ADMIN/SALES)',
  })
  @ApiResponse({ status: 200, type: [LeaveRequestResponseDto] })
  async listTeamLeave(
    @Query() query: QueryHrLeaveDto,
  ): Promise<LeaveRequestResponseDto[]> {
    return this.leave.listTeamLeave(query);
  }

  @Patch('leave/:id')
  @ApiOperation({
    summary:
      'Update leave booking dates, type, day part or note (OWNER/ADMIN only)',
  })
  @ApiResponse({ status: 200, type: LeaveRequestResponseDto })
  async updateLeave(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: UpdateLeaveRequestDto,
  ): Promise<LeaveRequestResponseDto> {
    return this.leave.updateLeave(id, dto);
  }

  @Patch('employees/:id/leave-balance')
  @ApiOperation({
    summary:
      'Update employee annual leave allowance or carryover days (OWNER/ADMIN only)',
  })
  @ApiResponse({ status: 200, type: LeaveBalanceResponseDto })
  async patchLeaveBalance(
    @Param('id') employeeId: string,
    @Body() dto: PatchLeaveBalanceDto,
  ): Promise<LeaveBalanceResponseDto> {
    return this.leave.patchLeaveBalance(employeeId, dto);
  }

  @Get('employees/:id/work-schedule')
  @ApiOperation({
    summary: 'Get an employee work schedule and its version history',
  })
  @ApiResponse({ status: 200, type: EmployeeWorkScheduleResponseDto })
  async getWorkSchedule(
    @Param('id') employeeId: string,
  ): Promise<EmployeeWorkScheduleResponseDto> {
    return this.workSchedule.findForEmployee(employeeId);
  }

  @Post('employees/:id/work-schedule')
  @ApiOperation({
    summary: 'Create a new version of an employee work schedule',
  })
  @ApiResponse({
    status: 201,
    type: EmployeeWorkScheduleVersionResponseDto,
  })
  async createWorkSchedule(
    @Param('id') employeeId: string,
    @Body() dto: CreateEmployeeWorkScheduleDto,
  ): Promise<EmployeeWorkScheduleVersionResponseDto> {
    return this.workSchedule.createForEmployee(employeeId, dto);
  }

  @Post('employees/:id/work-schedule/leave-preview')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Preview the open leave before and after a new work schedule version (OWNER/ADMIN only)',
  })
  @ApiQuery({ name: 'scheduleId', required: false })
  @ApiResponse({ status: 200, type: WorkScheduleLeavePreviewResponseDto })
  async previewWorkScheduleLeave(
    @Param('id') employeeId: string,
    @Body() dto: CreateEmployeeWorkScheduleDto,
    @Query('scheduleId') scheduleId?: string,
  ): Promise<WorkScheduleLeavePreviewResponseDto> {
    return this.workSchedule.previewLeaveConversion(
      employeeId,
      dto,
      scheduleId,
    );
  }

  @Patch('employees/:id/work-schedule/:scheduleId')
  @ApiOperation({
    summary:
      'Correct times, site or (before it starts) date of a work schedule version',
  })
  @ApiResponse({
    status: 200,
    type: EmployeeWorkScheduleVersionResponseDto,
  })
  async updateWorkSchedule(
    @Param('id') employeeId: string,
    @Param('scheduleId') scheduleId: string,
    @Body() dto: UpdateEmployeeWorkScheduleDto,
  ): Promise<EmployeeWorkScheduleVersionResponseDto> {
    return this.workSchedule.updateForEmployee(employeeId, scheduleId, dto);
  }

  @Delete('employees/:id/work-schedule/:scheduleId')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Delete a work schedule version that has not started yet',
  })
  @ApiResponse({ status: 204 })
  async deleteWorkSchedule(
    @Param('id') employeeId: string,
    @Param('scheduleId') scheduleId: string,
  ): Promise<void> {
    await this.workSchedule.deleteForEmployee(employeeId, scheduleId);
  }
}
