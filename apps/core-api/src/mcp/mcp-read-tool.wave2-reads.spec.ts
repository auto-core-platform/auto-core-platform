import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ZodError } from 'zod';
import type { AgentActionLogService } from '../agent-action-log/agent-action-log.service.js';
import { McpToolHandlerWave2Wrapper } from './mcp-tool-handler.wave2-wrapper.js';
import { McpToolHandlerComplianceWrapper } from './mcp-tool-handler.compliance-wrapper.js';
import type { McpWave2ReadFacade } from './mcp-wave2-read.facade.js';
import {
  HANDLER_SPEC_CONTEXT,
  HANDLER_SPEC_EMPTY_PAGE,
  expectAutoReadRecorded,
  handlerSpecActionLog,
} from './mcp-tool-handler.spec.support.js';
import { McpToolHandlerService } from './mcp-tool-handler.service.js';
import { createMcpReadToolServiceForTest } from './mcp-read-tool.service.spec.support.js';
import type { McpWritePipelineService } from './mcp-write-pipeline.service.js';
import { passThroughCostVisibility } from './mcp-cost-visibility.spec.support.js';

const ORDER_ID = '00000000-0000-4000-8000-0000000000e1';

describe('McpToolHandlerService AUT-615 wave-2 reads', () => {
  const context = HANDLER_SPEC_CONTEXT;
  const emptyPage = {
    ...HANDLER_SPEC_EMPTY_PAGE,
    meta: { page_size: 10, next_cursor: null },
  };

  let handler: McpToolHandlerWave2Wrapper;
  let agentActionLog: { record: Mock };
  let wave2Reads: {
    listLoanerBookings: Mock;
    listEstimates: Mock;
    getEstimate: Mock;
    listEstimateLines: Mock;
    listOrderCommunications: Mock;
    getCheckIn: Mock;
    getStaffAvailability: Mock;
  };

  beforeEach(() => {
    agentActionLog = handlerSpecActionLog();
    wave2Reads = {
      listLoanerBookings: vi.fn().mockResolvedValue(emptyPage),
      listEstimates: vi.fn().mockResolvedValue(emptyPage),
      getEstimate: vi.fn().mockResolvedValue({ status: 'DRAFT' }),
      listEstimateLines: vi.fn().mockResolvedValue(emptyPage),
      listOrderCommunications: vi.fn().mockResolvedValue(emptyPage),
      getCheckIn: vi.fn().mockResolvedValue({ status: 'DRAFT' }),
      getStaffAvailability: vi.fn().mockResolvedValue({ employees: [] }),
    };
    const unused = {} as never;
    const coreHandler = new McpToolHandlerService(
      agentActionLog as unknown as AgentActionLogService,
      {} as unknown as McpWritePipelineService,
      unused,
      createMcpReadToolServiceForTest(),
      passThroughCostVisibility,
    );
    const compliance = new McpToolHandlerComplianceWrapper(
      coreHandler,
      agentActionLog as unknown as AgentActionLogService,
      unused,
      passThroughCostVisibility,
    );
    handler = new McpToolHandlerWave2Wrapper(
      compliance,
      agentActionLog as unknown as AgentActionLogService,
      wave2Reads as unknown as McpWave2ReadFacade,
      passThroughCostVisibility,
    );
  });

  it.each([
    ['list_loaner_bookings', { overdueOnly: true }, 'listLoanerBookings'],
    ['list_estimates', { customerId: ORDER_ID }, 'listEstimates'],
    ['get_estimate', { versionId: ORDER_ID }, 'getEstimate'],
    ['list_estimate_lines', { versionId: ORDER_ID }, 'listEstimateLines'],
    [
      'list_order_communications',
      { orderId: ORDER_ID },
      'listOrderCommunications',
    ],
    ['get_check_in', { orderId: ORDER_ID }, 'getCheckIn'],
    ['get_staff_availability', {}, 'getStaffAvailability'],
  ] as const)(
    'records %s as an AUTO agent action row',
    async (toolName, args, method) => {
      const result = await handler.executeTool(toolName, args, context);
      expectAutoReadRecorded(agentActionLog, toolName, args);
      expect(wave2Reads[method]).toHaveBeenCalledTimes(1);
      expect(result).toBeDefined();
    },
  );

  it('rejects page size above 25 before any read', async () => {
    await expect(
      handler.executeTool('list_estimates', { pageSize: 26 }, context),
    ).rejects.toBeInstanceOf(ZodError);
    expect(wave2Reads.listEstimates).not.toHaveBeenCalled();
  });

  it('answers a foreign or unknown estimate version with not found', async () => {
    wave2Reads.getEstimate.mockRejectedValue(
      new NotFoundException('Workshop estimate version not found'),
    );
    await expect(
      handler.executeTool('get_estimate', { versionId: ORDER_ID }, context),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('surfaces MCP not_permitted from get_staff_availability', async () => {
    wave2Reads.getStaffAvailability.mockRejectedValue(
      new ForbiddenException({
        code: 'not_permitted',
        message: 'Tenant admin access is required.',
      }),
    );
    await expect(
      handler.executeTool('get_staff_availability', {}, context),
    ).rejects.toMatchObject({
      response: { code: 'not_permitted' },
    });
  });
});
