import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import {
  ApplicableLaborPackagesQueryDto,
  ApplicableLaborPackagesResponseDto,
  CreateLaborPackageDto,
  LaborPackageListResponseDto,
  LaborPackageResponseDto,
  LaborPackageVersionInputDto,
  ListLaborPackagesQueryDto,
  UpdateLaborPackageDto,
} from './dto/labor-package.dto.js';
import { LaborPackageService } from './package/labor-package.service.js';

@ApiTags('labor')
@UseGuards(PermissionGuard)
@Controller('labor/packages')
export class LaborPackageController {
  constructor(private readonly packages: LaborPackageService) {}

  @Get()
  @ApiOkResponse({ type: LaborPackageListResponseDto })
  list(@Query() query: ListLaborPackagesQueryDto) {
    return this.packages.list(query);
  }

  @Get('applicable')
  @ApiOkResponse({ type: ApplicableLaborPackagesResponseDto })
  applicable(@Query() query: ApplicableLaborPackagesQueryDto) {
    return this.packages.applicable(
      query.vehicleId,
      query.search,
      Number(query.offset ?? 0),
    );
  }

  @Get(':id')
  @ApiOkResponse({ type: LaborPackageResponseDto })
  get(@Param('id') id: string) {
    return this.packages.get(id);
  }

  @Post()
  @ApiCreatedResponse({ type: LaborPackageResponseDto })
  create(@Body() dto: CreateLaborPackageDto) {
    return this.packages.create(dto);
  }

  @Patch(':id')
  @ApiOkResponse({ type: LaborPackageResponseDto })
  update(@Param('id') id: string, @Body() dto: UpdateLaborPackageDto) {
    return this.packages.update(id, dto);
  }

  @Post(':id/versions')
  @ApiCreatedResponse({ type: LaborPackageResponseDto })
  addVersion(
    @Param('id') id: string,
    @Body() dto: LaborPackageVersionInputDto,
  ) {
    return this.packages.addVersion(id, dto);
  }

  @Patch(':id/versions/:versionId')
  @ApiOkResponse({ type: LaborPackageResponseDto })
  updateVersion(
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    @Body() dto: LaborPackageVersionInputDto,
  ) {
    return this.packages.updateVersion(id, versionId, dto);
  }
}
