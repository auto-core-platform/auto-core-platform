import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { ZodError } from 'zod';
import type { AgentActionLogService } from '../agent-action-log/agent-action-log.service.js';
import type { McpReportReadService } from './mcp-report-read.service.js';
import type { McpStockReadService } from './mcp-stock-read.service.js';
import { createMcpToolCallback } from './mcp-tool-callback.js';
import { McpReadToolService } from './mcp-read-tool.service.js';
import {
  HANDLER_SPEC_CONTEXT,
  expectAutoReadRecorded,
  handlerSpecActionLog,
} from './mcp-tool-handler.spec.support.js';
import { McpToolHandlerService } from './mcp-tool-handler.service.js';
import type { McpWritePipelineService } from './mcp-write-pipeline.service.js';
import { passThroughCostVisibility } from './mcp-cost-visibility.spec.support.js';

const VEHICLE_ID = '00000000-0000-4000-8000-0000000000c1';
const SITE_ID = '00000000-0000-4000-8000-0000000000a9';

const EMPTY_RESULT = {
  data: [],
  meta: { total: 0, page_size: 10, next_cursor: null },
};

/** AUT-461 report reads routed through the handler: each is an AUTO read and rejects bad input before any read. */
describe('McpToolHandlerService AUT-461 report reads', () => {
  const context = HANDLER_SPEC_CONTEXT;

  let handler: McpToolHandlerService;
  let agentActionLog: { record: Mock };
  let reportReads: {
    getWorkshopKpiReport: Mock;
    getRevenueReport: Mock;
    listPickerlDue: Mock;
    getNovaPreview: Mock;
  };
  let stockReads: {
    vehicleStockAgeReport: Mock;
    vehicleStockMarginReport: Mock;
  };

  beforeEach(() => {
    agentActionLog = handlerSpecActionLog();
    reportReads = {
      getWorkshopKpiReport: vi.fn().mockResolvedValue({ site_id: SITE_ID }),
      getRevenueReport: vi.fn().mockResolvedValue({ site_id: SITE_ID }),
      listPickerlDue: vi.fn().mockResolvedValue(EMPTY_RESULT),
      getNovaPreview: vi.fn().mockResolvedValue({ vehicle_id: VEHICLE_ID }),
    };
    stockReads = {
      vehicleStockAgeReport: vi.fn().mockResolvedValue(EMPTY_RESULT),
      vehicleStockMarginReport: vi.fn().mockResolvedValue(EMPTY_RESULT),
    };
    const unused = {} as never;

    const readTools = new McpReadToolService(
      unused,
      unused,
      unused,
      unused,
      unused,
      stockReads as unknown as McpStockReadService,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      reportReads as unknown as McpReportReadService,
      unused,
      unused,
    );
    handler = new McpToolHandlerService(
      agentActionLog as unknown as AgentActionLogService,
      {} as unknown as McpWritePipelineService,
      unused,
      readTools,
      passThroughCostVisibility,
    );
  });

  it.each([
    [
      'get_workshop_kpi_report',
      { from: '2026-10-01', to: '2026-10-31', site_id: SITE_ID },
      'getWorkshopKpiReport',
    ],
    [
      'get_revenue_report',
      { from: '2026-10-01', to: '2026-10-31', site_id: SITE_ID },
      'getRevenueReport',
    ],
    ['list_pickerl_due', { window: 60 }, 'listPickerlDue'],
    [
      'get_nova_preview',
      { vehicle_id: VEHICLE_ID, net_price_eur: '12000.00' },
      'getNovaPreview',
    ],
    [
      'get_vehicle_stock_age_report',
      { from: '2026-07-01', to: '2026-07-31' },
      'vehicleStockAgeReport',
    ],
    [
      'get_vehicle_stock_margin_report',
      { from: '2026-10-01', to: '2026-10-31' },
      'vehicleStockMarginReport',
    ],
  ] as const)(
    'records %s as an AUTO agent action row and returns the read result',
    async (toolName, args, method) => {
      const reads = toolName.startsWith('get_vehicle_stock')
        ? stockReads
        : reportReads;

      const result = await handler.executeTool(toolName, args, context);

      expectAutoReadRecorded(agentActionLog, toolName, args);
      expect(reads[method as keyof typeof reads]).toHaveBeenCalledTimes(1);
      expect(result).toBeDefined();
    },
  );

  it('passes the parsed Pickerl window and page to the read service', async () => {
    await handler.executeTool(
      'list_pickerl_due',
      { window: 90, pageSize: 25 },
      context,
    );

    expect(reportReads.listPickerlDue).toHaveBeenCalledWith({
      window: 90,
      pageSize: 25,
    });
  });

  it('passes the parsed stock-in window, site, and cursor to the stock age report', async () => {
    await handler.executeTool(
      'get_vehicle_stock_age_report',
      {
        from: '2026-07-01',
        to: '2026-07-31',
        site_id: SITE_ID,
        pageSize: 5,
        cursor: 'MjU',
      },
      context,
    );

    expect(stockReads.vehicleStockAgeReport).toHaveBeenCalledWith({
      from: '2026-07-01',
      to: '2026-07-31',
      site_id: SITE_ID,
      pageSize: 5,
      cursor: 'MjU',
    });
  });

  it.each([
    ['list_pickerl_due', { window: 45 }],
    ['list_pickerl_due', { pageSize: 26 }],
    ['list_pickerl_due', { cursor: 'not a cursor!' }],
    [
      'get_nova_preview',
      { vehicle_id: 'vehicle-1', net_price_eur: '12000.00' },
    ],
    ['get_nova_preview', { vehicle_id: VEHICLE_ID, net_price_eur: '12000,00' }],
    ['get_workshop_kpi_report', { from: '2026-10-01' }],
    ['get_workshop_kpi_report', { from: '2026-10-31', to: '2026-10-01' }],
    ['get_revenue_report', { from: '2026-10-01' }],
    ['get_revenue_report', { from: '2025-01-01', to: '2026-01-02' }],
    ['get_vehicle_stock_age_report', { pageSize: 26 }],
    ['get_vehicle_stock_age_report', { from: '2026-07-01' }],
    [
      'get_vehicle_stock_margin_report',
      { from: '2026-10-01', to: '2026-10-31', pageSize: 26 },
    ],
    ['get_vehicle_stock_margin_report', { from: '2026-10-01' }],
  ] as const)('rejects %s with %j before any read', async (toolName, args) => {
    await expect(
      handler.executeTool(toolName, args, context),
    ).rejects.toBeInstanceOf(ZodError);

    expect(reportReads.getWorkshopKpiReport).not.toHaveBeenCalled();
    expect(reportReads.getRevenueReport).not.toHaveBeenCalled();
    expect(reportReads.listPickerlDue).not.toHaveBeenCalled();
    expect(reportReads.getNovaPreview).not.toHaveBeenCalled();
    expect(stockReads.vehicleStockAgeReport).not.toHaveBeenCalled();
    expect(stockReads.vehicleStockMarginReport).not.toHaveBeenCalled();
  });

  it.each([
    ['get_revenue_report', { from: '2026-10-31', to: '2026-10-01' }],
    ['get_revenue_report', { from: '2025-01-01', to: '2026-02-05' }],
    ['get_workshop_kpi_report', { from: '2026-10-31', to: '2026-10-01' }],
  ] as const)(
    'AUT-2574: %s with %j answers a short period message without the entered values',
    async (toolName, args) => {
      const callback = createMcpToolCallback(
        toolName,
        {
          agentId: context.agentId,
          onBehalfOfUserId: context.onBehalfOfUserId,
          authorize: async () => undefined,
        },
        (name, input, ctx) => handler.executeTool(name, input, ctx),
      );

      const error = await callback(args).catch((e: unknown) => e as Error);

      expect(error).toBeInstanceOf(Error);
      const message = (error as Error).message;
      expect(message).toBe(
        'Ungültiger Zeitraum: Feld „from“ liegt nach „to“ oder der Zeitraum ist zu lang',
      );
      expect(message).not.toMatch(/2025|2026|issues|\[\{/);
    },
  );
});
