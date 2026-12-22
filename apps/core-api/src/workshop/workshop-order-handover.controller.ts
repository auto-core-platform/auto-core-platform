import {
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { WorkshopOrderHandoverDto } from './dto/workshop-order-handover.dto.js';
import { WorkshopOrderHandoverService } from './workshop-order-handover.service.js';

@ApiTags('Workshop')
@UseGuards(PermissionGuard)
@Controller('workshop')
export class WorkshopOrderHandoverController {
  constructor(private readonly handover: WorkshopOrderHandoverService) {}

  /** Records that the customer took the car (AUT-2650). COMPLETED or INVOICED; repeated calls return the first handover. */
  @Post('orders/:id/handover')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ operationId: 'WorkshopController_handOverVehicle' })
  @ApiOkResponse({ type: WorkshopOrderHandoverDto })
  handOver(@Param('id', ResourceIdPipe) id: string) {
    return this.handover.handOver(id);
  }
}
