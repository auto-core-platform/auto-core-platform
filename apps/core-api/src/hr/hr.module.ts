import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { CommonModule } from '../common/index.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { WorkshopModule } from '../workshop/workshop.module.js';
import { HrAttendanceSchedulerService } from './hr-attendance-scheduler.service.js';
import { HrAttendanceRulesController } from './hr-attendance-rules.controller.js';
import { HrAttendanceRulesService } from './hr-attendance-rules.service.js';
import { HrAttendanceCalendarService } from './hr-attendance-calendar.service.js';
import { HrAttendanceCorrectionService } from './hr-attendance-correction.service.js';
import { HrAttendanceRequestService } from './hr-attendance-request.service.js';
import { HrAttendanceService } from './hr-attendance.service.js';
import { HrAttendanceShiftService } from './hr-attendance-shift.service.js';
import { HrIdentityService } from './hr-identity.service.js';
import { HrSiteScopeService } from './hr-site-scope.service.js';
import { HrLeavePlannedOrdersService } from './hr-leave-planned-orders.service.js';
import { HrLeaveRecalcService } from './hr-leave-recalc.service.js';
import { HrLeaveSickService } from './hr-leave-sick.service.js';
import { HrLeaveService } from './hr-leave.service.js';
import { HrLeaveYearEndController } from './hr-leave-year-end.controller.js';
import { HrLeaveYearEndService } from './hr-leave-year-end.service.js';
import { HrWorkScheduleReader } from './hr-work-schedule-reader.service.js';
import { HrWorkScheduleSeeder } from './hr-work-schedule-seeder.service.js';
import { HrWorkScheduleLeaveConversion } from './hr-work-schedule.leave-conversion.js';
import { HrWorkScheduleWriter } from './hr-work-schedule-writer.service.js';
import { HrWorkScheduleService } from './hr-work-schedule.service.js';
import { HrWorkdayService } from './hr-workday.service.js';
import { HrController } from './hr.controller.js';

@Module({
  imports: [PrismaModule, CommonModule, WorkshopModule, AuditModule],
  controllers: [
    HrController,
    HrAttendanceRulesController,
    HrLeaveYearEndController,
  ],
  providers: [
    HrIdentityService,
    HrSiteScopeService,
    HrAttendanceService,
    HrAttendanceCalendarService,
    HrAttendanceCorrectionService,
    HrAttendanceRulesService,
    HrAttendanceRequestService,
    HrAttendanceShiftService,
    HrAttendanceSchedulerService,
    HrWorkScheduleReader,
    HrWorkScheduleWriter,
    HrWorkScheduleLeaveConversion,
    HrWorkScheduleSeeder,
    HrWorkScheduleService,
    HrWorkdayService,
    HrLeaveService,
    HrLeaveSickService,
    HrLeaveRecalcService,
    HrLeaveYearEndService,
    HrLeavePlannedOrdersService,
  ],
  exports: [
    HrIdentityService,
    HrSiteScopeService,
    HrAttendanceService,
    HrAttendanceSchedulerService,
    HrWorkScheduleService,
    HrWorkdayService,
    HrLeaveService,
    HrLeaveRecalcService,
  ],
})
export class HrModule {}
