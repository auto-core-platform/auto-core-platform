import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { MechanicAccessible } from '../common/decorators/mechanic-accessible.decorator.js';
import {
  CreateDashboardWidgetDto,
  DashboardWidgetDto,
  DashboardWidgetImportStatusDto,
  DashboardWidgetsListResponseDto,
  ImportDashboardWidgetsDto,
  ImportDashboardWidgetsResponseDto,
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

  @Get('import-status')
  @ApiOkResponse({ type: DashboardWidgetImportStatusDto })
  importStatus(): Promise<DashboardWidgetImportStatusDto> {
    return this.widgetsService.getImportStatus();
  }

  @Post('import')
  @HttpCode(200)
  @ApiOkResponse({ type: ImportDashboardWidgetsResponseDto })
  importWidgets(
    @Body() dto: ImportDashboardWidgetsDto,
  ): Promise<ImportDashboardWidgetsResponseDto> {
    return this.widgetsService.importWidgets(dto);
  }

  @Post()
  @ApiCreatedResponse({ type: DashboardWidgetDto })
  create(@Body() dto: CreateDashboardWidgetDto): Promise<DashboardWidgetDto> {
    return this.widgetsService.create(dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiNoContentResponse()
  remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.widgetsService.remove(id);
  }
}
