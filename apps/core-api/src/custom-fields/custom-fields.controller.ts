import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { CustomFieldsEnabledGuard } from './custom-fields-enabled.guard.js';
import { CustomFieldsService } from './custom-fields.service.js';
import {
  CreateCustomFieldDefinitionDto,
  CustomFieldDefinitionResponseDto,
  CustomFieldUsageResponseDto,
  ListCustomFieldDefinitionsQueryDto,
  ReorderCustomFieldDefinitionsDto,
  UpdateCustomFieldDefinitionDto,
} from './dto/custom-field.dto.js';
import { PermissionGuard } from '../permissions/permission.guard.js';

@Controller('custom-fields')
@UseGuards(CustomFieldsEnabledGuard, PermissionGuard)
export class CustomFieldsController {
  constructor(private readonly customFieldsService: CustomFieldsService) {}

  @Get('definitions')
  @ApiOperation({ summary: 'List custom field definitions for the tenant' })
  @ApiOkResponse({ type: [CustomFieldDefinitionResponseDto] })
  listDefinitions(@Query() query: ListCustomFieldDefinitionsQueryDto) {
    return this.customFieldsService.listDefinitions(
      query.entity,
      query.includeArchived ?? false,
    );
  }

  @Get('definitions/export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header(
    'Content-Disposition',
    'attachment; filename="custom-fields-catalogue.csv"',
  )
  @ApiOperation({
    summary: 'Export custom field catalogue CSV for Art. 30(1) record',
  })
  @ApiOkResponse({ schema: { type: 'string' } })
  exportCatalogue() {
    return this.customFieldsService.exportCatalogueCsv();
  }

  @Get('definitions/:id/usage')
  @ApiOperation({
    summary:
      'Count the records holding a value of a custom field (OWNER/ADMIN)',
  })
  @ApiOkResponse({ type: CustomFieldUsageResponseDto })
  getUsage(@Param('id', ResourceIdPipe) id: string) {
    return this.customFieldsService.getUsage(id);
  }

  @Post('definitions')
  @ApiOperation({ summary: 'Create a custom field definition (OWNER/ADMIN)' })
  @ApiCreatedResponse({ type: CustomFieldDefinitionResponseDto })
  createDefinition(@Body() dto: CreateCustomFieldDefinitionDto) {
    return this.customFieldsService.createDefinition(dto);
  }

  @Patch('definitions/:id')
  @ApiOperation({ summary: 'Update a custom field definition (OWNER/ADMIN)' })
  @ApiOkResponse({ type: CustomFieldDefinitionResponseDto })
  updateDefinition(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: UpdateCustomFieldDefinitionDto,
  ) {
    return this.customFieldsService.updateDefinition(id, dto);
  }

  @Post('definitions/reorder')
  @ApiOperation({ summary: 'Reorder custom field definitions (OWNER/ADMIN)' })
  @ApiOkResponse({ type: [CustomFieldDefinitionResponseDto] })
  reorderDefinitions(@Body() dto: ReorderCustomFieldDefinitionsDto) {
    return this.customFieldsService.reorderDefinitions(dto);
  }
}
