import { describe, expect, it, jest } from '@jest/globals';
import type { ArgumentsHost } from '@nestjs/common';
import { GlobalExceptionFilter } from '../common/filters/global-exception.filter.js';
import { WorkshopOverrunNoticeService } from './workshop-overrun-notice.service.js';

/** What the client receives: the production filter drops every code and field the catalog does not list. */
function clientBody(error: unknown): Record<string, unknown> {
  const json = jest.fn<(body: Record<string, unknown>) => void>();
  const host = {
    switchToHttp: () => ({
      getResponse: () => ({
        status: () => ({ json }),
        getHeader: () => undefined,
        setHeader: () => undefined,
        headersSent: false,
      }),
      getRequest: () => ({ headers: {} }),
    }),
  } as unknown as ArgumentsHost;
  new GlobalExceptionFilter().catch(error, host);
  return json.mock.calls[0][0];
}

function noticeService(currentTotal: string): WorkshopOverrunNoticeService {
  const prisma = {
    workshopOrder: {
      findFirst: jest
        .fn<() => Promise<{ status: string }>>()
        .mockResolvedValue({ status: 'IN_PROGRESS' }),
    },
    user: {
      findFirst: jest
        .fn<() => Promise<{ id: string }>>()
        .mockResolvedValue({ id: 'user-1' }),
      findUnique: jest
        .fn<() => Promise<{ id: string }>>()
        .mockResolvedValue({ id: 'user-1' }),
    },
    tenantMember: {
      findFirst: jest
        .fn<() => Promise<{ id: string }>>()
        .mockResolvedValue({ id: 'tm-1' }),
    },
    siteMembership: {
      findFirst: jest
        .fn<() => Promise<{ id: string }>>()
        .mockResolvedValue({ id: 'sm-1' }),
    },
  };
  const tenantContext = {
    getTenantId: () => Promise.resolve('tenant-1'),
    getAuthenticatedUser: () => ({ userId: 'uid-1', role: 'OWNER' }),
  };
  const siteContext = { getSiteId: () => Promise.resolve('site-1') };
  const estimates = {
    listForOrder: () =>
      Promise.resolve({
        data: [
          {
            overrun_warning: {
              requires_customer_notice: true,
              current_total_gross: currentTotal,
            },
            versions: [],
          },
        ],
      }),
  };
  return new WorkshopOverrunNoticeService(
    prisma as never,
    tenantContext as never,
    siteContext as never,
    estimates as never,
    {} as never,
  );
}

describe('overrun notice amount mismatch (AUT-3881)', () => {
  it('sends OVERRUN_AMOUNT_MISMATCH with the current amount to the client', async () => {
    const error = await noticeService('611.88')
      .recordNotice('order-1', {
        channel: 'PHONE',
        amount_quoted_gross: '600.00',
        customer_reaction: 'AGREED',
        note: 'Telefonisch',
      })
      .catch((thrown: unknown) => thrown);

    expect(clientBody(error)).toMatchObject({
      statusCode: 422,
      code: 'OVERRUN_AMOUNT_MISMATCH',
      params: { expected_amount_gross: '611.88' },
    });
  });
});
