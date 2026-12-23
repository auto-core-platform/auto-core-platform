import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  EmployeeProductivityResponseDto,
  SetEmployeeProductivityDto,
} from './dto/employee-productivity.dto.js';
import { EmployeeProductivityService } from './employee-productivity.service.js';

@ApiTags('employees')
@Controller('employees/:id/productivity')
@UseGuards(PermissionGuard)
export class EmployeeProductivityController {
  constructor(private readonly service: EmployeeProductivityService) {}

  @Get()
  @ApiOkResponse({ type: EmployeeProductivityResponseDto })
  get(@Param('id') id: string) {
    return this.service.get(id);
  }

  @Put()
  @ApiOkResponse({ type: EmployeeProductivityResponseDto })
  set(@Param('id') id: string, @Body() dto: SetEmployeeProductivityDto) {
    return this.service.set(id, dto);
  }
}
