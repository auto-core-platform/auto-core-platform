import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  Query,
  ParseIntPipe,
  UseGuards,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { BrandService } from './brand.service.js';
import {
  CreateBrandDto,
  MergeBrandDto,
  UpdateBrandDto,
} from './dto/brand.dto.js';
import { BrandResponseDto } from './dto/brand-response.dto.js';

@UseGuards(PermissionGuard)
@Controller('brands')
export class BrandController {
  constructor(private readonly brandService: BrandService) {}

  @Post()
  @ApiCreatedResponse({ type: BrandResponseDto })
  create(@Body() createBrandDto: CreateBrandDto) {
    return this.brandService.create(createBrandDto);
  }

  @Get()
  @ApiOkResponse({ type: [BrandResponseDto] })
  findAll(
    @Query('isVehicleMake') isVehicleMake?: string,
    @Query('isPartManufacturer') isPartManufacturer?: string,
    @Query('includeInactive') includeInactive?: string,
  ) {
    return this.brandService.findAll({
      includeInactive: includeInactive === 'true',
      isVehicleMake:
        isVehicleMake === 'true'
          ? true
          : isVehicleMake === 'false'
            ? false
            : undefined,
      isPartManufacturer:
        isPartManufacturer === 'true'
          ? true
          : isPartManufacturer === 'false'
            ? false
            : undefined,
    });
  }

  @Get(':id')
  @ApiOkResponse({ type: BrandResponseDto })
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.brandService.findOne(id);
  }

  @Patch(':id')
  @ApiOkResponse({ type: BrandResponseDto })
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() updateBrandDto: UpdateBrandDto,
  ) {
    return this.brandService.update(id, updateBrandDto);
  }

  @Post(':id/merge')
  @ApiOkResponse({ type: BrandResponseDto })
  merge(
    @Param('id', ParseIntPipe) id: number,
    @Body() mergeBrandDto: MergeBrandDto,
  ) {
    return this.brandService.merge(id, mergeBrandDto.targetBrandId);
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.brandService.remove(id);
  }
}
