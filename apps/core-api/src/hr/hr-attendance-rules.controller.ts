import { Body, Controller, Get, Put, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { MechanicAccessible } from '../common/decorators/mechanic-accessible.decorator.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { QueryHrAttendanceDto } from './dto/hr-attendance.dto.js';
import {
  AttendanceEmployeeHintsDto,
  AttendanceRulesResponseDto,
  UpdateAttendanceRulesDto,
} from './dto/hr-attendance-rules.dto.js';
import { HrAttendanceRulesService } from './hr-attendance-rules.service.js';

/** AUT-3010: working time limits and hints. Hints only, punching is never blocked. */
@ApiTags('HR')
@Controller('hr')
@UseGuards(PermissionGuard)
export class HrAttendanceRulesController {
  constructor(private readonly rules: HrAttendanceRulesService) {}

  @Get('attendance/rules')
  @ApiOperation({ summary: 'Working time limits of the tenant (OWNER/ADMIN)' })
  @ApiResponse({ status: 200, type: AttendanceRulesResponseDto })
  async getRules(): Promise<AttendanceRulesResponseDto> {
    return this.rules.getRules();
  }

  @Put('attendance/rules')
  @ApiOperation({
    summary: 'Change the working time limits and youth profiles (OWNER/ADMIN)',
  })
  @ApiResponse({ status: 200, type: AttendanceRulesResponseDto })
  async updateRules(
    @Body() dto: UpdateAttendanceRulesDto,
  ): Promise<AttendanceRulesResponseDto> {
    return this.rules.updateRules(dto);
  }

  @Get('attendance/hints')
  @ApiOperation({
    summary:
      'Working time hints and week totals per employee for up to 31 days (OWNER/ADMIN; ACCOUNTING gets break hints only)',
  })
  @ApiResponse({ status: 200, type: [AttendanceEmployeeHintsDto] })
  async getHints(
    @Query() query: QueryHrAttendanceDto,
  ): Promise<AttendanceEmployeeHintsDto[]> {
    return this.rules.getHints(query);
  }

  @Get('me/attendance/hints')
  @MechanicAccessible()
  @ApiOperation({ summary: 'Own working time hints and week totals' })
  @ApiResponse({ status: 200, type: [AttendanceEmployeeHintsDto] })
  async getMyHints(
    @Query() query: QueryHrAttendanceDto,
  ): Promise<AttendanceEmployeeHintsDto[]> {
    return this.rules.getMyHints(query);
  }
}
