import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Header,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import type { Response } from 'express';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  PickerlContactHistoryResponseDto,
  PickerlContactLogResponseDto,
  RecordPickerlContactDto,
} from './dto/pickerl-contact.dto.js';
import {
  HidePickerlVehicleDto,
  PickerlHiddenDto,
} from './dto/pickerl-hide.dto.js';
import {
  PickerlDueListExportQueryDto,
  PickerlDueListQueryDto,
  PickerlDuePaginatedResponseDto,
} from './dto/pickerl-due-list.dto.js';
import { OpenPickerlOrderDto } from './dto/vehicle-response.dto.js';
import { VehicleService } from './vehicle.service.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { RequireCapability } from '../common/country-pack/effective-capabilities.guard.js';

/**
 * Pickerl (periodic inspection) due list and open order lookup; for a German active site the same
 * routes list the HU/AU dates (AUT-4309). Tag and operation ids keep the
 * `Vehicle` names the OpenAPI contract and generated client already use. `summary: undefined`
 * stops ApiOperation from adding an empty summary these routes never had.
 */
@ApiTags('Vehicle')
@Controller('vehicles')
@UseGuards(PermissionGuard)
@RequireCapability(['pickerl57a', 'huAu'])
export class VehiclePickerlDueController {
  constructor(private readonly vehicleService: VehicleService) {}

  @Get('pickerl-due')
  @ApiOperation({
    operationId: 'VehicleController_findPickerlDue',
    summary: undefined,
  })
  @ApiOkResponse({ type: PickerlDuePaginatedResponseDto })
  findPickerlDue(@Query() query: PickerlDueListQueryDto) {
    return this.vehicleService.findPickerlDue(query);
  }

  @Get('pickerl-due/export')
  @ApiOperation({
    operationId: 'VehicleController_exportPickerlDue',
    summary: undefined,
  })
  @Header('Content-Type', 'text/csv; charset=utf-8')
  exportPickerlDue(@Query() query: PickerlDueListExportQueryDto) {
    return this.vehicleService.exportPickerlDueCsv(query);
  }

  @Get(':id/pickerl-open-order')
  @ApiOperation({
    operationId: 'VehicleController_findOpenPickerlWorkshopOrder',
    summary: undefined,
  })
  @ApiOkResponse({ type: OpenPickerlOrderDto })
  @ApiNoContentResponse({ description: 'No open Pickerl order' })
  async findOpenPickerlWorkshopOrder(
    @Param('id', ResourceIdPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const order = await this.vehicleService.findOpenPickerlWorkshopOrder(id);
    if (!order) {
      res.status(204);
      return;
    }
    return order;
  }

  @Get(':id/pickerl-contacts')
  @ApiOperation({
    operationId: 'VehicleController_findPickerlContacts',
    summary: undefined,
  })
  @ApiOkResponse({ type: PickerlContactHistoryResponseDto })
  findPickerlContacts(@Param('id', ResourceIdPipe) id: string) {
    return this.vehicleService.findPickerlContacts(id);
  }

  @Post(':id/pickerl-contacts')
  @ApiOperation({
    operationId: 'VehicleController_recordPickerlContact',
    summary: undefined,
  })
  @ApiCreatedResponse({ type: PickerlContactLogResponseDto })
  recordPickerlContact(
    @Param('id', ResourceIdPipe) id: string,
    @Body() body: RecordPickerlContactDto,
  ) {
    return this.vehicleService.recordPickerlContact(id, body);
  }

  @Post(':id/pickerl-hide')
  @ApiOperation({
    operationId: 'VehicleController_hidePickerlVehicle',
    summary: undefined,
  })
  @ApiCreatedResponse({ type: PickerlHiddenDto })
  hidePickerlVehicle(
    @Param('id', ResourceIdPipe) id: string,
    @Body() body: HidePickerlVehicleDto,
  ) {
    return this.vehicleService.hidePickerlVehicle(id, body);
  }

  @Delete(':id/pickerl-hide')
  @HttpCode(204)
  @ApiOperation({
    operationId: 'VehicleController_unhidePickerlVehicle',
    summary: undefined,
  })
  @ApiNoContentResponse()
  unhidePickerlVehicle(@Param('id', ResourceIdPipe) id: string) {
    return this.vehicleService.unhidePickerlVehicle(id);
  }
}
