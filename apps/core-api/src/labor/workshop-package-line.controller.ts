import { Body, Controller, Param, Post, UseGuards } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  AddWorkshopTaskPackageDto,
  AddWorkshopTaskPackageResponseDto,
} from '../workshop/dto/add-workshop-task-package.dto.js';
import { WorkshopPackageLineService } from '../workshop/workshop-package-line.service.js';

@ApiTags('Workshop')
@UseGuards(PermissionGuard)
@Controller('workshop')
export class WorkshopPackageLineController {
  constructor(private readonly packageLines: WorkshopPackageLineService) {}

  @Post('orders/:id/tasks/:taskId/package-lines')
  @ApiOperation({
    operationId: 'WorkshopController_addTaskPackage',
    summary: 'Add the lines of a labor package to a task',
  })
  @ApiCreatedResponse({ type: AddWorkshopTaskPackageResponseDto })
  @ApiConflictResponse({ description: 'Order cannot be edited' })
  addTaskPackage(
    @Param('id') orderId: string,
    @Param('taskId') taskId: string,
    @Body() dto: AddWorkshopTaskPackageDto,
  ) {
    return this.packageLines.addPackage(orderId, taskId, dto.packageId);
  }
}
