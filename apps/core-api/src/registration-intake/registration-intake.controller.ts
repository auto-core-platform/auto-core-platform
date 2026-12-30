import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  UploadedFiles,
  UseInterceptors,
  UseGuards,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiConsumes,
  ApiHeader,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { RequireCapability } from '../common/country-pack/effective-capabilities.guard.js';
import { RegistrationIntakeService } from './registration-intake.service.js';
import { RegistrationIntakeUploadInterceptor } from './registration-intake-upload.interceptor.js';
import {
  REGISTRATION_INTAKE_MAX_BYTES_PER_FILE,
  REGISTRATION_INTAKE_MAX_FILES,
} from './registration-intake-limits.js';
import { ApplyRegistrationIntakeDto } from './dto/apply-registration-intake.dto.js';
import { CreateRegistrationIntakeOrderDto } from './dto/create-registration-intake-order.dto.js';
import { RegistrationIntakeAvailabilityDto } from './dto/registration-intake-availability.dto.js';
import { registrationIdMismatch } from './registration-intake.errors.js';
import {
  coerceRegistrationIntakeSides,
  coerceRegistrationIntakeUploadFiles,
} from './registration-intake-upload.validation.js';

@ApiTags('workshop')
@ApiBearerAuth()
@UseGuards(PermissionGuard)
@Controller('workshop/registration-intakes')
export class RegistrationIntakeController {
  constructor(private readonly registrationIntake: RegistrationIntakeService) {}

  @Post()
  @ApiConsumes('multipart/form-data')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @UseInterceptors(
    RegistrationIntakeUploadInterceptor,
    FilesInterceptor('files', REGISTRATION_INTAKE_MAX_FILES, {
      limits: { fileSize: REGISTRATION_INTAKE_MAX_BYTES_PER_FILE },
    }),
  )
  create(
    @UploadedFiles() filesRaw: unknown,
    @Body('sides') sidesRaw: unknown,
    @Headers('idempotency-key') idempotencyKey: string,
  ) {
    const files = coerceRegistrationIntakeUploadFiles(filesRaw);
    const sides = coerceRegistrationIntakeSides(sidesRaw, files.length);
    return this.registrationIntake.create(
      files,
      sides,
      typeof idempotencyKey === 'string' ? idempotencyKey : '',
    );
  }

  @Get('availability')
  @ApiOkResponse({ type: RegistrationIntakeAvailabilityDto })
  availability() {
    return this.registrationIntake.availability();
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.registrationIntake.get(id);
  }

  @Post(':id/apply')
  @HttpCode(200)
  apply(@Param('id') id: string, @Body() dto: ApplyRegistrationIntakeDto) {
    if (dto.intakeId && dto.intakeId !== id) {
      throw registrationIdMismatch();
    }
    return this.registrationIntake.apply(id, dto);
  }

  @Post(':id/order')
  @HttpCode(200)
  @RequireCapability('pickerl57a', { bodyFlag: 'createPickerlTask' })
  order(
    @Param('id') id: string,
    @Body() dto: CreateRegistrationIntakeOrderDto,
  ) {
    return this.registrationIntake.createOrder(id, dto);
  }

  @Post(':id/abort')
  @HttpCode(200)
  abort(@Param('id') id: string) {
    return this.registrationIntake.abort(id);
  }

  @Post(':id/purge-bytes')
  purgeBytes(@Param('id') id: string) {
    return this.registrationIntake.purgeBytes(id);
  }

  @Delete(':id')
  @HttpCode(204)
  async delete(@Param('id') id: string): Promise<void> {
    await this.registrationIntake.delete(id);
  }
}
