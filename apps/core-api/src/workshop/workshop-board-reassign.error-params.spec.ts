import { describe, expect, it, jest } from '@jest/globals';
import { HttpException, type ArgumentsHost } from '@nestjs/common';
import { GlobalExceptionFilter } from '../common/filters/global-exception.filter.js';
import { WORKSHOP_BOARD_ERROR_CODES as CODES } from './workshop-board-handover.helpers.js';
import { applyReassignMoves } from './workshop-board-reassign.write.js';

/** What the client receives: the production filter drops every field the catalog does not list. */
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

const ROW_CODES = [
  CODES.ORDER_NOT_FOUND,
  CODES.ORDER_NOT_ACTIVE,
  CODES.MECHANIC_NOT_FOUND,
  CODES.MECHANIC_WRONG_ROLE,
  CODES.MECHANIC_INACTIVE,
  CODES.MECHANIC_NOT_AT_SITE,
  CODES.ASSIGNMENT_CHANGED,
  CODES.ASSIGNMENT_REMOVED,
  CODES.HANDOVER_CONFIRMATION_REQUIRED,
];

describe('reassign errors name the failing row (AUT-3753)', () => {
  it.each(ROW_CODES)('keeps orderId and orderNumber of %s', (code) => {
    const error = new HttpException(
      { code, message: 'x', orderId: 'order-2', orderNumber: 'WO-2' },
      409,
    );

    expect(clientBody(error)).toMatchObject({
      code,
      orderId: 'order-2',
      orderNumber: 'WO-2',
    });
  });

  it('sends the orderId of an order that is no longer there', async () => {
    const tx = {
      workshopOrder: {
        findFirst: jest.fn<() => Promise<null>>().mockResolvedValue(null),
      },
    };
    const move = {
      orderId: 'order-2',
      expectedMechanicId: 'a',
      mechanicId: 'b',
    };
    const error = await applyReassignMoves(
      tx as never,
      { tenantId: 't', siteId: 's' },
      [move],
    ).catch((thrown: unknown) => thrown);

    expect(clientBody(error)).toMatchObject({
      code: CODES.ORDER_NOT_FOUND,
      orderId: 'order-2',
    });
  });
});
