import {
  UseGuards,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  CopyFromSiteDto,
  CopyHolidaysFromSiteResponseDto,
} from './dto/workshop-copy-from-site.dto.js';
import {
  CreateWorkshopHolidayDto,
  CreateWorkshopHolidayResponseDto,
  HolidayLeaveRecalcDto,
  ImportWorkshopHolidaysDto,
  ImportWorkshopHolidaysResponseDto,
  ListWorkshopHolidaysQueryDto,
  UpdateWorkshopHolidayDto,
  WorkshopHolidayDto,
  WorkshopHolidayListResponseDto,
} from './dto/workshop-holiday.dto.js';
import {
  CalendarImpactRequestDto,
  CalendarImpactResponseDto,
} from './dto/workshop-calendar-impact.dto.js';
import { WorkshopCalendarImpactService } from './workshop-calendar-impact.service.js';
import { WorkshopHolidayService } from './workshop-holiday.service.js';
import { WorkshopSiteCopyService } from './workshop-site-copy.service.js';
import { PermissionGuard } from '../permissions/permission.guard.js';

@ApiTags('Workshop')
@Controller('workshop/holidays')
@UseGuards(PermissionGuard)
export class WorkshopHolidayController {
  constructor(
    private readonly holidayService: WorkshopHolidayService,
    private readonly calendarImpactService: WorkshopCalendarImpactService,
    private readonly siteCopyService: WorkshopSiteCopyService,
  ) {}

  @Get()
  @ApiOperation({ operationId: 'WorkshopController_listHolidays' })
  @ApiOkResponse({ type: WorkshopHolidayListResponseDto })
  listHolidays(@Query() query: ListWorkshopHolidaysQueryDto) {
    return this.holidayService.listHolidays(query.from, query.to);
  }

  @Post()
  @ApiOperation({ operationId: 'WorkshopController_createHoliday' })
  @ApiCreatedResponse({ type: CreateWorkshopHolidayResponseDto })
  createHoliday(@Body() dto: CreateWorkshopHolidayDto) {
    return this.holidayService.createHoliday(dto);
  }

  @Post('impact')
  @HttpCode(200)
  @ApiOperation({ operationId: 'WorkshopController_previewCalendarImpact' })
  @ApiOkResponse({ type: CalendarImpactResponseDto })
  previewCalendarImpact(@Body() dto: CalendarImpactRequestDto) {
    return this.calendarImpactService.check(dto);
  }

  @Post('import')
  @ApiOperation({ operationId: 'WorkshopController_importHolidays' })
  @ApiOkResponse({ type: ImportWorkshopHolidaysResponseDto })
  importHolidays(@Body() dto: ImportWorkshopHolidaysDto) {
    return this.holidayService.importPublicHolidays(dto);
  }

  @Post('copy-from-site')
  @HttpCode(200)
  @ApiOperation({ operationId: 'WorkshopController_copyHolidaysFromSite' })
  @ApiOkResponse({ type: CopyHolidaysFromSiteResponseDto })
  copyHolidaysFromSite(@Body() dto: CopyFromSiteDto) {
    return this.siteCopyService.copyHolidays(dto.sourceSiteId);
  }

  @Patch(':id')
  @ApiOperation({ operationId: 'WorkshopController_updateHoliday' })
  @ApiOkResponse({ type: WorkshopHolidayDto })
  updateHoliday(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: UpdateWorkshopHolidayDto,
  ) {
    return this.holidayService.updateHoliday(id, dto);
  }

  @Delete(':id')
  @HttpCode(200)
  @ApiOperation({ operationId: 'WorkshopController_deleteHoliday' })
  @ApiOkResponse({ type: HolidayLeaveRecalcDto })
  deleteHoliday(@Param('id', ResourceIdPipe) id: string) {
    return this.holidayService.deleteHoliday(id);
  }
}
