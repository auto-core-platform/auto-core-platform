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
import { PermissionGuard } from '../../permissions/permission.guard.js';
import {
  CorrectRegisterPaymentDto,
  OfferRegisterReceiptDto,
  OpenRegisterPaymentDto,
  PayRegisterPaymentDto,
  PrintRegisterReceiptDto,
  ZeroReceiptDto,
  RegisterPaymentDto,
  RegisterPaymentListDto,
  RegisterPaymentOpenedDto,
  RegisterPaymentOptionsDto,
} from './dto/register-payment.dto.js';
import { RegisterPaymentOptionsService } from './register-payment-options.service.js';
import { RegisterPaymentService } from './register-payment.service.js';
import { RegisterReceiptService } from './register-receipt.service.js';

/** AUT-4489, AUT-4499: payments at a German or Austrian register. People only; no MCP tool exists for any of it. */
@ApiTags('register-payments')
@UseGuards(PermissionGuard)
@Controller('sites/:siteId/register-payments')
export class RegisterPaymentController {
  constructor(
    private readonly payments: RegisterPaymentService,
    private readonly choices: RegisterPaymentOptionsService,
    private readonly receipts: RegisterReceiptService,
  ) {}

  @Get('options')
  @ApiOperation({ summary: 'Registers and open invoices of the customer' })
  @ApiOkResponse({ type: RegisterPaymentOptionsDto })
  options(
    @Param('siteId') siteId: string,
    @Query('invoiceId') invoiceId: string,
  ) {
    return this.choices.options(siteId, invoiceId);
  }

  @Get()
  @ApiOperation({ summary: 'Register entries of an invoice' })
  @ApiOkResponse({ type: RegisterPaymentListDto })
  list(@Param('siteId') siteId: string, @Query('invoiceId') invoiceId: string) {
    return this.payments.listForInvoice(siteId, invoiceId);
  }

  @Get(':movementId')
  @ApiOperation({ summary: 'One register entry, for its receipt' })
  @ApiOkResponse({ type: RegisterPaymentDto })
  one(
    @Param('siteId') siteId: string,
    @Param('movementId') movementId: string,
  ) {
    return this.payments.one(siteId, movementId);
  }

  @Post('registers/:registerId')
  @ApiOperation({ summary: 'Start a payment (TSE recording starts)' })
  @ApiOkResponse({ type: RegisterPaymentOpenedDto })
  @HttpCode(HttpStatus.OK)
  open(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
    @Body() dto: OpenRegisterPaymentDto,
  ) {
    return this.payments.open(siteId, registerId, dto);
  }

  @Post('registers/:registerId/zero-receipt')
  @ApiOperation({ summary: 'Austria: sign a receipt with 0.00' })
  @ApiOkResponse({ type: RegisterPaymentDto })
  @HttpCode(HttpStatus.OK)
  zeroReceipt(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
    @Body() dto: ZeroReceiptDto,
  ) {
    return this.payments.zeroReceipt(siteId, registerId, dto.idempotencyKey);
  }

  @Post(':movementId/pay')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Money taken: book and sign' })
  @ApiOkResponse({ type: RegisterPaymentDto })
  pay(
    @Param('siteId') siteId: string,
    @Param('movementId') movementId: string,
    @Body() dto: PayRegisterPaymentDto,
  ) {
    return this.payments.pay(siteId, movementId, dto);
  }

  @Post(':movementId/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Dialog closed without payment' })
  @ApiOkResponse({ type: RegisterPaymentDto })
  cancel(
    @Param('siteId') siteId: string,
    @Param('movementId') movementId: string,
  ) {
    return this.payments.cancel(siteId, movementId);
  }

  @Post(':movementId/correct')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Correct a payment by a counter entry' })
  @ApiOkResponse({ type: RegisterPaymentDto })
  correct(
    @Param('siteId') siteId: string,
    @Param('movementId') movementId: string,
    @Body() dto: CorrectRegisterPaymentDto,
  ) {
    return this.payments.correct(siteId, movementId, dto);
  }

  @Post(':movementId/receipt/print')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Receipt PDF; printed again it says "Kopie"' })
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async print(
    @Param('siteId') siteId: string,
    @Param('movementId') movementId: string,
    @Body() dto: PrintRegisterReceiptDto,
  ): Promise<StreamableFile> {
    const { pdf, fileName } = await this.receipts.print(
      siteId,
      movementId,
      dto.format,
    );
    return new StreamableFile(pdf, {
      type: 'application/pdf',
      disposition: `inline; filename="${fileName}"`,
    });
  }

  @Post(':movementId/receipt/offer')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Electronic receipt, not taken, printer broken' })
  @ApiOkResponse({ type: RegisterPaymentDto })
  offer(
    @Param('siteId') siteId: string,
    @Param('movementId') movementId: string,
    @Body() dto: OfferRegisterReceiptDto,
  ) {
    return this.receipts.offer(siteId, movementId, dto);
  }
}
