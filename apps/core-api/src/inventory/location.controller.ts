import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Query,
  Delete,
  UseGuards,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiOkResponse,
  ApiCreatedResponse,
  ApiQuery,
} from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { LocationService } from './location.service.js';

import { CreateLocationDto } from './dto/create-location.dto.js';
import { UpdateLocationDto } from './dto/update-location.dto.js';
import {
  LocationResponseDto,
  LocationTreeNodeDto,
} from './dto/location-response.dto.js';

@Controller('inventory/locations')
@UseGuards(PermissionGuard)
export class LocationController {
  constructor(private readonly locationService: LocationService) {}

  @Get('tree')
  @ApiQuery({ name: 'includeInactive', required: false, type: Boolean })
  @ApiOkResponse({ type: [LocationTreeNodeDto] })
  getTree(@Query('includeInactive') includeInactive?: string) {
    return this.locationService.getTree(includeInactive === 'true');
  }

  @Get('bins')
  @ApiOkResponse({ type: [LocationResponseDto] })
  getBins() {
    return this.locationService.getBins();
  }

  @Get(':id/children')
  @ApiOkResponse({ type: [LocationResponseDto] })
  getChildren(@Param('id') id: string) {
    return this.locationService.getChildren(id);
  }

  @Get()
  @ApiQuery({ name: 'includeInactive', required: false, type: Boolean })
  @ApiOkResponse({ type: [LocationResponseDto] })
  findAll(@Query('includeInactive') includeInactive?: string) {
    return this.locationService.findAll(includeInactive === 'true');
  }

  @Post()
  @ApiCreatedResponse({ type: LocationResponseDto })
  @ApiConflictResponse({
    description: 'Location code already exists at this site',
  })
  create(@Body() createLocationDto: CreateLocationDto) {
    return this.locationService.create(createLocationDto);
  }

  @Patch(':id')
  @ApiOkResponse({ type: LocationResponseDto })
  @ApiConflictResponse({
    description: 'Location code already exists at this site',
  })
  update(
    @Param('id') id: string,
    @Body() updateLocationDto: UpdateLocationDto,
  ) {
    return this.locationService.update(id, updateLocationDto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.locationService.remove(id);
  }
}
