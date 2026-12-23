import {
  Body,
  Controller,
  Get,
  Param,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  LoanerDriverRecordDto,
  LoanerDriverRecordListDto,
  LoanerDriverRecordQueryDto,
  SetLoanerDriverHoldDto,
} from './dto/loaner-driver-record.dto.js';
import { LoanerDriverRecordsService } from './loaner-driver-records.service.js';

@ApiTags('Workshop')
@UseGuards(PermissionGuard)
@Controller('workshop/loaner-driver-records')
export class LoanerDriverRecordsController {
  constructor(private readonly records: LoanerDriverRecordsService) {}

  @Get()
  @ApiOkResponse({ type: LoanerDriverRecordListDto })
  list(@Query() query: LoanerDriverRecordQueryDto) {
    return this.records.list(query);
  }

  @Put(':id/hold')
  @ApiOkResponse({ type: LoanerDriverRecordDto })
  setHold(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: SetLoanerDriverHoldDto,
  ) {
    return this.records.setHold(id, dto.reason);
  }
}
