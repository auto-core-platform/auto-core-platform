import { describe, expect, it, vi } from 'vitest';
import { McpOrderHistoryReadService } from '../mcp/mcp-order-history-read.service.js';
import { renderEstimateSentEmail } from '../notifications/templates/customer-email-templates.js';

describe('Custom fields secondary-use isolation (Anti-criterion 3)', () => {
  it('excludes custom_fields from MCP get_customer output even when customer detail has custom_fields', async () => {
    const customerService = {
      findOne: vi.fn().mockResolvedValue({
        id: 'cust-1',
        tenant_id: 'tenant-1',
        type: 'PRIVATE',
        company_name: null,
        first_name: 'Max',
        last_name: 'Mustermann',
        email: 'max@example.com',
        phone: '+43123456',
        vat_id: null,
        address_street: null,
        address_city: 'Wien',
        address_zip: '1010',
        address_country: 'AT',
        createdAt: new Date(),
        updatedAt: new Date(),
        legacy_ids: [],
        vehicles: [],
        custom_fields: { flottennummer: 'FL-SECRET-1' },
      }),
    };
    const prisma = {
      workshopOrder: { findMany: vi.fn().mockResolvedValue([]) },
      salesOrder: { findMany: vi.fn().mockResolvedValue([]) },
      workshopEstimate: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const tenantContext = {
      getTenantId: vi.fn().mockResolvedValue('tenant-1'),
    };
    const siteContext = {
      getSiteId: vi.fn().mockResolvedValue('site-1'),
    };
    const pickerlBarriers = {
      loadBarrierFlags: vi.fn().mockResolvedValue({}),
    };
    const documentReads = {
      listDocuments: vi.fn().mockResolvedValue({ data: [], meta: {} }),
    };

    const service = new McpOrderHistoryReadService(
      prisma as never,
      siteContext as never,
      tenantContext as never,
      pickerlBarriers as never,
      customerService as never,
      documentReads as never,
    );

    const result = await service.getCustomer({ customer_id: 'cust-1' });
    expect(result).not.toHaveProperty('custom_fields');
    expect(JSON.stringify(result)).not.toContain('FL-SECRET-1');
  });

  it('does not include custom_fields in notification outbox email drafts', () => {
    const draft = renderEstimateSentEmail({
      recipientEmail: 'max@example.com',
      senderName: 'Werkstatt Wien',
      estimateNumber: 'KVA-2026-001',
      vehicleLabel: 'VW Golf',
      approvalUrl: 'https://app.example.com/approve/token',
      validUntil: new Date('2026-12-31T12:00:00.000Z'),
    });

    expect(draft).not.toHaveProperty('custom_fields');
    expect(JSON.stringify(draft)).not.toContain('custom_fields');
  });

  it('strips custom_fields from customer and vehicle in normalizeWorkshopOrder and executeSearchWorkshop', async () => {
    const { normalizeWorkshopOrder } = await import(
      '../workshop/workshop-order.helpers.js'
    );
    const { executeSearchWorkshop } = await import(
      '../workshop/workshop-intake-query.helpers.js'
    );

    const normalized = normalizeWorkshopOrder({
      id: 'wo-1',
      customer: { id: 'c-1', custom_fields: { flottennummer: 'FL-1' } },
      vehicle: {
        id: 'v-1',
        custom_fields: { stellplatz: 'B4' },
        identity_resolution_generation: null,
        identity_resolution_token: null,
      },
      tasks: [],
      loaner_bookings: [],
    } as never);

    expect(normalized.customer).not.toHaveProperty('custom_fields');
    expect(normalized.vehicle).not.toHaveProperty('custom_fields');

    const prisma = {
      vehicle: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'v-1',
            custom_fields: { stellplatz: 'B4' },
            customer: { id: 'c-1', custom_fields: { flottennummer: 'FL-1' } },
          },
        ]),
        count: vi.fn().mockResolvedValue(1),
      },
      customer: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'c-1',
            custom_fields: { flottennummer: 'FL-1' },
            vehicles: [{ id: 'v-1', custom_fields: { stellplatz: 'B4' } }],
          },
        ]),
        count: vi.fn().mockResolvedValue(1),
      },
      workshopOrder: { findMany: vi.fn().mockResolvedValue([]) },
      inspectionExchangeImport: { findMany: vi.fn().mockResolvedValue([]) },
      externalInspectionResult: { findMany: vi.fn().mockResolvedValue([]) },
    };

    const searchRes = await executeSearchWorkshop(
      prisma as never,
      'tenant-1',
      'site-1',
      'Golf',
    );
    expect(searchRes.data.vehicles[0]).not.toHaveProperty('custom_fields');
    expect(searchRes.data.vehicles[0].customer).not.toHaveProperty(
      'custom_fields',
    );
    expect(searchRes.data.customers[0]).not.toHaveProperty('custom_fields');
    expect(searchRes.data.customers[0].vehicles?.[0]).not.toHaveProperty(
      'custom_fields',
    );
  });
});
