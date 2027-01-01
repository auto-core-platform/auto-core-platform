import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  ConfirmWorkshopCreditLimitDto,
  WorkshopCreditLimitCheckDto,
} from './dto/workshop-credit-limit.dto.js';
import { WorkshopCreditLimitService } from './workshop-credit-limit.service.js';

@ApiTags('Workshop')
@UseGuards(PermissionGuard)
@Controller('workshop')
export class WorkshopCreditLimitController {
  constructor(private readonly creditLimit: WorkshopCreditLimitService) {}

  @Get('orders/:id/credit-limit')
  @ApiOperation({
    operationId: 'WorkshopCreditLimitController_check',
    summary: 'Payers this order takes above their credit limit',
  })
  @ApiOkResponse({ type: WorkshopCreditLimitCheckDto })
  check(@Param('id') id: string) {
    return this.creditLimit.getCheck(id);
  }

  @Post('orders/:id/credit-limit/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'WorkshopCreditLimitController_confirm',
    summary: 'Go on above the credit limit, with a logged reason',
  })
  @ApiOkResponse({ type: WorkshopCreditLimitCheckDto })
  confirm(@Param('id') id: string, @Body() dto: ConfirmWorkshopCreditLimitDto) {
    return this.creditLimit.confirm(id, dto.reason);
  }
}
