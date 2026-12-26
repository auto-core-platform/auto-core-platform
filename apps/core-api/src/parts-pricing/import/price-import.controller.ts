import {
  Controller,
  Inject,
  Post,
  Query,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { PriceImportResultDto } from './price-import.dto.js';
import { PRICE_IMPORT_FILES } from './price-import.files.js';
import {
  PriceImportService,
  type PriceImportUploads,
} from './price-import.service.js';

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const FIELDS = Object.keys(PRICE_IMPORT_FILES).map((name) => ({
  name,
  maxCount: 1,
}));

@ApiTags('parts-pricing')
@UseGuards(PermissionGuard)
@Controller('parts-price-import')
export class PriceImportController {
  constructor(
    @Inject(PriceImportService) private readonly service: PriceImportService,
  ) {}

  @Post()
  @UseInterceptors(
    FileFieldsInterceptor(FIELDS, { limits: { fileSize: MAX_FILE_BYTES } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: Object.fromEntries(
        FIELDS.map(({ name }) => [name, { type: 'string', format: 'binary' }]),
      ),
    },
  })
  @ApiQuery({ name: 'apply', required: false, enum: ['true', 'false'] })
  @ApiCreatedResponse({ type: PriceImportResultDto })
  run(
    @UploadedFiles() files: PriceImportUploads | undefined,
    @Query('apply') apply?: string,
  ) {
    return this.service.run(files ?? {}, apply === 'true');
  }
}
