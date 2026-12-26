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
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { PURCHASE_DOCUMENT_MAX_BYTES } from '../../purchase/purchase-invoice-document.helpers.js';
import { PurchaseInvoiceDocumentUploadInterceptor } from '../../purchase/purchase-invoice-document-upload.interceptor.js';
import { CashBookService } from './cash-book.service.js';
import {
  CashBookDto,
  CashExpenseBookingDto,
  CashExpenseUploadDto,
  CashMovementResultDto,
  CashOtherIncomeDto,
  CashPrivateMovementDto,
  CashTransferDto,
  OldDocumentCheckDto,
  OldDocumentQueryDto,
  OldPaymentDto,
  OldPayoutDto,
  SafeBankDepositDto,
  SafeCountDto,
} from './cash-movement.dto.js';
import { CashMovementService } from './cash-movement.service.js';
import { OldDocumentService } from './old-document.service.js';

/** AUT-4490: cash movements, the safe and old-system documents. People only; no MCP tool exists. */
@ApiTags('cash-book')
@UseGuards(PermissionGuard)
@Controller('sites/:siteId/cash-book')
export class CashMovementController {
  constructor(
    private readonly book: CashBookService,
    private readonly movements: CashMovementService,
    private readonly oldDocuments: OldDocumentService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Expected cash, safe and latest entries' })
  @ApiQuery({ name: 'registerId', required: false })
  @ApiOkResponse({ type: CashBookDto })
  overview(
    @Param('siteId') siteId: string,
    @Query('registerId') registerId?: string,
  ) {
    return this.book.overview(siteId, registerId);
  }

  @Post('registers/:registerId/transfers')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Change money, bank, safe or another till (Geldtransit)',
  })
  @ApiOkResponse({ type: CashMovementResultDto })
  transfer(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
    @Body() dto: CashTransferDto,
  ) {
    return this.movements.transfer(siteId, registerId, dto);
  }

  @Post('registers/:registerId/expenses')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(
    PurchaseInvoiceDocumentUploadInterceptor,
    FileInterceptor('voucher', {
      limits: { fileSize: PURCHASE_DOCUMENT_MAX_BYTES, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: CashExpenseUploadDto })
  @ApiOperation({ summary: 'Small expense with its voucher as file' })
  @ApiOkResponse({ type: CashMovementResultDto })
  expense(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
    @Body() dto: CashExpenseBookingDto,
    @UploadedFile() voucher?: { originalname?: string; buffer?: Buffer },
  ) {
    return this.movements.expense(siteId, registerId, dto, voucher);
  }

  @Post('registers/:registerId/other-income')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Other money in' })
  @ApiOkResponse({ type: CashMovementResultDto })
  otherIncome(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
    @Body() dto: CashOtherIncomeDto,
  ) {
    return this.movements.otherIncome(siteId, registerId, dto);
  }

  @Post('registers/:registerId/private-movements')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Private deposit or withdrawal' })
  @ApiOkResponse({ type: CashMovementResultDto })
  privateMovement(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
    @Body() dto: CashPrivateMovementDto,
  ) {
    return this.movements.privateMovement(siteId, registerId, dto);
  }

  @Post('registers/:registerId/old-payments')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Take the payment of an old-system invoice' })
  @ApiOkResponse({ type: CashMovementResultDto })
  oldPayment(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
    @Body() dto: OldPaymentDto,
  ) {
    return this.oldDocuments.payment(siteId, registerId, dto);
  }

  @Post('registers/:registerId/old-payouts')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Pay out for an old-system invoice' })
  @ApiOkResponse({ type: CashMovementResultDto })
  oldPayout(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
    @Body() dto: OldPayoutDto,
  ) {
    return this.oldDocuments.payout(siteId, registerId, dto);
  }

  @Get('old-documents')
  @ApiOperation({ summary: 'Was this old number already paid?' })
  @ApiOkResponse({ type: OldDocumentCheckDto })
  checkOldDocument(
    @Param('siteId') siteId: string,
    @Query() query: OldDocumentQueryDto,
  ) {
    return this.oldDocuments.check(siteId, query.kind, query.number);
  }

  @Post('safe/bank-deposits')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Safe to bank (cash book only, not signed)' })
  safeToBank(@Param('siteId') siteId: string, @Body() dto: SafeBankDepositDto) {
    return this.movements.safeToBank(siteId, dto);
  }

  @Post('safe/counts')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Count the safe; a difference needs a note' })
  countSafe(@Param('siteId') siteId: string, @Body() dto: SafeCountDto) {
    return this.movements.countSafe(siteId, dto);
  }

  @Get('movements/:movementId/voucher')
  @ApiOperation({ summary: 'Voucher of an expense' })
  @ApiProduces('application/pdf', 'image/jpeg', 'image/png')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async voucher(
    @Param('siteId') siteId: string,
    @Param('movementId') movementId: string,
  ): Promise<StreamableFile> {
    const file = await this.movements.voucher(siteId, movementId);
    return new StreamableFile(file.stream, {
      type: file.contentType,
      disposition: `inline; filename="${file.fileName}"`,
    });
  }
}
