import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { IntakeDayResponseDto } from './dto/workshop-intake-day.dto.js';
import {
  PlannerSearchQueryDto,
  PlannerSearchResponseDto,
} from './dto/workshop-planner-search.dto.js';
import {
  PlannerSlotsQueryDto,
  PlannerSlotsResponseDto,
} from './dto/workshop-planner-slots.dto.js';
import {
  PlannerGridQueryDto,
  PlannerGridResponseDto,
  PlannerQueryDto,
} from './dto/workshop-planner.dto.js';
import { WorkshopPlannerService } from './workshop-planner.service.js';

@ApiTags('Workshop')
@UseGuards(PermissionGuard)
@Controller('workshop/planner')
export class WorkshopPlannerController {
  constructor(private readonly plannerService: WorkshopPlannerService) {}

  @Get()
  @ApiOperation({ operationId: 'WorkshopController_getPlanner' })
  @ApiOkResponse({ type: PlannerGridResponseDto })
  getPlanner(@Query() query: PlannerGridQueryDto) {
    return this.plannerService.getPlanner(query);
  }

  @Get('intake-day')
  @ApiOperation({ operationId: 'WorkshopPlannerController_getIntakeDay' })
  @ApiOkResponse({ type: IntakeDayResponseDto })
  getIntakeDay(@Query() query: PlannerQueryDto) {
    return this.plannerService.getIntakeDay(query);
  }

  @Get('search')
  @ApiOperation({ operationId: 'WorkshopPlannerController_search' })
  @ApiOkResponse({ type: PlannerSearchResponseDto })
  search(@Query() query: PlannerSearchQueryDto) {
    return this.plannerService.search(query);
  }

  @Get('slots')
  @ApiOperation({ operationId: 'WorkshopPlannerController_listNextSlots' })
  @ApiOkResponse({ type: PlannerSlotsResponseDto })
  listNextSlots(@Query() query: PlannerSlotsQueryDto) {
    return this.plannerService.findNextSlots(query);
  }
}
