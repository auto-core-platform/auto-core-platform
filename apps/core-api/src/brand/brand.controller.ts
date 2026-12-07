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
import { CreateBrandDto, UpdateBrandDto } from './dto/brand.dto.js';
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
  ) {
    return this.brandService.findAll({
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

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.brandService.remove(id);
  }
}
