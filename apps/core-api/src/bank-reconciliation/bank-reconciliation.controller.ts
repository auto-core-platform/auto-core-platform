import {
  Body,
  Controller,
  Get,
  StreamableFile,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  Delete,
  Patch,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiOkResponse,
  ApiProduces,
  ApiTags,
  ApiNoContentResponse,
} from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  BankImportAccountsResponseDto,
  BankStatementImportResponseDto,
  BankTransactionFilterQueryDto,
  BankTransactionSummaryDto,
  ListBankStatementImportsQueryDto,
  ListBankStatementImportsResponseDto,
  ListBankTransactionsQueryDto,
  ListBankTransactionsResponseDto,
} from './bank-reconciliation.dto.js';
import {
  BankExportBatchDto,
  BankFollowUpHandledDto,
  CreateBankExportDto,
  HandleBankFollowUpDto,
  ListBankExportBatchesResponseDto,
  ListBankExportsQueryDto,
} from './bank-export.dto.js';
import { BankExportService } from './bank-export.service.js';
import { BankFollowUpService } from './bank-follow-up.service.js';
import { BankAllocationService } from './bank-allocation.service.js';
import {
  BankCollectiveOptionsDto,
  BankCollectiveOptionsQueryDto,
  ConfirmBankCollectiveDto,
} from './bank-collective.dto.js';
import {
  BankCandidatesDto,
  BankCandidatesQueryDto,
  BankMatchOverviewDto,
  BankReturnSuggestionsDto,
  BankSuggestionsDto,
  BankTransactionActionDto,
  ConfirmBankReturnDto,
  ConfirmBankTransactionDto,
  FileBankLegacyItemDto,
  IgnoreBankTransactionDto,
  LinkBankPaymentDto,
  BankCustomerOrdersDto,
  BankDownPaymentDto,
  BankIgnoreRulesDto,
  FileBankCustomerCreditDto,
  FileBankSupplierBonusDocumentDto,
  FileBankSupplierBonusDto,
  UpdateBankIgnoreRuleDto,
  UndoBankTransactionDto,
} from './bank-matching.dto.js';
import { DryRunRefused } from '../dry-run/dry-run.decorators.js';
import { BankDownPaymentService } from './bank-down-payment.service.js';
import { BankIgnoreRulesService } from './bank-ignore-rules.service.js';
import { BankSupplierBonusService } from './bank-supplier-bonus.service.js';
import { PurchaseInvoiceDocumentUploadInterceptor } from '../purchase/purchase-invoice-document-upload.interceptor.js';
import { PURCHASE_DOCUMENT_MAX_BYTES } from '../purchase/purchase-invoice-document.helpers.js';
import { BankCandidatesService } from './bank-candidates.service.js';
import { BankSuggestionsService } from './bank-suggestions.service.js';
import { BankReturnSuggestionsService } from './bank-return-suggestions.service.js';
import { BankMatchOverviewService } from './bank-match-overview.service.js';
import { BankImportHistoryService } from './bank-import-history.service.js';
import { BankReconciliationEnabledGuard } from './bank-reconciliation.guard.js';
import { BankReconciliationService } from './bank-reconciliation.service.js';

const MAX_STATEMENT_UPLOAD_BYTES = 10 * 1024 * 1024;

@ApiTags('bank-reconciliation')
@Controller('bank-reconciliation')
// PermissionGuard first: the role check of the flag guard accepts its custom-role grant (AUT-4919).
@UseGuards(PermissionGuard, BankReconciliationEnabledGuard)
export class BankReconciliationController {
  constructor(
    private readonly bankReconciliation: BankReconciliationService,
    private readonly suggestions: BankSuggestionsService,
    private readonly returnSuggestions: BankReturnSuggestionsService,
    private readonly allocations: BankAllocationService,
    private readonly candidates: BankCandidatesService,
    private readonly importHistory: BankImportHistoryService,
    private readonly exportService: BankExportService,
    private readonly followUp: BankFollowUpService,
    private readonly overview: BankMatchOverviewService,
    private readonly downPayment: BankDownPaymentService,
    private readonly supplierBonus: BankSupplierBonusService,
    private readonly ignoreRules: BankIgnoreRulesService,
  ) {}

  @Get('transactions/:id/suggestions')
  @ApiOkResponse({ type: BankSuggestionsDto })
  listSuggestions(@Param('id') id: string): Promise<BankSuggestionsDto> {
    return this.suggestions.list(id);
  }

  @Get('transactions/:id/return-suggestions')
  @ApiOkResponse({ type: BankReturnSuggestionsDto })
  listReturnSuggestions(
    @Param('id') id: string,
  ): Promise<BankReturnSuggestionsDto> {
    return this.returnSuggestions.list(id);
  }

  @Post('transactions/:id/confirm-return')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: BankTransactionActionDto })
  confirmReturn(@Param('id') id: string, @Body() dto: ConfirmBankReturnDto) {
    return this.allocations.confirmReturn(id, dto);
  }

  @Get('transactions/:id/candidates')
  @ApiOkResponse({ type: BankCandidatesDto })
  searchCandidates(
    @Param('id') id: string,
    @Query() query: BankCandidatesQueryDto,
  ): Promise<BankCandidatesDto> {
    return this.candidates.search(id, query.q ?? '');
  }

  @Post('transactions/:id/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: BankTransactionActionDto })
  confirm(@Param('id') id: string, @Body() dto: ConfirmBankTransactionDto) {
    return this.allocations.confirm(id, dto);
  }

  @Get('transactions/:id/collective')
  @ApiOkResponse({ type: BankCollectiveOptionsDto })
  collectiveOptions(
    @Param('id') id: string,
    @Query() query: BankCollectiveOptionsQueryDto,
  ): Promise<BankCollectiveOptionsDto> {
    return this.allocations.collectiveOptions(id, query.vendorId);
  }

  @Post('transactions/:id/confirm-collective')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: BankTransactionActionDto })
  confirmCollective(
    @Param('id') id: string,
    @Body() dto: ConfirmBankCollectiveDto,
  ) {
    return this.allocations.confirmCollective(id, dto);
  }

  @Post('transactions/:id/link-payment')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: BankTransactionActionDto })
  linkPayment(@Param('id') id: string, @Body() dto: LinkBankPaymentDto) {
    return this.allocations.link(id, dto);
  }

  @Post('transactions/:id/undo')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: BankTransactionActionDto })
  undo(@Param('id') id: string, @Body() dto: UndoBankTransactionDto) {
    return this.allocations.undo(id, dto);
  }

  @Post('transactions/:id/ignore')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: BankTransactionActionDto })
  ignore(@Param('id') id: string, @Body() dto: IgnoreBankTransactionDto) {
    return this.allocations.ignore(id, dto);
  }

  @Post('transactions/:id/customer-credit')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: BankTransactionActionDto })
  fileCustomerCredit(
    @Param('id') id: string,
    @Body() dto: FileBankCustomerCreditDto,
  ) {
    return this.allocations.fileCustomerCredit(id, dto);
  }

  @Post('transactions/:id/down-payment')
  @HttpCode(HttpStatus.OK)
  @DryRunRefused()
  @ApiOkResponse({ type: BankTransactionActionDto })
  bookDownPayment(@Param('id') id: string, @Body() dto: BankDownPaymentDto) {
    return this.downPayment.createAndAllocate(id, dto);
  }

  @Get('customers/:customerId/orders')
  @ApiOkResponse({ type: BankCustomerOrdersDto })
  listCustomerOrders(
    @Param('customerId') customerId: string,
  ): Promise<BankCustomerOrdersDto> {
    return this.downPayment.customerOrders(customerId);
  }

  @Post('transactions/:id/supplier-bonus')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: BankTransactionActionDto })
  fileSupplierBonus(
    @Param('id') id: string,
    @Body() dto: FileBankSupplierBonusDto,
  ) {
    return this.allocations.fileSupplierBonus(id, dto);
  }

  @Post('transactions/:id/supplier-bonus-document')
  @HttpCode(HttpStatus.OK)
  @DryRunRefused()
  @UseInterceptors(
    PurchaseInvoiceDocumentUploadInterceptor,
    FileInterceptor('file', {
      limits: { fileSize: PURCHASE_DOCUMENT_MAX_BYTES },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: FileBankSupplierBonusDocumentDto })
  @ApiOkResponse({ type: BankTransactionActionDto })
  fileSupplierBonusDocument(
    @Param('id') id: string,
    @Body() dto: FileBankSupplierBonusDocumentDto,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return this.supplierBonus.fileFromDocument(id, dto, file);
  }

  @Get('ignore-rules')
  @ApiOkResponse({ type: BankIgnoreRulesDto })
  listIgnoreRules(): Promise<BankIgnoreRulesDto> {
    return this.ignoreRules.list();
  }

  @Patch('ignore-rules/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  updateIgnoreRule(
    @Param('id') id: string,
    @Body() dto: UpdateBankIgnoreRuleDto,
  ): Promise<void> {
    return this.ignoreRules.update(id, dto);
  }

  @Delete('ignore-rules/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  deleteIgnoreRule(@Param('id') id: string): Promise<void> {
    return this.ignoreRules.remove(id);
  }

  @Post('transactions/:id/file-legacy')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: BankTransactionActionDto })
  fileLegacy(@Param('id') id: string, @Body() dto: FileBankLegacyItemDto) {
    return this.allocations.fileLegacy(id, dto);
  }

  @Post('transactions/:id/accounting-handled')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: BankFollowUpHandledDto })
  markHandled(@Param('id') id: string, @Body() dto: HandleBankFollowUpDto) {
    return this.followUp.markHandled(id, dto.note);
  }

  @Post('exports')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: BankExportBatchDto })
  createExport(@Body() dto: CreateBankExportDto): Promise<BankExportBatchDto> {
    return this.exportService.createBatch(dto.legal_entity_id);
  }

  @Get('exports')
  @ApiOkResponse({ type: ListBankExportBatchesResponseDto })
  listExports(
    @Query() query: ListBankExportsQueryDto,
  ): Promise<ListBankExportBatchesResponseDto> {
    return this.exportService.listBatches(
      query.legal_entity_id,
      query.cursor,
      query.limit,
    );
  }

  @Get('exports/:id/download')
  @ApiProduces('text/csv')
  async downloadExport(@Param('id') id: string): Promise<StreamableFile> {
    const file = await this.exportService.download(id);
    return new StreamableFile(Buffer.from(file.content, 'utf8'), {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="${file.fileName}"`,
    });
  }

  @Post('imports')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_STATEMENT_UPLOAD_BYTES },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  @ApiOkResponse({ type: BankStatementImportResponseDto })
  importStatement(
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<BankStatementImportResponseDto> {
    return this.bankReconciliation.importStatement(file);
  }

  @Get('transactions/summary')
  @ApiOkResponse({ type: BankTransactionSummaryDto })
  transactionSummary(
    @Query() query: BankTransactionFilterQueryDto,
  ): Promise<BankTransactionSummaryDto> {
    return this.bankReconciliation.transactionSummary(query);
  }

  @Get('transactions/match-overview')
  @ApiOkResponse({ type: BankMatchOverviewDto })
  matchOverview(
    @Query() query: BankTransactionFilterQueryDto,
  ): Promise<BankMatchOverviewDto> {
    return this.overview.overview(query);
  }

  @Get('transactions')
  @ApiOkResponse({ type: ListBankTransactionsResponseDto })
  listTransactions(
    @Query() query: ListBankTransactionsQueryDto,
  ): Promise<ListBankTransactionsResponseDto> {
    return this.bankReconciliation.listTransactions(query);
  }

  @Get('imports')
  @ApiOkResponse({ type: ListBankStatementImportsResponseDto })
  listImports(
    @Query() query: ListBankStatementImportsQueryDto,
  ): Promise<ListBankStatementImportsResponseDto> {
    return this.importHistory.listImports(query);
  }

  @Get('imports/accounts')
  @ApiOkResponse({ type: BankImportAccountsResponseDto })
  listImportAccounts(): Promise<BankImportAccountsResponseDto> {
    return this.importHistory.listAccounts();
  }
}
