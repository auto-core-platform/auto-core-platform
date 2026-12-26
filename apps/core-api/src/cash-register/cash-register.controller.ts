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
import { RegisterExportService } from './austria/register-export.service.js';
import { CashRegisterService } from './cash-register.service.js';
import {
  FinanzOnlineStatusDto,
  FinanzOnlineUserDto,
  RegisterExportQueryDto,
  RegisterReceiptDto,
} from './dto/austrian-register.dto.js';
import {
  CashRegisterDto,
  CreateCashRegisterDto,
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
  ) {}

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

  @Post(':registerId/setup')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Austria: set up the register at the provider and check the start receipt; safe to repeat (OWNER/ADMIN)',
  })
  @ApiOkResponse({ type: CashRegisterDto })
  setUpCashRegister(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
  ) {
    return this.austrian.setUp(siteId, registerId);
  }

  @Post(':registerId/decommission')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Austria: take a register out of use for good (OWNER/ADMIN)',
  })
  @ApiOkResponse({ type: CashRegisterDto })
  decommissionCashRegister(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
  ) {
    return this.austrian.decommission(siteId, registerId);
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
