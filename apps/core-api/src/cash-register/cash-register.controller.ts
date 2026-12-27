import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { AustrianRegisterService } from './austria/austrian-register.service.js';
import { RegisterOutageService } from './austria/register-outage.service.js';
import { RegisterExportService } from './austria/register-export.service.js';
import { CashRegisterSiteService } from './cash-register-site.service.js';
import { CashRegisterService } from './cash-register.service.js';
import {
  FinanzOnlineStatusDto,
  FinanzOnlineUserDto,
  RegisterExportQueryDto,
  RegisterReceiptDto,
} from './dto/austrian-register.dto.js';
import { TseTaxReportDto } from './dto/german-register.dto.js';
import { GermanRegisterService } from './germany/german-register.service.js';
import { GermanTaxReportService } from './germany/german-tax-report.service.js';
import {
  CashRegisterDto,
  CreateCashRegisterDto,
  RegisterOutageReportDto,
  RegisterOutageReportResultDto,
  SiteCashRegistersDto,
} from './dto/cash-register.dto.js';

@ApiTags('cash-registers')
@UseGuards(PermissionGuard)
@Controller('sites/:siteId/cash-registers')
export class CashRegisterController {
  constructor(
    private readonly cashRegisters: CashRegisterService,
    private readonly austrian: AustrianRegisterService,
    private readonly archives: RegisterExportService,
    private readonly german: GermanRegisterService,
    private readonly taxReports: GermanTaxReportService,
    private readonly sites: CashRegisterSiteService,
    private readonly outages: RegisterOutageService,
  ) {}

  @Post(':registerId/outage-report')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Austria: report an outage of the signing provider or its end (OWNER/ADMIN)',
  })
  @ApiOkResponse({ type: RegisterOutageReportResultDto })
  reportRegisterOutage(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
    @Body() dto: RegisterOutageReportDto,
  ) {
    return this.outages.report(siteId, registerId, dto);
  }

  @Get()
  @ApiOperation({
    summary: 'List the cash registers of a site (OWNER/ADMIN/ACCOUNTING)',
  })
  @ApiOkResponse({ type: SiteCashRegistersDto })
  listCashRegisters(@Param('siteId') siteId: string) {
    return this.cashRegisters.listForSite(siteId);
  }

  @Post()
  @ApiOperation({ summary: 'Create a cash register for a site (OWNER/ADMIN)' })
  @ApiCreatedResponse({ type: CashRegisterDto })
  createCashRegister(
    @Param('siteId') siteId: string,
    @Body() dto: CreateCashRegisterDto,
  ) {
    return this.cashRegisters.create(siteId, dto);
  }

  @Put('finanzonline')
  @ApiOperation({
    summary:
      'Austria: send the FinanzOnline register user to the provider (OWNER/ADMIN)',
  })
  @ApiOkResponse({ type: FinanzOnlineStatusDto })
  saveFinanzOnlineUser(
    @Param('siteId') siteId: string,
    @Body() dto: FinanzOnlineUserDto,
  ) {
    return this.austrian.saveFinanzOnlineUser(siteId, dto);
  }

  @Get('tax-report')
  @ApiOperation({
    summary:
      'Germany: data for the notification of TSE and registers to the tax office (OWNER/ADMIN)',
  })
  @ApiOkResponse({ type: TseTaxReportDto })
  getTseTaxReport(@Param('siteId') siteId: string) {
    return this.taxReports.forSite(siteId);
  }

  @Post(':registerId/setup')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Set up the register at the signing provider (Austria: with the start receipt check; Germany: TSE and client); safe to repeat (OWNER/ADMIN)',
  })
  @ApiOkResponse({ type: CashRegisterDto })
  async setUpCashRegister(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
  ) {
    const service = await this.byCountry(siteId, registerId);
    return service.setUp(siteId, registerId);
  }

  @Post(':registerId/decommission')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Take a register out of use for good; safe to repeat (OWNER/ADMIN)',
  })
  @ApiOkResponse({ type: CashRegisterDto })
  async decommissionCashRegister(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
  ) {
    const service = await this.byCountry(siteId, registerId);
    return service.decommission(siteId, registerId);
  }

  private async byCountry(siteId: string, registerId: string) {
    const { register } = await this.sites.loadRegister(siteId, registerId);
    return register.country === 'DE' ? this.german : this.austrian;
  }

  @Get(':registerId/receipts')
  @ApiOperation({
    summary:
      'Austria: receipts the provider created for a register (OWNER/ADMIN/ACCOUNTING)',
  })
  @ApiOkResponse({ type: [RegisterReceiptDto] })
  listRegisterReceipts(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
  ) {
    return this.austrian.listReceipts(siteId, registerId);
  }

  @Get(':registerId/data-export')
  @ApiOperation({
    summary:
      'Austria: data log or receipt contents of a period, for an auditor (OWNER/ADMIN/ACCOUNTING)',
  })
  @ApiProduces('application/json')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async downloadRegisterExport(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
    @Query() query: RegisterExportQueryDto,
  ) {
    const file = await this.archives.download(siteId, registerId, query);
    return new StreamableFile(Buffer.from(file.content), {
      type: 'application/json',
      disposition: `attachment; filename="${file.filename}"`,
    });
  }

  @Post(':registerId/receipts/:receiptId/printed')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Austria: record the print of a receipt (OWNER/ADMIN)',
  })
  @ApiOkResponse({ type: RegisterReceiptDto })
  markRegisterReceiptPrinted(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
    @Param('receiptId') receiptId: string,
  ) {
    return this.austrian.markPrinted(siteId, registerId, receiptId);
  }
}
