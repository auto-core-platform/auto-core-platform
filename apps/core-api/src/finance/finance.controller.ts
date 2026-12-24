import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { FinanceService } from './finance.service.js';
import { RevenueStatementService } from './revenue-statement.service.js';
import {
  RevenueStatementDto,
  RevenueStatementQueryDto,
} from './dto/revenue-statement.dto.js';
import { CostBearerPayerService } from './cost-bearer-payer.service.js';
import {
  CostBearerPayerResponseDto,
  UpsertCostBearerPayerDto,
} from './dto/cost-bearer-payer.dto.js';
import { FinanceSettingsQueryDto } from './dto/finance-settings-query.dto.js';
import { UpdateFinanceSettingsDto } from './dto/update-finance-settings.dto.js';
import {
  AdvanceLockDateDto,
  LockDateResponseDto,
} from './dto/advance-lock-date.dto.js';
import { CreateRevenueGroupDto } from './dto/create-revenue-group.dto.js';
import { UpdateRevenueGroupDto } from './dto/update-revenue-group.dto.js';
import {
  FinanceSettingsResponseDto,
  RevenueGroupCreatedResponseDto,
  RevenueGroupResponseDto,
  RevenueGroupTaxRatesResponseDto,
} from './dto/finance-response.dto.js';

@UseGuards(PermissionGuard)
@Controller('finance')
export class FinanceController {
  constructor(
    private readonly financeService: FinanceService,
    private readonly costBearerPayers: CostBearerPayerService,
    private readonly revenueStatements: RevenueStatementService,
  ) {}

  @Get('revenue-report')
  @ApiOkResponse({ type: RevenueStatementDto })
  getRevenueStatement(@Query() query: RevenueStatementQueryDto) {
    return this.revenueStatements.getStatement(query);
  }

  @Get('settings')
  @ApiOkResponse({ type: FinanceSettingsResponseDto })
  getSettings(@Query() query: FinanceSettingsQueryDto) {
    return this.financeService.getSettings(query.legal_entity_id);
  }

  @Patch('settings')
  @ApiOkResponse({ type: FinanceSettingsResponseDto })
  updateSettings(
    @Body() data: UpdateFinanceSettingsDto,
    @Query() query: FinanceSettingsQueryDto,
  ) {
    return this.financeService.updateSettings(data, query.legal_entity_id);
  }

  @Patch('settings/lock-date')
  @ApiOkResponse({ type: LockDateResponseDto })
  advanceLockDate(
    @Body() data: AdvanceLockDateDto,
    @Query() query: FinanceSettingsQueryDto,
  ) {
    return this.financeService.advanceLockDate(
      data.lock_date,
      query.legal_entity_id,
    );
  }

  @Get('cost-bearer-payers')
  @ApiOkResponse({ type: [CostBearerPayerResponseDto] })
  listCostBearerPayers() {
    return this.costBearerPayers.list();
  }

  @Put('cost-bearer-payers')
  @ApiOkResponse({ type: CostBearerPayerResponseDto })
  upsertCostBearerPayer(@Body() dto: UpsertCostBearerPayerDto) {
    return this.costBearerPayers.upsert(dto);
  }

  @Delete('cost-bearer-payers/:id')
  @HttpCode(204)
  async deleteCostBearerPayer(@Param('id', ResourceIdPipe) id: string) {
    await this.costBearerPayers.remove(id);
  }

  @Get('revenue-groups')
  @ApiOkResponse({ type: [RevenueGroupResponseDto] })
  getRevenueGroups() {
    return this.financeService.getRevenueGroups();
  }

  @Get('revenue-groups/tax-rates')
  @ApiOkResponse({ type: RevenueGroupTaxRatesResponseDto })
  getRevenueGroupTaxRates() {
    return this.financeService.getAllowedRevenueGroupTaxRates();
  }

  @Post('revenue-groups')
  @ApiCreatedResponse({ type: RevenueGroupCreatedResponseDto })
  createRevenueGroup(@Body() data: CreateRevenueGroupDto) {
    return this.financeService.createRevenueGroup(data);
  }

  @Patch('revenue-groups/:id')
  @ApiOkResponse({ type: RevenueGroupResponseDto })
  updateRevenueGroup(
    @Param('id', ParseIntPipe) id: number,
    @Body() data: UpdateRevenueGroupDto,
  ) {
    return this.financeService.updateRevenueGroup(id, data);
  }
}
