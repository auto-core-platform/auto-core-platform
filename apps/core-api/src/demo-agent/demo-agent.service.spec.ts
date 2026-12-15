import {
  BadGatewayException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { jest } from '@jest/globals';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { DemoAgentService } from './demo-agent.service.js';

type Row = Record<string, unknown>;
type FindFirst = (args: unknown) => Promise<Row | null>;

describe('DemoAgentService', () => {
  const tenantId = 'tenant-1';
  const originalFetch = globalThis.fetch;
  const originalApiKey = process.env.ELEVENLABS_API_KEY;
  const originalAgentId = process.env.ELEVENLABS_DEMO_AGENT_ID;

  const workshopOrderFindFirst = jest.fn<FindFirst>();
  const invoiceFindFirst = jest.fn<FindFirst>();
  const purchaseOrderFindFirst = jest.fn<FindFirst>();
  const vehicleFindFirst = jest.fn<FindFirst>();
  const bookingSettingsFindFirst = jest.fn<FindFirst>();
  const fetchMock = jest.fn<typeof fetch>();

  const prisma = {
    workshopOrder: { findFirst: workshopOrderFindFirst },
    invoice: { findFirst: invoiceFindFirst },
    purchaseOrder: { findFirst: purchaseOrderFindFirst },
    vehicle: { findFirst: vehicleFindFirst },
    workshopOnlineBookingSettings: { findFirst: bookingSettingsFindFirst },
  } as unknown as PrismaService;

  const tenantContext = {
    getTenantId: jest
      .fn<TenantContextService['getTenantId']>()
      .mockResolvedValue(tenantId),
  } as unknown as TenantContextService;

  const service = new DemoAgentService(prisma, tenantContext);

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.ELEVENLABS_API_KEY = 'xi-secret';
    process.env.ELEVENLABS_DEMO_AGENT_ID = 'agent/1';
    globalThis.fetch = fetchMock;
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ token: 'webrtc-token' }), { status: 200 }),
    );
    workshopOrderFindFirst.mockResolvedValue({
      id: 'wo-1',
      status: 'SCHEDULED',
      scheduled_start_at: new Date('2026-12-16T07:30:00.000Z'),
      vehicle: { plate: 'W-123AB' },
    });
    invoiceFindFirst.mockResolvedValue({ id: 'inv-1' });
    purchaseOrderFindFirst.mockResolvedValue({ id: 'po-1' });
    vehicleFindFirst.mockResolvedValue({ id: 'veh-1' });
    bookingSettingsFindFirst.mockResolvedValue({
      public_slug: 'demo-werkstatt',
    });
  });

  afterAll(() => {
    globalThis.fetch = originalFetch;
    process.env.ELEVENLABS_API_KEY = originalApiKey;
    process.env.ELEVENLABS_DEMO_AGENT_ID = originalAgentId;
  });

  it('returns the conversation token, the tenant demo ids and the order plate', async () => {
    await expect(service.createSession()).resolves.toEqual({
      conversationToken: 'webrtc-token',
      conversationId: null,
      demoIds: {
        workshopOrderId: 'wo-1',
        invoiceId: 'inv-1',
        purchaseOrderId: 'po-1',
        vehicleStockId: 'veh-1',
        demoLicensePlate: 'W-123AB',
        bookingSlug: 'demo-werkstatt',
        latestBookingOrderId: 'wo-1',
        latestBookingOrderStatus: 'SCHEDULED',
        latestBookingPlate: 'W-123AB',
        latestBookingStartAt: '2026-12-16T07:30:00.000Z',
      },
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.elevenlabs.io/v1/convai/conversation/token?agent_id=agent%2F1',
      expect.objectContaining({ headers: { 'xi-api-key': 'xi-secret' } }),
    );
    expect(workshopOrderFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: tenantId,
          status: { in: ['INTAKE', 'IN_PROGRESS'] },
        },
      }),
    );
    expect(invoiceFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: tenantId, status: 'ISSUED' },
      }),
    );
  });

  it('takes the plate of a customer vehicle when the order vehicle has none', async () => {
    workshopOrderFindFirst.mockResolvedValue({
      id: 'wo-1',
      vehicle: { plate: null },
    });
    vehicleFindFirst.mockImplementation((args) =>
      Promise.resolve(
        JSON.stringify(args).includes('CUSTOMER')
          ? { plate: 'GU-77XY' }
          : { id: 'veh-1' },
      ),
    );

    const session = await service.createSession();

    expect(session.demoIds.demoLicensePlate).toBe('GU-77XY');
  });

  it.each(['ELEVENLABS_API_KEY', 'ELEVENLABS_DEMO_AGENT_ID'])(
    'answers 503 without calling ElevenLabs when %s is missing',
    async (name) => {
      process.env[name] = '';

      await expect(service.createSession()).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('returns null demo ids when the tenant has no records or a lookup fails', async () => {
    workshopOrderFindFirst.mockResolvedValue(null);
    invoiceFindFirst.mockResolvedValue(null);
    purchaseOrderFindFirst.mockRejectedValue(new Error('db down'));
    vehicleFindFirst.mockResolvedValue(null);
    bookingSettingsFindFirst.mockResolvedValue(null);

    const session = await service.createSession();

    expect(session.demoIds).toEqual({
      workshopOrderId: null,
      invoiceId: null,
      purchaseOrderId: null,
      vehicleStockId: null,
      demoLicensePlate: null,
      bookingSlug: null,
      latestBookingOrderId: null,
      latestBookingOrderStatus: null,
      latestBookingPlate: null,
      latestBookingStartAt: null,
    });
  });

  it('refreshes demo ids without asking ElevenLabs for a token', async () => {
    const ids = await service.getDemoIds();

    expect(ids.bookingSlug).toBe('demo-werkstatt');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(workshopOrderFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: tenantId,
          online_booking_request_id: { not: null },
        },
      }),
    );
  });

  it('throws a bad gateway error when ElevenLabs refuses the token', async () => {
    fetchMock.mockResolvedValue(new Response('unauthorized', { status: 401 }));

    await expect(service.createSession()).rejects.toBeInstanceOf(
      BadGatewayException,
    );
  });
});
