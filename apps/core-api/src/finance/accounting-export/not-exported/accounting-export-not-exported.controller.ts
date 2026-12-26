import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiNoContentResponse, ApiOkResponse } from '@nestjs/swagger';
import { PermissionGuard } from '../../../permissions/permission.guard.js';
import {
  NotExportedControlSumDto,
  NotExportedItemDto,
  NotExportedListItemDto,
  NotExportedRowDto,
  NotExportedSummaryQueryDto,
  NotExportedTargetDto,
} from './accounting-export-not-exported.dto.js';
import { AccountingExportNotExportedService } from './accounting-export-not-exported.service.js';

@UseGuards(PermissionGuard)
@Controller('finance/accounting-export-not-exported')
export class AccountingExportNotExportedController {
  constructor(private readonly service: AccountingExportNotExportedService) {}

  @Get()
  @ApiOkResponse({ type: [NotExportedRowDto] })
  summary(@Query() query: NotExportedSummaryQueryDto) {
    return this.service.getSummary(query);
  }

  @Get('items')
  @ApiOkResponse({ type: [NotExportedItemDto] })
  items(@Query() query: NotExportedTargetDto) {
    return this.service.getItems(query);
  }

  @Get('list')
  @ApiOkResponse({ type: [NotExportedListItemDto] })
  list(@Query() query: NotExportedSummaryQueryDto) {
    return this.service.getList(query);
  }

  @Get('control-sums')
  @ApiOkResponse({ type: [NotExportedControlSumDto] })
  controlSums(@Query() query: NotExportedSummaryQueryDto) {
    return this.service.getControlSums(query);
  }

  @Put('mark')
  @HttpCode(204)
  @ApiNoContentResponse()
  mark(@Body() body: NotExportedTargetDto) {
    return this.service.mark(body);
  }

  @Delete('mark')
  @HttpCode(204)
  @ApiNoContentResponse()
  unmark(@Query() query: NotExportedTargetDto) {
    return this.service.unmark(query);
  }
}
