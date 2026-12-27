import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiHeader, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { ResourceIdPipe } from '../../../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../../../permissions/permission.guard.js';
import { DunningEnabledGuard } from '../dunning-enabled.guard.js';
import { DunningApprovalService } from './dunning-approval.service.js';
import {
  CancelDunningNoticeDto,
  DunningNoticeRecordDto,
} from './dunning-notice-status.dto.js';
import { DunningNoticeStatusService } from './dunning-notice-status.service.js';
import { ApproveDunningDto, DunningApprovalDto } from './dunning-notice.dto.js';

@ApiTags('finance-dunning')
@Controller('finance/dunning')
@UseGuards(DunningEnabledGuard, PermissionGuard)
export class DunningApprovalController {
  constructor(
    private readonly approvals: DunningApprovalService,
    private readonly notices: DunningNoticeStatusService,
  ) {}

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

  /** Cancels all notices of one approval at once; 409 and no change once one of them was sent. */
  @Post('approvals/:approvalId/undo')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: [DunningNoticeRecordDto] })
  undo(
    @Param('approvalId', ResourceIdPipe) approvalId: string,
    @Body() dto: CancelDunningNoticeDto,
  ): Promise<DunningNoticeRecordDto[]> {
    return this.notices.undoApproval(approvalId, dto.reason);
  }
}
