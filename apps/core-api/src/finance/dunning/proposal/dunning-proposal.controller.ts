import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../../../permissions/permission.guard.js';
import { DunningEnabledGuard } from '../dunning-enabled.guard.js';
import {
  DunningDueSummaryDto,
  DunningProposalDto,
  DunningProposalQueryDto,
} from './dunning-proposal.dto.js';
import { DunningProposalService } from './dunning-proposal.service.js';

@ApiTags('finance-dunning')
@Controller('finance/dunning')
@UseGuards(DunningEnabledGuard, PermissionGuard)
export class DunningProposalController {
  constructor(private readonly proposals: DunningProposalService) {}

  /** Read-only proposal: GET, no state, no audit. */
  @Get('proposal')
  @ApiOkResponse({ type: DunningProposalDto })
  proposal(
    @Query() query: DunningProposalQueryDto,
  ): Promise<DunningProposalDto> {
    return this.proposals.propose(query);
  }

  /** Read-only count of the notices due today, for the accounting dashboard. */
  @Get('due-summary')
  @ApiOkResponse({ type: DunningDueSummaryDto })
  dueSummary(): Promise<DunningDueSummaryDto> {
    return this.proposals.due();
  }
}
