import { Body, Controller, Param, Post } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  AddWorkshopTaskPackageDto,
  AddWorkshopTaskPackageResponseDto,
} from '../workshop/dto/add-workshop-task-package.dto.js';
import { WorkshopPackageLineService } from '../workshop/workshop-package-line.service.js';

@ApiTags('Workshop')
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
