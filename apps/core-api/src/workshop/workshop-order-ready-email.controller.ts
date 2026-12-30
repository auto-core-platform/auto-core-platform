import {
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { ApiNoContentResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { WorkshopReadyEmailNoticeDto } from './dto/workshop-ready-email-notice.dto.js';
import { WorkshopOrderReadyEmailService } from './workshop-order-ready-email.service.js';

@ApiTags('Workshop')
@UseGuards(PermissionGuard)
@Controller('workshop')
export class WorkshopOrderReadyEmailController {
  constructor(private readonly readyEmail: WorkshopOrderReadyEmailService) {}

  /** Advisor resend of the ready-for-pickup email (AUT-357). Each call is a new audited occurrence. */
  @Post('orders/:id/ready-email/resend')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: WorkshopReadyEmailNoticeDto })
  resend(@Param('id', ResourceIdPipe) id: string) {
    return this.readyEmail.resend(id);
  }

  /** The advisor told the customer by phone that the car is ready (AUT-2028). Shows in the communication timeline. */
  @Post('orders/:id/ready-email/phone-informed')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description: 'Phone notification recorded in the timeline.',
  })
  async recordPhoneInformed(
    @Param('id', ResourceIdPipe) id: string,
  ): Promise<void> {
    await this.readyEmail.recordPhoneInformed(id);
  }
}
