import {
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { WorkshopResumeWaitingTasksResponseDto } from './dto/workshop-waiting-tasks.dto.js';
import { WorkshopWaitingTasksService } from './workshop-waiting-tasks.service.js';

@ApiTags('Workshop')
@UseGuards(PermissionGuard)
@Controller('workshop')
export class WorkshopWaitingTasksController {
  constructor(private readonly waitingTasks: WorkshopWaitingTasksService) {}

  /** Advisor action "Resume waiting tasks" (AUT-355, ADR-0025 §9). Approval does not resume tasks by itself. */
  @Post('orders/:id/tasks/resume-waiting')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: WorkshopResumeWaitingTasksResponseDto })
  resumeWaitingTasks(@Param('id', ResourceIdPipe) id: string) {
    return this.waitingTasks.resumeWaitingTasks(id);
  }
}
