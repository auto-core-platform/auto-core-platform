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
import { ApiNoContentResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  RecordCustomerContactDto,
  WorkshopCustomerContactDto,
} from './dto/workshop-customer-contact.dto.js';
import { WorkshopOrderCustomerContactService } from './workshop-order-customer-contact.service.js';

@ApiTags('Workshop')
@Controller('workshop')
@UseGuards(PermissionGuard)
export class WorkshopOrderCustomerContactController {
  constructor(private readonly contact: WorkshopOrderCustomerContactService) {}

  /** Loaded when the contact dialog opens, so no phone number sits on the board (AUT-3756). */
  @Get('orders/:id/customer-contact')
  @ApiOkResponse({ type: WorkshopCustomerContactDto })
  load(@Param('id', ResourceIdPipe) id: string) {
    return this.contact.load(id);
  }

  @Post('orders/:id/customer-contact')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Call outcome recorded.' })
  async record(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: RecordCustomerContactDto,
  ): Promise<void> {
    await this.contact.record(id, dto.outcome);
  }

  @Post('orders/:id/customer-contact/email')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Email queued.' })
  async sendEmail(@Param('id', ResourceIdPipe) id: string): Promise<void> {
    await this.contact.sendEmail(id);
  }
}
