import { describe, expect, it, vi } from 'vitest';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { LoanerBookingStatus, WorkshopEstimateStatus } from '@prisma/client';
import { paginateCommunications } from './mcp-wave2-read.mapper.js';
import { McpWave2ReadFacade } from './mcp-wave2-read.facade.js';

const ORDER_ID = '00000000-0000-4000-8000-0000000000e1';
const VERSION_ID = '00000000-0000-4000-8000-0000000000f1';
const SITE_ID = '00000000-0000-4000-8000-000000000002';

function createFacade(overrides: Partial<Record<string, unknown>> = {}) {
  return new McpWave2ReadFacade(
    overrides.loaners as never,
    overrides.estimates as never,
    overrides.estimateSiteVersions as never,
    overrides.checkIns as never,
    overrides.checkInMedia as never,
    overrides.inspections as never,
    overrides.staffAvailability as never,
    {
      getSiteId: vi.fn().mockResolvedValue(SITE_ID),
    } as never,
  );
}

describe('McpWave2ReadFacade wave-2 lists', () => {
  describe('list_loaner_bookings', () => {
    it('keeps bookings that overlap the from/to window', async () => {
      const booking = {
        id: '00000000-0000-4000-8000-000000000010',
        status: LoanerBookingStatus.HANDED_OVER,
        loanerVehicleId: '00000000-0000-4000-8000-000000000011',
        customerId: '00000000-0000-4000-8000-000000000012',
        workshopOrderId: ORDER_ID,
        plannedFrom: new Date('2026-09-30T08:00:00.000Z'),
        plannedTo: new Date('2026-10-02T18:00:00.000Z'),
        handedOverAt: new Date('2026-09-30T08:00:00.000Z'),
        returnedAt: null,
        loanerVehicle: { displayName: 'Pool 1' },
        customer: { companyName: 'Demo GmbH' },
      };
      const facade = createFacade({
        loaners: {
          listBookings: vi.fn().mockResolvedValue({ data: [booking] }),
        },
      });

      const page = await facade.listLoanerBookings({
        from: '2026-10-01T00:00:00.000Z',
        to: '2026-10-31T23:59:59.000Z',
      });

      expect(page.data).toHaveLength(1);
      expect(page.data[0].id).toBe(booking.id);
    });

    it('returns an empty page when nothing matches', async () => {
      const facade = createFacade({
        loaners: {
          listBookings: vi.fn().mockResolvedValue({ data: [] }),
        },
      });
      const page = await facade.listLoanerBookings({});
      expect(page.data).toEqual([]);
      expect(page.meta.next_cursor).toBeNull();
    });
  });

  describe('list_estimates', () => {
    it('returns an empty page from the estimate service', async () => {
      const facade = createFacade({
        estimateSiteVersions: {
          listPageWithDeviations: vi.fn().mockResolvedValue({
            rows: [],
            nextCursor: null,
            deviations: new Map(),
          }),
        },
      });
      const page = await facade.listEstimates({
        status: WorkshopEstimateStatus.SENT,
      });
      expect(page.data).toEqual([]);
    });

    it('shows the draft total of a DRAFT version, from the REST list source (AUT-2537)', async () => {
      const row = {
        id: VERSION_ID,
        status: WorkshopEstimateStatus.DRAFT,
        total_net: null,
        total_gross: null,
        sent_at: null,
        decided_at: null,
        channel: null,
        estimate: {
          workshop_order_id: ORDER_ID,
          workshop_order: { order_number: 'WO-1', customer_id: null },
        },
      };
      const facade = createFacade({
        estimateSiteVersions: {
          listPageWithDeviations: vi.fn().mockResolvedValue({
            rows: [row],
            nextCursor: null,
            deviations: new Map([
              [
                VERSION_ID,
                {
                  current_total_gross: null,
                  deviation_pct: null,
                  deviates: false,
                  draft_preview_total_gross: '123.40',
                  draft_line_count: 2,
                },
              ],
            ]),
          }),
        },
      });
      const page = await facade.listEstimates({
        status: WorkshopEstimateStatus.DRAFT,
      });
      expect(page.data[0]).toMatchObject({
        status: 'DRAFT',
        total_gross: null,
        draft_preview_total_gross: '123.40',
        draft_line_count: 2,
      });
    });
  });

  describe('get_estimate and list_estimate_lines (AUT-2537)', () => {
    const line = (n: number) => ({
      source_line_id: `00000000-0000-4000-8000-00000000010${n}`,
      type: 'LABOR',
      item_no: `L${n}`,
      description: `Line ${n}`,
      quantity: '1.00',
      unit_price: '10.00',
      gross_unit_price: null,
      tax_rate: '20.00',
      net: '10.00',
      tax: '2.00',
      gross: '12.00',
    });
    const draftVersion = {
      id: VERSION_ID,
      estimate_id: 'e',
      estimate_number: 'KV-1',
      workshop_order_id: ORDER_ID,
      version: 1,
      status: WorkshopEstimateStatus.DRAFT,
      sent_at: null,
      sent_channel: null,
      valid_from: null,
      valid_until: null,
      total_net: null,
      total_tax: null,
      total_gross: null,
      approval: null,
      snapshot: null,
      draft_preview: {
        lines: [line(1), line(2), line(3)],
        totals: { total_gross: '36.00' },
      },
    };

    it('reads a draft with its preview total and without customer data', async () => {
      const getVersion = vi.fn().mockResolvedValue({
        ...draftVersion,
        snapshot: null,
        customer: { email: 'x@example.test' },
      });
      const facade = createFacade({ estimates: { getVersion } });
      const result = await facade.getEstimate({ versionId: VERSION_ID });
      expect(getVersion).toHaveBeenCalledWith(VERSION_ID);
      expect(result).toMatchObject({
        site_id: SITE_ID,
        version_id: VERSION_ID,
        status: 'DRAFT',
        draft_preview_total_gross: '36.00',
        line_count: 3,
      });
      expect(result).not.toHaveProperty('customer');
      expect(result).not.toHaveProperty('snapshot');
    });

    it('pages the lines read only', async () => {
      const facade = createFacade({
        estimates: { getVersion: vi.fn().mockResolvedValue(draftVersion) },
      });
      const first = await facade.listEstimateLines({
        versionId: VERSION_ID,
        pageSize: 2,
      });
      expect(first.data.map((l) => l.item_no)).toEqual(['L1', 'L2']);
      expect(first.meta.next_cursor).not.toBeNull();
      const second = await facade.listEstimateLines({
        versionId: VERSION_ID,
        pageSize: 2,
        cursor: first.meta.next_cursor ?? undefined,
      });
      expect(second.data.map((l) => l.item_no)).toEqual(['L3']);
      expect(second.meta.next_cursor).toBeNull();
    });

    it.each(['garbage', '###'])(
      'WHEN cursor=%s THEN list_estimate_lines answers 400 LIST_CURSOR_INVALID, never page 1 (AUT-2538)',
      async (cursor) => {
        const facade = createFacade({
          estimates: { getVersion: vi.fn().mockResolvedValue(draftVersion) },
        });
        await expect(
          facade.listEstimateLines({ versionId: VERSION_ID, cursor }),
        ).rejects.toMatchObject({
          status: 400,
          response: { code: 'LIST_CURSOR_INVALID' },
        });
      },
    );

    it('reads the frozen lines of a sent version and an empty draft as empty page', async () => {
      const sent = {
        ...draftVersion,
        status: WorkshopEstimateStatus.SENT,
        total_gross: '12.00',
        snapshot: { lines: [line(1)], totals: { total_gross: '12.00' } },
        draft_preview: null,
      };
      const facade = createFacade({
        estimates: {
          getVersion: vi
            .fn()
            .mockResolvedValueOnce(sent)
            .mockResolvedValueOnce({ ...draftVersion, draft_preview: null }),
        },
      });
      expect(
        (await facade.listEstimateLines({ versionId: VERSION_ID })).data,
      ).toHaveLength(1);
      expect(
        (await facade.listEstimateLines({ versionId: VERSION_ID })).data,
      ).toEqual([]);
    });

    it('answers a version of another tenant or site with not found', async () => {
      const facade = createFacade({
        estimates: {
          getVersion: vi
            .fn()
            .mockRejectedValue(new NotFoundException('not found')),
        },
      });
      await expect(
        facade.getEstimate({ versionId: VERSION_ID }),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        facade.listEstimateLines({ versionId: VERSION_ID }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('list_order_communications', () => {
    it('masks bodies and recipients', async () => {
      const facade = createFacade({
        estimates: {
          listCommunicationsForOrder: vi.fn().mockResolvedValue({
            data: [
              {
                id: '00000000-0000-4000-8000-000000000020',
                kind: 'ESTIMATE_EMAIL',
                channel: 'EMAIL',
                version: 1,
                occurred_at: '2026-10-01T10:00:00.000Z',
                status: 'SENT',
                decision: null,
              },
            ],
          }),
        },
      });
      const page = await facade.listOrderCommunications({ orderId: ORDER_ID });
      expect(page.data[0]).toMatchObject({
        recipient_masked: null,
        template_id: null,
      });
      expect(page.data[0]).not.toHaveProperty('body');
      expect(page.data[0]).not.toHaveProperty('subject');
    });
  });

  describe('get_check_in', () => {
    it('rethrows unexpected checklist errors', async () => {
      const facade = createFacade({
        checkIns: {
          get: vi.fn().mockResolvedValue({
            status: 'DRAFT',
            damage_markers_json: [],
          }),
        },
        inspections: {
          getOrderCheckInChecklist: vi
            .fn()
            .mockRejectedValue(new Error('database offline')),
        },
        checkInMedia: {
          list: vi.fn().mockResolvedValue({ data: [] }),
        },
      });
      await expect(facade.getCheckIn({ orderId: ORDER_ID })).rejects.toThrow(
        'database offline',
      );
    });

    it('omits signature image and hash fields', async () => {
      const facade = createFacade({
        checkIns: {
          get: vi.fn().mockResolvedValue({
            status: 'COMPLETED',
            damage_markers_json: [],
            signed_at: '2026-10-01T12:00:00.000Z',
            signature_media_id: 'media-1',
            completed_at: '2026-10-01T12:00:00.000Z',
          }),
        },
        inspections: {
          getOrderCheckInChecklist: vi.fn().mockResolvedValue({ items: [] }),
        },
        checkInMedia: {
          list: vi.fn().mockResolvedValue({
            data: [{ id: 'media-1', purpose: 'SIGNATURE' }],
          }),
        },
      });
      const summary = await facade.getCheckIn({ orderId: ORDER_ID });
      expect(summary.signature_captured).toBe(true);
      expect(summary).not.toHaveProperty('signature_image');
      expect(summary).not.toHaveProperty('content_hash');
      expect(summary.media).toEqual([{ id: 'media-1', purpose: 'SIGNATURE' }]);
    });

    it('throws NotFoundException when the order has no check-in yet', async () => {
      const facade = createFacade({
        checkIns: {
          get: vi.fn().mockResolvedValue(null),
        },
      });
      await expect(facade.getCheckIn({ orderId: ORDER_ID })).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('getStaffAvailability', () => {
    it('surfaces MCP not_permitted from the HR service', async () => {
      const facade = createFacade({
        staffAvailability: {
          getStaffAvailability: vi.fn().mockRejectedValue(
            new ForbiddenException({
              code: 'not_permitted',
              message: 'Tenant admin access is required.',
            }),
          ),
        },
      });
      await expect(facade.getStaffAvailability({})).rejects.toMatchObject({
        response: { code: 'not_permitted' },
      });
    });

    it('returns an empty roster without leave or clock detail fields', async () => {
      const facade = createFacade({
        staffAvailability: {
          getStaffAvailability: vi.fn().mockResolvedValue({
            date: '2026-10-01',
            site_id: SITE_ID,
            employees: [],
          }),
        },
      });
      const result = await facade.getStaffAvailability({});
      expect(result.employees).toEqual([]);
      expect(result).not.toHaveProperty('leave_type');
      expect(result).not.toHaveProperty('clock_events');
    });
  });
});

describe('paginateCommunications overrun cursor', () => {
  it('does not repeat rows when detection and notification share an id', () => {
    const sharedId = '00000000-0000-4000-8000-000000000099';
    const rows = [
      {
        id: sharedId,
        at: '2026-10-02T10:00:00.000Z',
        event_type: 'OVERRUN_NOTIFICATION',
      },
      {
        id: sharedId,
        at: '2026-10-01T10:00:00.000Z',
        event_type: 'OVERRUN_DETECTED',
      },
      {
        id: '00000000-0000-4000-8000-000000000030',
        at: '2026-09-30T10:00:00.000Z',
        event_type: 'ESTIMATE_EMAIL',
      },
    ];
    const first = paginateCommunications(rows, 1);
    expect(first.data).toHaveLength(1);
    expect(first.meta.next_cursor).toBeTruthy();
    const second = paginateCommunications(
      rows,
      1,
      first.meta.next_cursor ?? undefined,
    );
    expect(second.data[0].event_type).toBe('OVERRUN_DETECTED');
    expect(second.data).not.toEqual(first.data);
    const third = paginateCommunications(
      rows,
      2,
      second.meta.next_cursor ?? undefined,
    );
    expect(third.data.map((row) => row.event_type)).toEqual(['ESTIMATE_EMAIL']);
  });
});
