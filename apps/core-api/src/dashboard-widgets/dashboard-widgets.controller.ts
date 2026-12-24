import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { MechanicAccessible } from '../common/decorators/mechanic-accessible.decorator.js';
import {
  CreateDashboardWidgetDto,
  DashboardHiddenCardsResponseDto,
  DashboardWidgetDto,
  DashboardWidgetsListResponseDto,
  ImportDashboardWidgetsDto,
  ImportDashboardWidgetsResponseDto,
  OfferDashboardWidgetDefaultsDto,
  OfferDashboardWidgetDefaultsResponseDto,
  ReplaceDashboardWidgetsDto,
  SetDashboardCardHiddenDto,
  SwapDashboardWidgetsDto,
  UpdateDashboardWidgetDto,
} from './dto/dashboard-widgets.dto.js';
import { DashboardWidgetsService } from './dashboard-widgets.service.js';

@ApiTags('dashboard-widgets')
@Controller('dashboard-widgets')
@MechanicAccessible()
export class DashboardWidgetsController {
  constructor(private readonly widgetsService: DashboardWidgetsService) {}

  @Get()
  @ApiOkResponse({ type: DashboardWidgetsListResponseDto })
  list(): Promise<DashboardWidgetsListResponseDto> {
    return this.widgetsService.list();
  }

  @Get('hidden-cards')
  @ApiOkResponse({ type: DashboardHiddenCardsResponseDto })
  hiddenCards(): Promise<DashboardHiddenCardsResponseDto> {
    return this.widgetsService.hiddenCards();
  }

  @Put('hidden-cards')
  @ApiOkResponse({ type: DashboardHiddenCardsResponseDto })
  setCardHidden(
    @Body() dto: SetDashboardCardHiddenDto,
  ): Promise<DashboardHiddenCardsResponseDto> {
    return this.widgetsService.setCardHidden(dto);
  }

  @Post('import')
  @HttpCode(200)
  @ApiOkResponse({ type: ImportDashboardWidgetsResponseDto })
  importWidgets(
    @Body() dto: ImportDashboardWidgetsDto,
  ): Promise<ImportDashboardWidgetsResponseDto> {
    return this.widgetsService.importWidgets(dto);
  }

  @Post('defaults')
  @HttpCode(200)
  @ApiOkResponse({ type: OfferDashboardWidgetDefaultsResponseDto })
  offerDefaults(
    @Body() dto: OfferDashboardWidgetDefaultsDto,
  ): Promise<OfferDashboardWidgetDefaultsResponseDto> {
    return this.widgetsService.offerDefaults(dto);
  }

  @Post('replace')
  @HttpCode(204)
  @ApiNoContentResponse()
  replace(@Body() dto: ReplaceDashboardWidgetsDto): Promise<void> {
    return this.widgetsService.replace(dto);
  }

  @Post()
  @ApiCreatedResponse({ type: DashboardWidgetDto })
  create(@Body() dto: CreateDashboardWidgetDto): Promise<DashboardWidgetDto> {
    return this.widgetsService.create(dto);
  }

  @Post('swap')
  @HttpCode(204)
  @ApiNoContentResponse()
  swap(@Body() dto: SwapDashboardWidgetsDto): Promise<void> {
    return this.widgetsService.swap(dto);
  }

  @Patch(':id')
  @ApiOkResponse({ type: DashboardWidgetDto })
  update(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: UpdateDashboardWidgetDto,
  ): Promise<DashboardWidgetDto> {
    return this.widgetsService.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiNoContentResponse()
  remove(@Param('id', ResourceIdPipe) id: string): Promise<void> {
    return this.widgetsService.remove(id);
  }
}
