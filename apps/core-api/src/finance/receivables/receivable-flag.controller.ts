import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiNoContentResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { SetReceivableFlagDto } from './receivable-flag.dto.js';
import { ReceivableFlagService } from './receivable-flag.service.js';
import { ReceivableFlagDto } from './receivables.dto.js';

/** AUT-4209: no dunning guard, the mark is bookkeeping and works with dunning switched off. */
@ApiTags('finance')
@UseGuards(PermissionGuard)
@Controller('finance/receivables/:invoiceId/flag')
export class ReceivableFlagController {
  constructor(private readonly flags: ReceivableFlagService) {}

  @Put()
  @ApiOkResponse({ type: ReceivableFlagDto })
  set(
    @Param('invoiceId') invoiceId: string,
    @Body() dto: SetReceivableFlagDto,
  ) {
    return this.flags.set(invoiceId, dto);
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  clear(@Param('invoiceId') invoiceId: string): Promise<void> {
    return this.flags.clear(invoiceId);
  }
}
