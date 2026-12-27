import './mcp-tool-descriptions.bootstrap.js';
import { Module } from '@nestjs/common';
import { LaborRateChangeApplier } from '../labor/labor-rate-change.applier.js';
import { McpController } from './mcp.controller.js';
import { MCP_NEST_IMPORTS } from './mcp-nest.imports.js';
import { MCP_NEST_PROVIDERS } from './mcp-nest.providers.js';
import { McpPublicApiWriteService } from './mcp-public-api-write.service.js';

@Module({
  imports: MCP_NEST_IMPORTS,
  controllers: [McpController],
  providers: [...MCP_NEST_PROVIDERS, LaborRateChangeApplier],
  exports: [McpPublicApiWriteService],
})
export class McpModule {}
