import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { CashRegisterService } from './cash-register.service.js';
import {
  CashRegisterDto,
  CreateCashRegisterDto,
  SiteCashRegistersDto,
} from './dto/cash-register.dto.js';

@ApiTags('cash-registers')
@UseGuards(PermissionGuard)
@Controller('sites/:siteId/cash-registers')
export class CashRegisterController {
  constructor(private readonly cashRegisters: CashRegisterService) {}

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
}
