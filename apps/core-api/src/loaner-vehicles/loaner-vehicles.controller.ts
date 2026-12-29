import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  LoanerDamageListResponseDto,
  LoanerDamageOrderDto,
  LoanerDamagePhotoResponseDto,
  LoanerDamageRepairDto,
  LoanerDamageWriteResponseDto,
} from './dto/loaner-damage.dto.js';
import { LoanerLastReturnResponseDto } from './dto/loaner-booking.dto.js';
import {
  CreateLoanerVehicleDto,
  ListLoanerVehiclesQueryDto,
  LoanerAvailabilityQueryDto,
  LoanerAvailabilityResponseDto,
  LoanerVehicleResponseDto,
  UpdateLoanerVehicleDto,
} from './dto/loaner-vehicle.dto.js';
import { LoanerLastOdometerResponseDto } from './loaner-odometer.helpers.js';
import { LoanerDamageRepairService } from './loaner-damage-repair.service.js';
import { LoanerVehiclesService } from './loaner-vehicles.service.js';

@ApiTags('Workshop')
@UseGuards(PermissionGuard)
@Controller('workshop/loaner-vehicles')
export class LoanerVehiclesController {
  constructor(
    private readonly loanerService: LoanerVehiclesService,
    private readonly damageRepairService: LoanerDamageRepairService,
  ) {}

  @Post(':id/damage-order')
  @ApiCreatedResponse({ type: LoanerDamageWriteResponseDto })
  damageOrder(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: LoanerDamageOrderDto,
  ) {
    return this.damageRepairService.openDamageOrder(id, dto);
  }

  @Post(':id/damage-repairs')
  @ApiCreatedResponse({ type: LoanerDamageWriteResponseDto })
  damageRepairs(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: LoanerDamageRepairDto,
  ) {
    return this.damageRepairService.markRepaired(id, dto);
  }

  @Get()
  @ApiOkResponse({
    schema: {
      properties: {
        data: {
          type: 'array',
          items: { $ref: '#/components/schemas/LoanerVehicleResponseDto' },
        },
      },
    },
  })
  list(@Query() query: ListLoanerVehiclesQueryDto) {
    return this.loanerService.listFleet(query);
  }

  @Get('availability')
  @ApiOkResponse({ type: LoanerAvailabilityResponseDto })
  availability(@Query() query: LoanerAvailabilityQueryDto) {
    return this.loanerService.getAvailability(query);
  }

  @Get(':id/damages/:damageId/photo')
  @ApiOkResponse({ type: LoanerDamagePhotoResponseDto })
  damagePhoto(
    @Param('id', ResourceIdPipe) id: string,
    @Param('damageId', ResourceIdPipe) damageId: string,
  ) {
    return this.loanerService.getVehicleDamagePhoto(id, damageId);
  }

  @Get(':id/damages')
  @ApiOkResponse({ type: LoanerDamageListResponseDto })
  damages(@Param('id', ResourceIdPipe) id: string) {
    return this.loanerService.listVehicleDamages(id);
  }

  @Get(':id/last-odometer')
  @ApiOkResponse({ type: LoanerLastOdometerResponseDto })
  lastOdometer(@Param('id', ResourceIdPipe) id: string) {
    return this.loanerService.getLastOdometer(id);
  }

  @Get(':id/last-return')
  @ApiOkResponse({ type: LoanerLastReturnResponseDto })
  lastReturn(@Param('id', ResourceIdPipe) id: string) {
    return this.loanerService.getLastReturn(id);
  }

  @Get(':id')
  @ApiOkResponse({ type: LoanerVehicleResponseDto })
  getOne(@Param('id', ResourceIdPipe) id: string) {
    return this.loanerService.getFleetVehicle(id);
  }

  @Post()
  @ApiCreatedResponse({ type: LoanerVehicleResponseDto })
  @ApiConflictResponse({ description: 'Vehicle already in loaner fleet' })
  create(@Body() dto: CreateLoanerVehicleDto) {
    return this.loanerService.createFleetVehicle(dto);
  }

  @Patch(':id')
  @ApiOkResponse({ type: LoanerVehicleResponseDto })
  update(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: UpdateLoanerVehicleDto,
  ) {
    return this.loanerService.updateFleetVehicle(id, dto);
  }

  @Delete(':id')
  @ApiOkResponse({
    schema: {
      properties: {
        id: { type: 'string' },
        deleted: { type: 'boolean' },
      },
    },
  })
  remove(@Param('id', ResourceIdPipe) id: string) {
    return this.loanerService.deleteFleetVehicle(id);
  }
}
