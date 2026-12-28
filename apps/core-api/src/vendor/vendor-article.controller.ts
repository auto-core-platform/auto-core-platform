import {
  Body,
  Controller,
  Delete,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { VendorArticleResponseDto } from './dto/vendor-article-response.dto.js';
import {
  CreateVendorArticleDto,
  UpdateVendorArticleDto,
} from './dto/vendor-article.dto.js';
import { VendorArticleService } from './vendor-article.service.js';

@Controller('vendors/:id/articles')
@UseGuards(PermissionGuard)
export class VendorArticleController {
  constructor(private readonly articles: VendorArticleService) {}

  @Post()
  @ApiCreatedResponse({ type: VendorArticleResponseDto })
  create(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: CreateVendorArticleDto,
  ) {
    return this.articles.create(id, dto);
  }

  @Patch(':articleId')
  @ApiOkResponse({ type: VendorArticleResponseDto })
  update(
    @Param('id', ResourceIdPipe) id: string,
    @Param('articleId', ResourceIdPipe) articleId: string,
    @Body() dto: UpdateVendorArticleDto,
  ) {
    return this.articles.update(id, articleId, dto);
  }

  @Delete(':articleId')
  @HttpCode(204)
  @ApiNoContentResponse()
  remove(
    @Param('id', ResourceIdPipe) id: string,
    @Param('articleId', ResourceIdPipe) articleId: string,
  ) {
    return this.articles.remove(id, articleId);
  }
}
