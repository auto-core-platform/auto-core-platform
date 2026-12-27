import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import {
  HandOverVehicleDto,
  WorkshopOrderHandoverDto,
} from './dto/workshop-order-handover.dto.js';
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
  handOver(
    @Param('id', ResourceIdPipe) id: string,
    @Body() body?: HandOverVehicleDto,
  ) {
    return this.handover.handOver(id, body?.safetyDefectAnswer);
  }

  /** Takes the handover back (AUT-3750). Repeated calls succeed; an INVOICED order answers 409. */
  @Delete('orders/:id/handover')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ operationId: 'WorkshopController_revertVehicleHandover' })
  @ApiNoContentResponse()
  revert(@Param('id', ResourceIdPipe) id: string) {
    return this.handover.revert(id);
  }
}
