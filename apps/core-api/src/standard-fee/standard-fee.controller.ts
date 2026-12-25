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
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  AvailableStandardFeeDto,
  CreateStandardFeeDto,
  StandardFeeResponseDto,
} from './dto/standard-fee.dto.js';
import { StandardFeeService } from './standard-fee.service.js';

@ApiTags('standard-fees')
@UseGuards(PermissionGuard)
@Controller('standard-fees')
export class StandardFeeController {
  constructor(private readonly fees: StandardFeeService) {}

  @Get('available')
  @ApiOperation({ summary: 'Standard fees of the active site, for orders' })
  @ApiOkResponse({ type: [AvailableStandardFeeDto] })
  listAvailable() {
    return this.fees.listAvailable();
  }

  @Get()
  @ApiOperation({
    summary: 'Standard fees of a company (OWNER/ADMIN/ACCOUNTING)',
  })
  @ApiOkResponse({ type: [StandardFeeResponseDto] })
  list(@Query('legalEntityId', ResourceIdPipe) legalEntityId: string) {
    return this.fees.list(legalEntityId);
  }

  @Post()
  @ApiOperation({ summary: 'Create a standard fee (OWNER/ADMIN)' })
  @ApiCreatedResponse({ type: StandardFeeResponseDto })
  create(@Body() dto: CreateStandardFeeDto) {
    return this.fees.create(dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Change or hide a standard fee (OWNER/ADMIN)' })
  @ApiOkResponse({ type: StandardFeeResponseDto })
  update(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: CreateStandardFeeDto,
  ) {
    return this.fees.update(id, dto);
  }
}
