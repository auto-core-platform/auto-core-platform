import { describe, expect, it, vi } from 'vitest';
import type { SiteContextService } from '../common/services/site-context.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { McpDocumentReadService } from './mcp-document-read.service.js';
import { McpVehicleContextReadService } from './mcp-vehicle-context-read.service.js';
import type { McpVehicleContextSection } from './mcp-vehicle-context.mapper.js';
import type { VehiclePickerlBarrierService } from '../vehicle/vehicle-pickerl-barrier.service.js';

const VEHICLE_ID = '00000000-0000-4000-8000-0000000000d1';
const LOADER_FAILURE = new Error('section loader failed');

function buildService(failing: McpVehicleContextSection) {
  const empty = () => ({
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
    count: vi.fn().mockResolvedValue(0),
  });
  const prisma = {
    vehicle: {
      findFirst: vi.fn().mockResolvedValue({
        id: VEHICLE_ID,
        make: 'Testmarke',
        model: 'Modell T',
        year: 2020,
        plate: 'W-CTX 1',
        vin: 'VIN-CTX-1',
        first_registration_date: null,
      }),
    },
    vehicleInspectionRecord: empty(),
    workshopOrder: empty(),
    warrantyClaim: empty(),
    vehicleSale: empty(),
    invoice: empty(),
    creditNote: empty(),
  };
  const documentReads = {
    listDocuments: vi.fn().mockResolvedValue({
      data: [],
      meta: { page_size: 10, next_cursor: null },
      truncated: false,
    }),
    isKaufvertragAtAvailableForMcp: vi.fn().mockResolvedValue(true),
  };
  if (failing === 'inspections') {
    prisma.vehicleInspectionRecord.findMany.mockRejectedValue(LOADER_FAILURE);
  } else if (failing === 'open_workshop') {
    prisma.workshopOrder.findMany.mockRejectedValue(LOADER_FAILURE);
  } else if (failing === 'documents') {
    documentReads.listDocuments.mockRejectedValue(LOADER_FAILURE);
  } else if (failing === 'warranty_claims') {
    prisma.warrantyClaim.findMany.mockRejectedValue(LOADER_FAILURE);
  } else if (failing === 'warranty_periods') {
    prisma.vehicleSale.findMany.mockRejectedValue(LOADER_FAILURE);
  }
  return new McpVehicleContextReadService(
    prisma as unknown as PrismaService,
    {
      getTenantId: vi.fn().mockResolvedValue('tenant-a'),
    } as unknown as TenantContextService,
    {
      findSiteId: vi.fn().mockResolvedValue('site-a'),
    } as unknown as SiteContextService,
    documentReads as unknown as McpDocumentReadService,
    {
      loadBarrierFlags: vi.fn().mockResolvedValue({}),
    } as unknown as VehiclePickerlBarrierService,
  );
}

describe('McpVehicleContextReadService when a section loader fails (AUT-743)', () => {
  it.each([
    'inspections',
    'open_workshop',
    'documents',
    'warranty_claims',
    'warranty_periods',
  ] as const)(
    'rejects the whole call and returns no partial sections when %s fails',
    async (failing) => {
      const service = buildService(failing);

      await expect(
        service.getVehicleContext({
          vehicle_id: VEHICLE_ID,
          sections: ['identity', failing],
        }),
      ).rejects.toBe(LOADER_FAILURE);
    },
  );
});
