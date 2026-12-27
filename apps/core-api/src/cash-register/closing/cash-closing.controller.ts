import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { TypstRenderer } from '../../pdf-typst/typst-renderer.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { CashMovementResultDto } from '../movements/cash-movement.dto.js';
import {
  buildClosingDocument,
  buildReportDocument,
} from './cash-closing.document.js';
import {
  CashClosingDto,
  CashClosingListDto,
  CashClosingListQueryDto,
  CashReportDto,
  CloseCashDayDto,
  CorrectPaymentMethodDto,
  ExplainTerminalDifferenceDto,
} from './cash-closing.dto.js';
import { CashClosingService } from './cash-closing.service.js';
import { PaymentMethodCorrectionService } from './payment-method-correction.service.js';

function pdfFile(pdf: Buffer, fileName: string) {
  return new StreamableFile(pdf, {
    type: 'application/pdf',
    disposition: `inline; filename="${fileName}"`,
  });
}

/** AUT-4491: count the till and close the day. People only; no MCP tool exists. */
@ApiTags('cash-closing')
@UseGuards(PermissionGuard)
@Controller('sites/:siteId/cash-book')
export class CashClosingController {
  constructor(
    private readonly closings: CashClosingService,
    private readonly methods: PaymentMethodCorrectionService,
    private readonly typst: TypstRenderer,
  ) {}

  @Get('registers/:registerId/report')
  @ApiOperation({ summary: 'Intermediate report; changes nothing' })
  @ApiOkResponse({ type: CashReportDto })
  report(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
  ) {
    return this.closings.report(siteId, registerId);
  }

  @Get('registers/:registerId/report/pdf')
  @ApiOperation({ summary: 'Intermediate report to print' })
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async reportPdf(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
  ): Promise<StreamableFile> {
    const report = await this.closings.report(siteId, registerId);
    const { tenantId, name } = await this.closings.registerOf(
      siteId,
      registerId,
    );
    const pdf = await this.typst.render({
      tenantId,
      ...buildReportDocument(tenantId, name, report, new Date()),
    });
    return pdfFile(pdf, 'Zwischenbericht.pdf');
  }

  @Post('registers/:registerId/count')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Start the count: the register is locked' })
  @ApiOkResponse({ type: CashReportDto })
  startCount(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
  ) {
    return this.closings.start(siteId, registerId);
  }

  @Post('registers/:registerId/count/cancel')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Leave the count; nothing is stored' })
  cancelCount(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
  ) {
    return this.closings.cancel(siteId, registerId);
  }

  @Post('registers/:registerId/closings')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Close the day' })
  @ApiOkResponse({ type: CashClosingDto })
  close(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
    @Body() dto: CloseCashDayDto,
  ) {
    return this.closings.close(siteId, registerId, dto);
  }

  @Get('registers/:registerId/closings')
  @ApiOperation({ summary: 'Closed days' })
  @ApiOkResponse({ type: CashClosingListDto })
  list(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
    @Query() query: CashClosingListQueryDto,
  ) {
    return this.closings.list(siteId, registerId, query.cursor);
  }

  @Get('registers/:registerId/closings/:closingId/pdf')
  @ApiOperation({ summary: 'Closing report to print' })
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async closingPdf(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
    @Param('closingId') closingId: string,
  ): Promise<StreamableFile> {
    const { actor, register, dto } = await this.closings.one(
      siteId,
      registerId,
      closingId,
    );
    const pdf = await this.typst.render({
      tenantId: actor.tenantId,
      ...buildClosingDocument(actor.tenantId, register.name, dto),
    });
    return pdfFile(pdf, `Kassenabschluss-${dto.number}.pdf`);
  }

  @Post('registers/:registerId/closings/:closingId/terminal-explanation')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Explain a card terminal difference' })
  @ApiOkResponse({ type: CashClosingDto })
  explainTerminal(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
    @Param('closingId') closingId: string,
    @Body() dto: ExplainTerminalDifferenceDto,
  ) {
    return this.closings.explainTerminal(siteId, registerId, closingId, dto);
  }

  @Post('movements/:movementId/payment-method')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Payment was booked with the wrong payment kind' })
  @ApiOkResponse({ type: CashMovementResultDto })
  correctMethod(
    @Param('siteId') siteId: string,
    @Param('movementId') movementId: string,
    @Body() dto: CorrectPaymentMethodDto,
  ) {
    return this.methods.correct(siteId, movementId, dto);
  }
}
