import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  PreviewPartsPriceDto,
  PreviewPartsPriceResponseDto,
  ResolvePartsPricesDto,
  ResolvePartsPricesResponseDto,
} from './dto/parts-price.dto.js';
import {
  CreateNamedCodeDto,
  CreatePriceGroupDto,
  NamedCodeResponseDto,
  PriceGroupResponseDto,
  PriceListResponseDto,
  UpdateNamedCodeDto,
  UpdatePriceGroupDto,
} from './dto/price-group.dto.js';
import { PartsPricingService } from './parts-pricing.service.js';

@ApiTags('parts-pricing')
@UseGuards(PermissionGuard)
@Controller()
export class PartsPricingController {
  constructor(private readonly service: PartsPricingService) {}

  @Post('parts-prices/resolve')
  @HttpCode(200)
  @ApiOkResponse({ type: ResolvePartsPricesResponseDto })
  resolve(@Body() dto: ResolvePartsPricesDto) {
    return this.service.resolve(dto);
  }

  @Get('parts-price-groups')
  @ApiOkResponse({ type: [PriceGroupResponseDto] })
  listGroups() {
    return this.service.listGroups();
  }

  @Post('parts-price-groups')
  @ApiCreatedResponse({ type: PriceGroupResponseDto })
  createGroup(@Body() dto: CreatePriceGroupDto) {
    return this.service.saveGroup(null, dto);
  }

  @Post('parts-price-groups/preview')
  @HttpCode(200)
  @ApiOkResponse({ type: PreviewPartsPriceResponseDto })
  preview(@Body() dto: PreviewPartsPriceDto) {
    return this.service.preview(dto);
  }

  @Patch('parts-price-groups/:id')
  @ApiOkResponse({ type: PriceGroupResponseDto })
  updateGroup(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: UpdatePriceGroupDto,
  ) {
    return this.service.saveGroup(id, dto);
  }

  @Get('parts-groups')
  @ApiOkResponse({ type: [NamedCodeResponseDto] })
  listPartGroups() {
    return this.service.listPartGroups();
  }

  @Post('parts-groups')
  @ApiCreatedResponse({ type: NamedCodeResponseDto })
  createPartGroup(@Body() dto: CreateNamedCodeDto) {
    return this.service.savePartGroup(null, dto);
  }

  @Patch('parts-groups/:id')
  @ApiOkResponse({ type: NamedCodeResponseDto })
  updatePartGroup(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: UpdateNamedCodeDto,
  ) {
    return this.service.savePartGroup(id, dto);
  }

  @Get('parts-price-lists')
  @ApiOkResponse({ type: [PriceListResponseDto] })
  listPriceLists() {
    return this.service.listPriceLists();
  }

  @Post('parts-price-lists')
  @ApiCreatedResponse({ type: PriceListResponseDto })
  createPriceList(@Body() dto: CreateNamedCodeDto) {
    return this.service.savePriceList(null, dto);
  }

  @Patch('parts-price-lists/:id')
  @ApiOkResponse({ type: PriceListResponseDto })
  updatePriceList(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: UpdateNamedCodeDto,
  ) {
    return this.service.savePriceList(id, dto);
  }
}
