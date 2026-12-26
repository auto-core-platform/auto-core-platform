import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { CashAuthorizationService } from './cash-authorization.service.js';
import {
  CashApprovalDto,
  CashApprovalListQueryDto,
  CashApprovalPageDto,
  CashClearanceDto,
  CashClosingDifferenceDto,
  CashCorrectionDto,
  CashExpenseDto,
} from './dto/cash-access.dto.js';

/**
 * AUT-4575: one operation per action of the role table. Each route answers whether the signed-in person may do
 * it at this register, or opens the request a second person confirms. Nothing is booked here.
 */
@ApiTags('cash-registers')
@UseGuards(PermissionGuard)
@Controller('sites/:siteId/cash-registers/:registerId')
export class CashRegisterActionsController {
  constructor(private readonly authorization: CashAuthorizationService) {}

  @Post('clearances/payment')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Take a payment: may I?' })
  @ApiOkResponse({ type: CashClearanceDto })
  takePayment(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
  ) {
    return this.authorization.clear(siteId, registerId);
  }

  @Post('clearances/receipt-reprint')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Print a receipt again: may I?' })
  @ApiOkResponse({ type: CashClearanceDto })
  reprintReceipt(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
  ) {
    return this.authorization.clear(siteId, registerId);
  }

  @Post('clearances/expense')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Small expense or other money in: may I?' })
  @ApiOkResponse({ type: CashClearanceDto })
  recordExpense(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
    @Body() dto: CashExpenseDto,
  ) {
    return this.authorization.clearExpense(siteId, registerId, dto.amount);
  }

  @Post('clearances/transfer')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Bank deposit, change money or transfer: may I?' })
  @ApiOkResponse({ type: CashClearanceDto })
  recordTransfer(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
  ) {
    return this.authorization.clear(siteId, registerId);
  }

  @Post('clearances/credit-payout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Pay out a customer credit: may I?' })
  @ApiOkResponse({ type: CashClearanceDto })
  payOutCredit(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
  ) {
    return this.authorization.clear(siteId, registerId);
  }

  @Post('clearances/correction')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Correct a payment: may I?' })
  @ApiOkResponse({ type: CashClearanceDto })
  correctPayment(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
    @Body() dto: CashCorrectionDto,
  ) {
    return this.authorization.clearCorrection(
      siteId,
      registerId,
      dto.movementId,
    );
  }

  @Post('clearances/closing')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Count and close the day: may I?' })
  @ApiOkResponse({ type: CashClearanceDto })
  closeDay(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
    @Body() dto: CashClosingDifferenceDto,
  ) {
    return this.authorization.clearClosing(siteId, registerId, dto.difference);
  }

  @Post('clearances/private-movement')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Private movement: may I?' })
  @ApiOkResponse({ type: CashClearanceDto })
  recordPrivateMovement(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
  ) {
    return this.authorization.clear(siteId, registerId);
  }

  @Get('approvals')
  @ApiOperation({ summary: 'Requests waiting for a second person' })
  @ApiOkResponse({ type: CashApprovalPageDto })
  listApprovals(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
    @Query() query: CashApprovalListQueryDto,
  ) {
    return this.authorization.listPending(siteId, registerId, query.cursor);
  }

  @Post('approvals/:approvalId/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Confirm the action of another person' })
  @ApiOkResponse({ type: CashApprovalDto })
  confirmApproval(
    @Param('siteId') siteId: string,
    @Param('registerId') registerId: string,
    @Param('approvalId') approvalId: string,
  ) {
    return this.authorization.confirm(siteId, registerId, approvalId);
  }
}
