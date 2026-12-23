import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { AgentProposalAuthorization } from '../agent-proposal/agent-proposal.authorization.js';
import { AgentSupervisionTriageService } from './agent-supervision-triage.service.js';
import {
  AgentSupervisionTriageListResponseDto,
  MarkSupervisionTriageSeenDto,
  QueryAgentSupervisionTriageDto,
} from './dto/agent-supervision-triage.dto.js';

@ApiTags('Agent Supervision')
@Controller('agent-supervision')
export class AgentSupervisionController {
  constructor(
    private readonly triageService: AgentSupervisionTriageService,
    private readonly authorization: AgentProposalAuthorization,
  ) {}

  @Get('triage')
  @ApiOperation({
    summary: 'Deterministic read-only supervision triage inbox',
    description:
      'Merges pending agent proposals, customer-waiting workshop work, and overdue loaners for authorized sites.',
  })
  @ApiOkResponse({ type: AgentSupervisionTriageListResponseDto })
  listTriage(
    @Query() query: QueryAgentSupervisionTriageDto,
  ): Promise<AgentSupervisionTriageListResponseDto> {
    this.authorization.assertSupervisor();
    return this.triageService.listTriage(query);
  }

  @Post('triage/seen')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Mark a triage hint as seen (hides it for the team)',
  })
  @ApiNoContentResponse()
  markTriageSeen(@Body() dto: MarkSupervisionTriageSeenDto): Promise<void> {
    this.authorization.assertSupervisor();
    return this.triageService.markSeen(dto);
  }
}
