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
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  AssignStaffTaskDto,
  StaffTaskAssigneesQueryDto,
  CreateStaffTaskDto,
  MyStaffTasksResponseDto,
  StaffTaskAssigneesResponseDto,
  StaffTaskLinkQueryDto,
  StaffTaskListResponseDto,
  StaffTaskNoticeResponseDto,
  StaffTaskResponseDto,
  StaffTaskResultDto,
} from './staff-task.dto.js';
import { StaffTaskService } from './staff-task.service.js';

@ApiTags('Tasks')
@Controller('tasks')
@UseGuards(PermissionGuard)
export class StaffTaskController {
  constructor(private readonly tasks: StaffTaskService) {}

  @Get('mine')
  @ApiOkResponse({ type: MyStaffTasksResponseDto })
  mine() {
    return this.tasks.mine();
  }

  @Get('assignees')
  @ApiOkResponse({ type: StaffTaskAssigneesResponseDto })
  assignees(@Query() query: StaffTaskAssigneesQueryDto) {
    return this.tasks.assignees(query.task_id);
  }

  @Get('notices')
  @ApiOkResponse({ type: StaffTaskNoticeResponseDto })
  notices() {
    return this.tasks.notices();
  }

  @Post('notices/read')
  @HttpCode(200)
  @ApiOkResponse({ type: StaffTaskNoticeResponseDto })
  markNoticesRead() {
    return this.tasks.markNoticesRead();
  }

  @Get()
  @ApiOkResponse({ type: StaffTaskListResponseDto })
  listForRecord(@Query() query: StaffTaskLinkQueryDto) {
    return this.tasks.listForRecord(query);
  }

  @Post()
  @ApiCreatedResponse({ type: StaffTaskResponseDto })
  create(@Body() body: CreateStaffTaskDto) {
    return this.tasks.create(body);
  }

  @Post(':id/take')
  @HttpCode(200)
  @ApiOkResponse({ type: StaffTaskResponseDto })
  take(@Param('id', ResourceIdPipe) id: string) {
    return this.tasks.take(id);
  }

  @Post(':id/result')
  @HttpCode(200)
  @ApiOkResponse({ type: StaffTaskResponseDto })
  recordResult(
    @Param('id', ResourceIdPipe) id: string,
    @Body() body: StaffTaskResultDto,
  ) {
    return this.tasks.recordResult(id, body);
  }

  @Post(':id/assign')
  @HttpCode(200)
  @ApiOkResponse({ type: StaffTaskResponseDto })
  assign(
    @Param('id', ResourceIdPipe) id: string,
    @Body() body: AssignStaffTaskDto,
  ) {
    return this.tasks.assign(id, body);
  }
}
