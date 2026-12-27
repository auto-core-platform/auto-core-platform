import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { PermissionGuard } from '../../../permissions/permission.guard.js';
import {
  GermanExportListQueryDto,
  GermanExportOverviewDto,
  GermanExportPeriodDto,
} from './german-export.dto.js';
import { GermanExportService } from './german-export.service.js';

@ApiTags('cash-registers')
@UseGuards(PermissionGuard)
@Controller('sites/:siteId/cash-register-exports')
export class GermanExportController {
  constructor(private readonly service: GermanExportService) {}

  @Get()
  @ApiOperation({
    summary:
      'Germany: export files and untransferred closings of a site (OWNER/ADMIN/ACCOUNTING)',
  })
  @ApiOkResponse({ type: GermanExportOverviewDto })
  list(
    @Param('siteId') siteId: string,
    @Query() query: GermanExportListQueryDto,
  ) {
    return this.service.overview(siteId, query.cursor);
  }

  @Post()
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Germany: create the DSFinV-K file and the TSE export of a period (OWNER/ADMIN/ACCOUNTING)',
  })
  @ApiOkResponse({ type: GermanExportOverviewDto })
  create(
    @Param('siteId') siteId: string,
    @Body() period: GermanExportPeriodDto,
  ) {
    return this.service.create(siteId, period);
  }

  @Get(':fileId/download')
  @ApiOperation({
    summary: 'Germany: download an archived file (OWNER/ADMIN/ACCOUNTING)',
  })
  @ApiProduces('application/octet-stream')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async download(
    @Param('siteId') siteId: string,
    @Param('fileId') fileId: string,
  ) {
    const file = await this.service.download(siteId, fileId);
    return new StreamableFile(file.content, {
      type: 'application/octet-stream',
      disposition: `attachment; filename="${file.filename}"`,
    });
  }

  @Post('closings/:closingId/resend')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Germany: send a refused closing to the DSFinV-K service again (OWNER/ADMIN)',
  })
  @ApiOkResponse({ type: GermanExportOverviewDto })
  resend(
    @Param('siteId') siteId: string,
    @Param('closingId') closingId: string,
  ) {
    return this.service.resend(siteId, closingId);
  }
}
