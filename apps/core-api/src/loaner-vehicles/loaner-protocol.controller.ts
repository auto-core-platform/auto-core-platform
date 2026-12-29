import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseEnumPipe,
  Post,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { LoanerProtocolPhase } from '@prisma/client';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  LoanerProtocolResponseDto,
  LoanerTermsInputDto,
  LoanerTermsResponseDto,
  SignLoanerProtocolDto,
} from './dto/loaner-protocol.dto.js';
import { LoanerProtocolService } from './loaner-protocol.service.js';
import { LoanerTermsService } from './loaner-terms.service.js';

@ApiTags('Workshop')
@UseGuards(PermissionGuard)
@Controller('workshop/loaner-bookings')
export class LoanerProtocolController {
  constructor(private readonly protocolService: LoanerProtocolService) {}

  @Get(':id/protocol')
  @ApiOkResponse({ type: LoanerProtocolResponseDto })
  getProtocol(@Param('id', ResourceIdPipe) id: string) {
    return this.protocolService.getProtocol(id);
  }

  @Post(':id/signatures')
  @HttpCode(201)
  @ApiCreatedResponse({ type: LoanerProtocolResponseDto })
  sign(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: SignLoanerProtocolDto,
  ) {
    return this.protocolService.sign(id, dto);
  }

  @Get(':id/signatures/:phase/pdf')
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async pdf(
    @Param('id', ResourceIdPipe) id: string,
    @Param('phase', new ParseEnumPipe(LoanerProtocolPhase))
    phase: LoanerProtocolPhase,
  ): Promise<StreamableFile> {
    const { filename, pdf } = await this.protocolService.getSignedPdf(
      id,
      phase,
    );
    return new StreamableFile(pdf, {
      type: 'application/pdf',
      disposition: `inline; filename="${filename}"`,
      length: pdf.length,
    });
  }
}

@ApiTags('Workshop')
@UseGuards(PermissionGuard)
@Controller('workshop/loaner-terms')
export class LoanerTermsController {
  constructor(private readonly termsService: LoanerTermsService) {}

  @Get()
  @ApiOkResponse({ type: LoanerTermsResponseDto })
  getCurrent(@Query('legalEntityId', ResourceIdPipe) legalEntityId: string) {
    return this.termsService.getCurrent(legalEntityId);
  }

  @Post()
  @HttpCode(201)
  @ApiCreatedResponse({ type: LoanerTermsResponseDto })
  approve(@Body() dto: LoanerTermsInputDto) {
    return this.termsService.approve(dto);
  }
}
