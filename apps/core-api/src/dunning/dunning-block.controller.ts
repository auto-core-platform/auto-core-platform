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
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import {
  DunningBlockStateDto,
  SetDunningBlockDto,
} from './dunning-block.dto.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { DunningBlockService } from './dunning-block.service.js';
import { DunningEnabledGuard } from './dunning.guard.js';

@ApiTags('dunning')
@Controller('dunning')
@UseGuards(DunningEnabledGuard, PermissionGuard)
export class DunningBlockController {
  constructor(private readonly blocks: DunningBlockService) {}

  @Put('customers/:customerId/block')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: DunningBlockStateDto })
  setCustomerBlock(
    @Param('customerId') customerId: string,
    @Body() dto: SetDunningBlockDto,
  ) {
    return this.blocks.setCustomerBlock(customerId, dto);
  }

  @Delete('customers/:customerId/block')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: DunningBlockStateDto })
  clearCustomerBlock(@Param('customerId') customerId: string) {
    return this.blocks.clearCustomerBlock(customerId);
  }

  @Put('invoices/:invoiceId/block')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: DunningBlockStateDto })
  setInvoiceBlock(
    @Param('invoiceId') invoiceId: string,
    @Body() dto: SetDunningBlockDto,
  ) {
    return this.blocks.setInvoiceBlock(invoiceId, dto);
  }

  @Delete('invoices/:invoiceId/block')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: DunningBlockStateDto })
  clearInvoiceBlock(@Param('invoiceId') invoiceId: string) {
    return this.blocks.clearInvoiceBlock(invoiceId);
  }
}
