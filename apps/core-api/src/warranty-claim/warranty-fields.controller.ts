import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  UnprocessableEntityException,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import {
  ImportWarrantyAnswersDto,
  WarrantyAnswerImportResponseDto,
  WarrantyBrandConfigDto,
  WarrantyBrandSettingListResponseDto,
  WarrantyBrandSettingResponseDto,
  WarrantyClaimFieldsResponseDto,
  WarrantyReadinessResponseDto,
} from './dto/warranty-setting.dto.js';
import { WARRANTY_ANSWER_INVALID } from './warranty-answer.parse.js';
import { WarrantyAnswerService } from './warranty-answer.service.js';
import { WarrantyClaimFieldsService } from './warranty-claim-fields.service.js';
import { WarrantySettingService } from './warranty-setting.service.js';

const MAX_ANSWER_FILE_BYTES = 1_000_000;

@ApiTags('Workshop')
@UseGuards(PermissionGuard)
@Controller('workshop')
export class WarrantyFieldsController {
  constructor(
    private readonly settings: WarrantySettingService,
    private readonly claimFields: WarrantyClaimFieldsService,
    private readonly answers: WarrantyAnswerService,
  ) {}

  @Get('warranty-settings')
  @ApiOkResponse({ type: WarrantyBrandSettingListResponseDto })
  listSettings() {
    return this.settings.list();
  }

  @Put('warranty-settings/:brandId')
  @ApiOkResponse({ type: WarrantyBrandSettingResponseDto })
  saveSetting(
    @Param('brandId', ParseIntPipe) brandId: number,
    @Body() dto: WarrantyBrandConfigDto,
  ) {
    return this.settings.save(brandId, dto);
  }

  @Delete('warranty-settings/:brandId')
  @HttpCode(204)
  @ApiNoContentResponse()
  removeSetting(
    @Param('brandId', ParseIntPipe) brandId: number,
  ): Promise<void> {
    return this.settings.remove(brandId);
  }

  @Get('orders/:orderId/warranty-readiness')
  @ApiOkResponse({ type: WarrantyReadinessResponseDto })
  readiness(@Param('orderId', ResourceIdPipe) orderId: string) {
    return this.claimFields.readiness(orderId);
  }

  @Get('orders/:orderId/warranty-claims/:claimId/fields')
  @ApiOkResponse({ type: WarrantyClaimFieldsResponseDto })
  fields(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Param('claimId', ResourceIdPipe) claimId: string,
  ) {
    return this.claimFields.fields(orderId, claimId);
  }

  @Get('orders/:orderId/warranty-claims/:claimId/transfer-file')
  @Header('Cache-Control', 'no-store')
  @ApiProduces('text/csv')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  transferFile(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Param('claimId', ResourceIdPipe) claimId: string,
  ) {
    return this.claimFields.transferFile(orderId, claimId);
  }

  @Post('warranty-answers')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_ANSWER_FILE_BYTES } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['brandId', 'file'],
      properties: {
        brandId: { type: 'integer' },
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  @ApiCreatedResponse({ type: WarrantyAnswerImportResponseDto })
  importAnswers(
    @Body() dto: ImportWarrantyAnswersDto,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    if (!file) {
      throw new UnprocessableEntityException({
        code: WARRANTY_ANSWER_INVALID,
        message: 'Choose an answer file.',
      });
    }
    return this.answers.import(dto.brandId, file.buffer);
  }
}
