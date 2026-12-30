import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import {
  ListReceivableCustomersQueryDto,
  ListReceivableCustomersResponseDto,
  ListReceivablesQueryDto,
  ListReceivablesResponseDto,
  ReceivablesFilterQueryDto,
  ReceivablesSummaryDto,
} from './receivables.dto.js';
import { ReceivablesService } from './receivables.service.js';
import {
  ReceivableContactDto,
  RecordReceivableContactDto,
} from './receivable-contact.dto.js';
import { ReceivableContactService } from './receivable-contact.service.js';
import {
  CustomerAdvancesDto,
  PayBackCustomerAdvanceDto,
} from './customer-advances.dto.js';
import { CustomerAdvancesService } from './customer-advances.service.js';
import {
  OpenVehicleDepositsDto,
  PayBackVehicleDepositDto,
} from './vehicle-deposits.dto.js';
import { VehicleDepositsService } from './vehicle-deposits.service.js';

@ApiTags('finance')
@UseGuards(PermissionGuard)
@Controller('finance/receivables')
export class ReceivablesController {
  constructor(
    private readonly receivables: ReceivablesService,
    private readonly vehicleDeposits: VehicleDepositsService,
    private readonly customerAdvances: CustomerAdvancesService,
    private readonly contacts: ReceivableContactService,
  ) {}

  @Get()
  @ApiOkResponse({ type: ListReceivablesResponseDto })
  list(@Query() query: ListReceivablesQueryDto) {
    return this.receivables.list(query);
  }

  @Get('customers')
  @ApiOkResponse({ type: ListReceivableCustomersResponseDto })
  customers(@Query() query: ListReceivableCustomersQueryDto) {
    return this.receivables.customers(query);
  }

  /** AUT-4207: result, note and resubmission day of a collection call. */
  @Post('customers/:customerId/contacts')
  @ApiCreatedResponse({ type: ReceivableContactDto })
  recordContact(
    @Param('customerId') customerId: string,
    @Body() dto: RecordReceivableContactDto,
  ): Promise<ReceivableContactDto> {
    return this.contacts.record(customerId, dto);
  }

  @Get('summary')
  @ApiOkResponse({ type: ReceivablesSummaryDto })
  summary(@Query() query: ReceivablesFilterQueryDto) {
    return this.receivables.summary(query);
  }

  /** AUT-2925: customer money without an invoice that is still open. */
  @Get('advances')
  @ApiOkResponse({ type: CustomerAdvancesDto })
  advances() {
    return this.customerAdvances.listOpen();
  }

  @Post('advances/:id/pay-back')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  payBackAdvance(
    @Param('id') id: string,
    @Body() dto: PayBackCustomerAdvanceDto,
  ): Promise<void> {
    return this.customerAdvances.payBack(id, dto);
  }

  /** AUT-4444: deposits held that no invoice has taken yet. */
  @Get('deposits')
  @ApiOkResponse({ type: OpenVehicleDepositsDto })
  deposits() {
    return this.vehicleDeposits.listOpen();
  }

  /** AUT-4444: a deposit kept as customer credit is paid back to the customer. */
  @Post('deposits/:id/pay-back')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  payBackDeposit(
    @Param('id') id: string,
    @Body() dto: PayBackVehicleDepositDto,
  ) {
    return this.vehicleDeposits.payBack(id, dto.method);
  }

  @Get('export.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="offene-posten.csv"')
  @ApiProduces('text/csv')
  @ApiOkResponse({ schema: { type: 'string' } })
  exportCsv(@Query() query: ReceivablesFilterQueryDto) {
    return this.receivables.exportCsv(query);
  }
}
