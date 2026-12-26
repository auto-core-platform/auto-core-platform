import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { WarrantyClaimResponseDto } from './dto/warranty-claim.dto.js';
import {
  AnswerWarrantyApprovalDto,
  ApplyWarrantyApprovalDto,
  CreateWarrantyApprovalDto,
  WarrantyApprovalListResponseDto,
  WarrantyApprovalResponseDto,
} from './dto/warranty-approval.dto.js';
import { WarrantyApprovalService } from './warranty-approval.service.js';

@ApiTags('Workshop')
@UseGuards(PermissionGuard)
@Controller('workshop/orders/:orderId/warranty-approvals')
export class WarrantyApprovalController {
  constructor(private readonly approvals: WarrantyApprovalService) {}

  @Get()
  @ApiOkResponse({ type: WarrantyApprovalListResponseDto })
  async list(@Param('orderId', ResourceIdPipe) orderId: string) {
    return { data: await this.approvals.list(orderId) };
  }

  @Post()
  @ApiCreatedResponse({ type: WarrantyApprovalResponseDto })
  create(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Body() dto: CreateWarrantyApprovalDto,
  ) {
    return this.approvals.create(orderId, dto);
  }

  @Put(':requestId/answer')
  @ApiOkResponse({ type: WarrantyApprovalResponseDto })
  answer(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Param('requestId', ResourceIdPipe) requestId: string,
    @Body() dto: AnswerWarrantyApprovalDto,
  ) {
    return this.approvals.answer(orderId, requestId, dto);
  }

  @Post(':requestId/apply')
  @ApiCreatedResponse({ type: WarrantyApprovalResponseDto })
  apply(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Param('requestId', ResourceIdPipe) requestId: string,
    @Body() dto: ApplyWarrantyApprovalDto,
  ) {
    return this.approvals.apply(orderId, requestId, dto);
  }

  @Post(':requestId/claim')
  @ApiCreatedResponse({ type: WarrantyClaimResponseDto })
  createClaim(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Param('requestId', ResourceIdPipe) requestId: string,
  ) {
    return this.approvals.createClaim(orderId, requestId);
  }
}
