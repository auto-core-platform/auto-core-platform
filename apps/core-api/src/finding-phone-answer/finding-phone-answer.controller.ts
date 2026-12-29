import { Body, Controller, Param, Post, UseGuards } from '@nestjs/common';
import { ApiCreatedResponse, ApiTags } from '@nestjs/swagger';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  ApproveFindingByPhoneDto,
  FindingPhonePreviewDto,
  FindingPhonePreviewResponseDto,
  FindingPhoneApprovalResponseDto,
} from './finding-phone-answer.dto.js';
import { FindingPhoneAnswerService } from './finding-phone-answer.service.js';

@ApiTags('Workshop')
@Controller('workshop/orders/:orderId/findings/:proposalId/phone-approval')
@UseGuards(PermissionGuard)
export class FindingPhoneAnswerController {
  constructor(private readonly answers: FindingPhoneAnswerService) {}

  /** What a yes would cost, computed by a rolled-back run of the approval path. */
  @Post('preview')
  @ApiCreatedResponse({ type: FindingPhonePreviewResponseDto })
  preview(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Param('proposalId', ResourceIdPipe) proposalId: string,
    @Body() body: FindingPhonePreviewDto,
  ) {
    return this.answers.preview(orderId, proposalId, body);
  }

  /** The customer said yes: take the finding over, freeze the version and record the approval in one step. */
  @Post()
  @ApiCreatedResponse({ type: FindingPhoneApprovalResponseDto })
  approve(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Param('proposalId', ResourceIdPipe) proposalId: string,
    @Body() body: ApproveFindingByPhoneDto,
  ) {
    return this.answers.approve(orderId, proposalId, body);
  }
}
