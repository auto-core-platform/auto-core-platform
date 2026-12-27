import {
  Body,
  Controller,
  DefaultValuePipe,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiNoContentResponse,
  ApiOkResponse,
  ApiProduces,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import {
  ApproveSupplierReturnDto,
  CloseSupplierReturnLineDto,
  CreateSupplierReturnDto,
  CreditSupplierReturnDto,
  ResolveSupplierReturnDto,
  SaveSupplierReturnRuleDto,
  SendSupplierReturnDto,
  SupplierReturnChannelDto,
  SupplierReturnDto,
  SupplierReturnListDto,
  SupplierReturnRuleDto,
} from '../dto/supplier-return.dto.js';
import { SupplierReturnDispatchService } from './supplier-return-dispatch.service.js';
import { SupplierReturnRulesService } from './supplier-return-rules.service.js';
import { SupplierReturnService } from './supplier-return.service.js';

@ApiTags('supplier-returns')
@Controller('supplier-returns')
@UseGuards(PermissionGuard)
export class SupplierReturnController {
  constructor(
    private readonly service: SupplierReturnService,
    private readonly dispatch: SupplierReturnDispatchService,
    private readonly rules: SupplierReturnRulesService,
  ) {}

  @Get()
  @ApiQuery({ name: 'openOnly', required: false, schema: { type: 'boolean' } })
  @ApiQuery({ name: 'page', required: false, schema: { type: 'integer' } })
  @ApiOkResponse({ type: SupplierReturnListDto })
  list(
    @Query('openOnly') openOnly?: string,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page = 1,
  ) {
    return this.service.list(openOnly === 'true', Math.max(page, 1));
  }

  @Get('rules')
  @ApiQuery({ name: 'vendorId', required: true, schema: { type: 'string' } })
  @ApiOkResponse({ type: [SupplierReturnRuleDto] })
  listRules(@Query('vendorId', ResourceIdPipe) vendorId: string) {
    return this.rules.list(vendorId);
  }

  @Put('rules')
  @ApiOkResponse({ type: [SupplierReturnRuleDto] })
  saveRule(@Body() dto: SaveSupplierReturnRuleDto) {
    return this.rules.save(dto);
  }

  @Delete('rules/:id')
  @HttpCode(204)
  @ApiNoContentResponse()
  removeRule(@Param('id', ResourceIdPipe) id: string) {
    return this.rules.remove(id);
  }

  @Post()
  @ApiOkResponse({ type: SupplierReturnDto })
  @HttpCode(200)
  create(@Body() dto: CreateSupplierReturnDto) {
    return this.service.create(dto);
  }

  @Get(':id')
  @ApiOkResponse({ type: SupplierReturnDto })
  get(@Param('id', ResourceIdPipe) id: string) {
    return this.service.get(id);
  }

  @Get(':id/channel')
  @ApiOkResponse({ type: SupplierReturnChannelDto })
  channel(@Param('id', ResourceIdPipe) id: string) {
    return this.dispatch.channel(id);
  }

  @Get(':id/pdf')
  @ApiQuery({ name: 'language', required: false, schema: { type: 'string' } })
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async pdf(
    @Param('id', ResourceIdPipe) id: string,
    @Query('language') language: string | undefined,
    @Res() res: Response,
  ) {
    const { filename, pdf } = await this.dispatch.pdf(
      id,
      language === 'en' ? 'en' : 'de',
    );
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${filename}"`,
      'Cache-Control': 'private, no-store',
    });
    res.end(pdf);
  }

  @Get(':id/file')
  @ApiProduces('text/plain')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async file(@Param('id', ResourceIdPipe) id: string, @Res() res: Response) {
    const { filename, content, charset } = await this.dispatch.file(id);
    res.set({
      'Content-Type': `text/plain; charset=${charset}`,
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'private, no-store',
    });
    res.end(content);
  }

  @Post(':id/approval')
  @HttpCode(200)
  @ApiOkResponse({ type: SupplierReturnDto })
  approve(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: ApproveSupplierReturnDto,
  ) {
    return this.service.approve(id, dto);
  }

  @Post(':id/send')
  @HttpCode(200)
  @ApiOkResponse({ type: SupplierReturnDto })
  send(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: SendSupplierReturnDto,
  ) {
    return this.dispatch.send(id, dto);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOkResponse({ type: SupplierReturnDto })
  cancel(@Param('id', ResourceIdPipe) id: string) {
    return this.service.cancel(id);
  }

  @Post(':id/resolve')
  @HttpCode(200)
  @ApiOkResponse({ type: SupplierReturnDto })
  resolve(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: ResolveSupplierReturnDto,
  ) {
    return this.service.resolve(id, dto);
  }

  @Post(':id/credits')
  @HttpCode(200)
  @ApiOkResponse({ type: SupplierReturnDto })
  credit(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: CreditSupplierReturnDto,
  ) {
    return this.service.credit(id, dto);
  }

  @Post(':id/lines/:lineId/close')
  @HttpCode(200)
  @ApiOkResponse({ type: SupplierReturnDto })
  closeLine(
    @Param('id', ResourceIdPipe) id: string,
    @Param('lineId', ResourceIdPipe) lineId: string,
    @Body() dto: CloseSupplierReturnLineDto,
  ) {
    return this.service.closeLine(id, lineId, dto.reason);
  }
}
