import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  ApplyLeaveCarryoverDto,
  CreateLeaveForfeitureDto,
  LeaveYearEndResponseDto,
  QueryLeaveYearEndDto,
} from './dto/hr-leave-year-end.dto.js';
import { HrLeaveYearEndService } from './hr-leave-year-end.service.js';

@ApiTags('hr')
@Controller('hr')
@UseGuards(PermissionGuard)
export class HrLeaveYearEndController {
  constructor(private readonly yearEnd: HrLeaveYearEndService) {}

  @Get('leave/year-end')
  @ApiOperation({
    summary:
      'Year-end overview: rest, carry-over state, expiry hints (OWNER/ADMIN only)',
  })
  @ApiResponse({ status: 200, type: LeaveYearEndResponseDto })
  async getLeaveYearEnd(
    @Query() query: QueryLeaveYearEndDto,
  ): Promise<LeaveYearEndResponseDto> {
    return this.yearEnd.getOverview(query.fromYear);
  }

  @Post('leave/year-end/carryover')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Carry over the open leave of several employees (OWNER/ADMIN only)',
  })
  @ApiResponse({ status: 200, type: LeaveYearEndResponseDto })
  async applyLeaveCarryover(
    @Body() dto: ApplyLeaveCarryoverDto,
  ): Promise<LeaveYearEndResponseDto> {
    return this.yearEnd.applyCarryover(dto);
  }

  @Post('leave/year-end/:employeeId/reminder')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Ask an employee to use up leave (OWNER/ADMIN only)',
  })
  @ApiResponse({ status: 204 })
  async sendLeaveReminder(
    @Param('employeeId', ResourceIdPipe) employeeId: string,
  ): Promise<void> {
    await this.yearEnd.sendReminder(employeeId);
  }

  @Post('leave/year-end/:employeeId/forfeit')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Strike carried leave with a reason (OWNER/ADMIN only)',
  })
  @ApiResponse({ status: 204 })
  async forfeitLeave(
    @Param('employeeId', ResourceIdPipe) employeeId: string,
    @Body() dto: CreateLeaveForfeitureDto,
  ): Promise<void> {
    await this.yearEnd.forfeit(employeeId, dto);
  }

  @Post('leave/forfeitures/:id/revert')
  @HttpCode(204)
  @ApiOperation({ summary: 'Undo a strike (OWNER/ADMIN only)' })
  @ApiResponse({ status: 204 })
  async revertLeaveForfeiture(
    @Param('id', ResourceIdPipe) id: string,
  ): Promise<void> {
    await this.yearEnd.revertForfeiture(id);
  }
}
