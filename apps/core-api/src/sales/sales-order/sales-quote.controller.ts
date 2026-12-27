import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  StreamableFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiQuery } from '@nestjs/swagger';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { PurchasePriceInterceptor } from '../../permissions/purchase-price-visibility.js';
import { SalesOrderResponseDto } from './dto/sales-order-response.dto.js';
import {
  ConvertSalesQuoteDto,
  SendSalesQuoteDto,
} from './dto/sales-quote.dto.js';
import { SalesQuoteService } from './sales-quote.service.js';

/** AUT-3370: actions on a sales order that is still a quote. */
@Controller('sales-orders')
@UseGuards(PermissionGuard)
@UseInterceptors(PurchasePriceInterceptor)
export class SalesQuoteController {
  constructor(private readonly quotes: SalesQuoteService) {}

  @Get(':id/quote/pdf')
  @ApiOperation({ summary: 'Quote PDF for the customer' })
  @ApiQuery({ name: 'language', required: false, enum: ['de', 'en'] })
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async getPdf(
    @Param('id', ResourceIdPipe) id: string,
    @Query('language') language?: string,
  ) {
    const { pdf, filename } = await this.quotes.renderPdf(
      id,
      language === 'en' ? 'en' : 'de',
    );
    return new StreamableFile(pdf, {
      type: 'application/pdf',
      disposition: `inline; filename="${filename.replace(/["\r\n]+/g, '_')}"`,
      length: pdf.length,
    });
  }

  @Post(':id/quote/send')
  @HttpCode(200)
  @ApiOperation({ summary: 'E-mail the quote PDF to the customer' })
  @ApiOkResponse({
    schema: {
      type: 'object',
      required: ['recipient'],
      properties: { recipient: { type: 'string' } },
    },
  })
  send(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: SendSalesQuoteDto,
  ) {
    return this.quotes.send(id, dto);
  }

  @Post(':id/quote/convert')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Turn an open quote into an order; lines and prices are kept',
  })
  @ApiOkResponse({ type: SalesOrderResponseDto })
  convert(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: ConvertSalesQuoteDto,
  ) {
    return this.quotes.convert(id, dto);
  }

  @Post(':id/quote/reject')
  @HttpCode(200)
  @ApiOperation({ summary: 'Note that the customer rejected the quote' })
  @ApiOkResponse({ type: SalesOrderResponseDto })
  reject(@Param('id', ResourceIdPipe) id: string) {
    return this.quotes.reject(id);
  }
}
