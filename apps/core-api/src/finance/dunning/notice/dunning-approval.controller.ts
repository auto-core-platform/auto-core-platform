import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiHeader, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../../../permissions/permission.guard.js';
import { DunningEnabledGuard } from '../dunning-enabled.guard.js';
import { DunningApprovalService } from './dunning-approval.service.js';
import { ApproveDunningDto, DunningApprovalDto } from './dunning-notice.dto.js';

@ApiTags('finance-dunning')
@Controller('finance/dunning')
@UseGuards(DunningEnabledGuard, PermissionGuard)
export class DunningApprovalController {
  constructor(private readonly approvals: DunningApprovalService) {}

  /** Approves proposal positions: creates the notices once per idempotency key. */
  @Post('approve')
  @HttpCode(HttpStatus.OK)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOkResponse({ type: DunningApprovalDto })
  approve(
    @Body() dto: ApproveDunningDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<DunningApprovalDto> {
    return this.approvals.approve(dto, idempotencyKey);
  }
}
