import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { AgentActionLogSubjectService } from './agent-action-log-subject.service.js';
import { AgentActionLogAuthorization } from './agent-action-log.authorization.js';
import { AgentActionLogService } from './agent-action-log.service.js';
import {
  AgentActionLogListResponseDto,
  AgentActionTraceDetailResponseDto,
  QueryAgentActionsDto,
} from './dto/index.js';

@ApiTags('Agent Actions')
@UseGuards(PermissionGuard)
@Controller('agent-actions')
export class AgentActionLogController {
  constructor(
    private readonly agentActionLogService: AgentActionLogService,
    private readonly authorization: AgentActionLogAuthorization,
    private readonly subjects: AgentActionLogSubjectService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'List agent action logs (OWNER/ADMIN)',
    description:
      'Returns cursor-paginated agent action log rows for the authenticated tenant.',
  })
  @ApiOkResponse({ type: AgentActionLogListResponseDto })
  async findAll(
    @Query() query: QueryAgentActionsDto,
  ): Promise<AgentActionLogListResponseDto> {
    this.authorization.assertSupervisorOrAdmin();
    const page = await this.agentActionLogService.findAll(query);
    return { ...page, data: await this.subjects.attach(page.data) };
  }

  @Get(':traceId')
  @ApiOperation({
    summary: 'Get agent action trace detail (OWNER/ADMIN)',
    description:
      'Returns all log rows for a trace ID plus audit entries correlated on the same trace.',
  })
  @ApiOkResponse({ type: AgentActionTraceDetailResponseDto })
  findByTraceId(
    @Param('traceId') traceId: string,
  ): Promise<AgentActionTraceDetailResponseDto> {
    this.authorization.assertSupervisorOrAdmin();
    return this.agentActionLogService.findByTraceId(traceId);
  }
}
