import { Controller, Get, Param, Query, Res, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { ResourceIdPipe } from '../../../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../../../permissions/permission.guard.js';
import {
  CustomerStatementListDto,
  CustomerStatementQueryDto,
} from './customer-statement.dto.js';
import { CustomerStatementService } from './customer-statement.service.js';

/** AUT-4210: account statement of one customer. Download only; nothing is sent. */
@ApiTags('finance')
@UseGuards(PermissionGuard)
@Controller('finance/receivables/customers/:customerId')
export class CustomerStatementController {
  constructor(private readonly statements: CustomerStatementService) {}

  @Get('statements')
  @ApiOkResponse({ type: CustomerStatementListDto })
  list(@Param('customerId', ResourceIdPipe) customerId: string) {
    return this.statements.list(customerId);
  }

  @Get('statement.pdf')
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async download(
    @Param('customerId', ResourceIdPipe) customerId: string,
    @Query() query: CustomerStatementQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    const { filename, pdf } = await this.statements.render(
      customerId,
      query.legalEntityId,
    );
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'Content-Length': pdf.length.toString(),
    });
    res.end(pdf);
  }
}
