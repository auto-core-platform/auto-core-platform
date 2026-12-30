import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Post,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { MechanicAccessible } from '../common/decorators/mechanic-accessible.decorator.js';
import { SearchQueryDto } from './dto/search-query.dto.js';
import { SearchResponseDto } from './dto/search-response.dto.js';
import { SearchService } from './search.service.js';

const SEARCH_STREAM_CONTENT_TYPE = 'application/x-ndjson';

@ApiTags('search')
@UseGuards(PermissionGuard)
@Controller('search')
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  /**
   * TECH sessions reach this route on purpose; SearchService restricts them to
   * the types and fields their role may see.
   */
  @Get()
  @MechanicAccessible()
  @ApiOkResponse({ type: SearchResponseDto })
  search(@Query() query: SearchQueryDto): Promise<SearchResponseDto> {
    return this.searchService.search(query);
  }

  @Post('stream')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @MechanicAccessible()
  @ApiOkResponse({
    content: {
      [SEARCH_STREAM_CONTENT_TYPE]: {
        schema: {
          type: 'string',
          description:
            'UTF-8 newline-delimited JSON. Each line is a SearchGroupDto, sent when its provider completes.',
        },
      },
    },
  })
  async stream(@Body() query: SearchQueryDto): Promise<StreamableFile> {
    const stream = await this.searchService.stream(query);
    return new StreamableFile(stream, {
      type: `${SEARCH_STREAM_CONTENT_TYPE}; charset=utf-8`,
    });
  }
}
