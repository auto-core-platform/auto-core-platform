import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import {
  RecapitulativeStatementDto,
  RecapitulativeStatementQueryDto,
} from './recapitulative-statement.dto.js';
import { RecapitulativeStatementService } from './recapitulative-statement.service.js';

@ApiTags('finance')
@UseGuards(PermissionGuard)
@Controller('finance/recapitulative-statement')
export class RecapitulativeStatementController {
  constructor(private readonly statement: RecapitulativeStatementService) {}

  @Get()
  @ApiOkResponse({ type: RecapitulativeStatementDto })
  list(@Query() query: RecapitulativeStatementQueryDto) {
    return this.statement.list(query);
  }
}
