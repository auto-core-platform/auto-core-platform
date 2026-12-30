import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  CreateWorkshopAppointmentTypeDto,
  OnlineBookingSettingsResponseDto,
  UpdateOnlineBookingSettingsDto,
  UpdateWorkshopAppointmentTypeDto,
  WorkshopAppointmentTypeResponseDto,
} from './dto/online-booking.dto.js';
import { OnlineBookingEnabledGuard } from './online-booking-enabled.guard.js';
import { OnlineBookingService } from './online-booking.service.js';

@ApiTags('online-booking')
@UseGuards(PermissionGuard)
@Controller('online-booking')
export class OnlineBookingController {
  constructor(private readonly onlineBookingService: OnlineBookingService) {}

  @Get('settings')
  @ApiOperation({ summary: 'Online booking flag and public slug of the site' })
  @ApiOkResponse({ type: OnlineBookingSettingsResponseDto })
  getSettings() {
    return this.onlineBookingService.getSettings();
  }

  @Patch('settings')
  @ApiOperation({ summary: 'Toggle online booking or change the public slug' })
  @ApiOkResponse({ type: OnlineBookingSettingsResponseDto })
  updateSettings(@Body() dto: UpdateOnlineBookingSettingsDto) {
    return this.onlineBookingService.updateSettings(dto);
  }

  @Get('appointment-types')
  @UseGuards(OnlineBookingEnabledGuard)
  @ApiOperation({ summary: 'List appointment types of the tenant' })
  @ApiOkResponse({ type: [WorkshopAppointmentTypeResponseDto] })
  listAppointmentTypes() {
    return this.onlineBookingService.listAppointmentTypes();
  }

  @Post('appointment-types')
  @UseGuards(OnlineBookingEnabledGuard)
  @ApiOperation({ summary: 'Create an appointment type' })
  @ApiCreatedResponse({ type: WorkshopAppointmentTypeResponseDto })
  createAppointmentType(@Body() dto: CreateWorkshopAppointmentTypeDto) {
    return this.onlineBookingService.createAppointmentType(dto);
  }

  @Patch('appointment-types/:id')
  @UseGuards(OnlineBookingEnabledGuard)
  @ApiOperation({ summary: 'Update an appointment type' })
  @ApiOkResponse({ type: WorkshopAppointmentTypeResponseDto })
  updateAppointmentType(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: UpdateWorkshopAppointmentTypeDto,
  ) {
    return this.onlineBookingService.updateAppointmentType(id, dto);
  }
}
