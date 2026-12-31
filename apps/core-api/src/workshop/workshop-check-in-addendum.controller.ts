import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  Post,
  Res,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { MAX_IMAGE_BYTES } from '../mechanic/dto/media.dto.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  CreateWorkshopCheckInAddendumBodyDto,
  CreateWorkshopCheckInAddendumDto,
  WorkshopCheckInAddendumDto,
  WorkshopCheckInAddendumListDto,
} from './dto/workshop-check-in-addendum.dto.js';
import {
  WorkshopCheckInAddendumService,
  type CheckInAddendumFiles,
} from './workshop-check-in-addendum.service.js';
import { CHECK_IN_MAX_ADDENDUM_PHOTOS } from './workshop-check-in.rules.js';

/** Additions to a completed check-in (AUT-3916). No update or delete route. */
@ApiTags('Workshop')
@Controller('workshop/orders/:orderId/check-in/addenda')
@UseGuards(PermissionGuard)
export class WorkshopCheckInAddendumController {
  constructor(private readonly addenda: WorkshopCheckInAddendumService) {}

  @Get()
  @ApiOkResponse({ type: WorkshopCheckInAddendumListDto })
  list(
    @Param('orderId', ResourceIdPipe) orderId: string,
  ): Promise<WorkshopCheckInAddendumListDto> {
    return this.addenda.list(orderId);
  }

  @Post()
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'photos', maxCount: CHECK_IN_MAX_ADDENDUM_PHOTOS },
        { name: 'signature', maxCount: 1 },
      ],
      {
        limits: {
          files: CHECK_IN_MAX_ADDENDUM_PHOTOS + 1,
          fileSize: Math.min(MAX_IMAGE_BYTES, 10 * 1024 * 1024),
        },
      },
    ),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: CreateWorkshopCheckInAddendumBodyDto })
  @ApiCreatedResponse({ type: WorkshopCheckInAddendumDto })
  @ApiOkResponse({ type: WorkshopCheckInAddendumDto })
  async create(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Body() dto: CreateWorkshopCheckInAddendumDto,
    @UploadedFiles() files: CheckInAddendumFiles | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<WorkshopCheckInAddendumDto> {
    const result = await this.addenda.create(orderId, dto, files ?? {});
    res.status(result.created ? HttpStatus.CREATED : HttpStatus.OK);
    return result.body;
  }
}
