import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation } from '@nestjs/swagger';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { CatalogItemLifecycleService } from './catalog-item-lifecycle.service.js';
import { CatalogItemLifecycleDto } from './dto/catalog-item-lifecycle.dto.js';

@Controller('inventory')
@UseGuards(PermissionGuard)
export class CatalogItemLifecycleController {
  constructor(private readonly lifecycle: CatalogItemLifecycleService) {}

  @Get(':id/lifecycle')
  @ApiOkResponse({ type: CatalogItemLifecycleDto })
  async describeItem(@Param('id', ResourceIdPipe) id: string) {
    return await this.lifecycle.describe(id);
  }

  @Post(':id/deactivate')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deactivateItem(@Param('id', ResourceIdPipe) id: string) {
    await this.lifecycle.setInactive(id, true);
  }

  @Post(':id/reactivate')
  @HttpCode(HttpStatus.NO_CONTENT)
  async reactivateItem(@Param('id', ResourceIdPipe) id: string) {
    await this.lifecycle.setInactive(id, false);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete a part without bookings, positions or orders',
  })
  async deleteItem(@Param('id', ResourceIdPipe) id: string) {
    await this.lifecycle.remove(id);
  }
}
