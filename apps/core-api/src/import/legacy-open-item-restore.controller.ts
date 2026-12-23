import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  OpenItemRestoreResponseDto,
  RestoreOpenItemSnapshotDto,
} from './dto/restore-open-item-snapshot.dto.js';
import { LegacyOpenItemRestoreService } from './legacy-open-item-restore.service.js';

@ApiTags('imports')
@UseGuards(PermissionGuard)
@Controller('imports')
export class LegacyOpenItemRestoreController {
  constructor(private readonly service: LegacyOpenItemRestoreService) {}

  @Get(':id/restore-previous')
  @ApiOperation({
    summary: 'Preview restoring the previous open item snapshot',
  })
  @ApiOkResponse({ type: OpenItemRestoreResponseDto })
  previewRestore(@Param('id', ResourceIdPipe) id: string) {
    return this.service.preview(id);
  }

  @Post(':id/restore-previous')
  @HttpCode(200)
  @ApiOperation({ summary: 'Restore the previous open item snapshot' })
  @ApiOkResponse({ type: OpenItemRestoreResponseDto })
  restorePrevious(
    @Param('id', ResourceIdPipe) id: string,
    @Body() body: RestoreOpenItemSnapshotDto,
  ) {
    return this.service.restore(id, body.previousRunId);
  }
}
