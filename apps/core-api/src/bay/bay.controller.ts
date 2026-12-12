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
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { BayService } from './bay.service.js';
import {
  BayDeactivationImpactDto,
  BayDeleteResponseDto,
  BayResponseDto,
  BaysListResponseDto,
  CreateBayDto,
  ListBaysQueryDto,
  UpdateBayDto,
} from './dto/bay.dto.js';

@ApiTags('bays')
@Controller('bays')
@UseGuards(PermissionGuard)
export class BayController {
  constructor(private readonly bayService: BayService) {}

  @Get()
  @ApiOkResponse({ type: BaysListResponseDto })
  @ApiQuery({ name: 'includeInactive', required: false, type: Boolean })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  findAll(@Query() query: ListBaysQueryDto) {
    return this.bayService.findAll(query);
  }

  @Get(':id')
  @ApiOkResponse({ type: BayResponseDto })
  findOne(@Param('id') id: string) {
    return this.bayService.findOne(id);
  }

  @Get(':id/deactivation-impact')
  @ApiOkResponse({ type: BayDeactivationImpactDto })
  getDeactivationImpact(@Param('id') id: string) {
    return this.bayService.getDeactivationImpact(id);
  }

  @Post()
  @ApiCreatedResponse({ type: BayResponseDto })
  @ApiConflictResponse({ description: 'Bay name already exists' })
  create(@Body() dto: CreateBayDto) {
    return this.bayService.create(dto);
  }

  @Patch(':id')
  @ApiOkResponse({ type: BayResponseDto })
  @ApiConflictResponse({ description: 'Bay name already exists' })
  update(@Param('id') id: string, @Body() dto: UpdateBayDto) {
    return this.bayService.update(id, dto);
  }

  @Delete(':id')
  @ApiOkResponse({ type: BayDeleteResponseDto })
  @ApiConflictResponse({
    description:
      'Bay is still active (deactivate it first) or referenced by workshop orders, tasks or booking requests',
  })
  remove(@Param('id') id: string) {
    return this.bayService.remove(id);
  }
}
