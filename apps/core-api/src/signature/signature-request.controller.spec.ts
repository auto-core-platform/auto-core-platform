import { ForbiddenException } from '@nestjs/common';
import { SignatureRequestController } from './signature-request.controller.js';

const request = (kind: string) => ({
  id: 'r1',
  kind,
  status: 'SENT',
  last_observed_at: null,
});

function setup(permissions: string[], kind: string) {
  const refreshService = {
    refresh: jest.fn(
      (
        _id: string,
        _tenant: string,
        _now: Date,
        authorize: (r: unknown) => void,
      ) => {
        authorize(request(kind));
        return Promise.resolve({ request: request(kind), refreshed: true });
      },
    ),
  };
  const tenantContext = {
    getTenantId: jest.fn().mockResolvedValue('t1'),
    getAuthenticatedUser: jest.fn().mockReturnValue({ userId: 'u1' }),
  };
  const resolver = {
    resolveUser: jest
      .fn()
      .mockResolvedValue({ permissions: new Set(permissions) }),
  };
  const controller = new SignatureRequestController(
    refreshService as never,
    tenantContext as never,
    resolver as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { controller };
}

describe('SignatureRequestController.refresh', () => {
  it.each([
    ['WORKSHOP_ESTIMATE', 'workshop.estimate.signature.request'],
    ['CUSTOMER_PRIVACY_DECLARATION', 'customer.privacy.signature.request'],
  ])(
    'lets a holder of the permission of kind %s refresh',
    async (kind, permission) => {
      const { controller } = setup([permission], kind);
      await expect(controller.refresh('r1')).resolves.toMatchObject({
        id: 'r1',
        refreshed: true,
      });
    },
  );

  it.each([
    ['WORKSHOP_ESTIMATE', 'customer.privacy.signature.request'],
    ['CUSTOMER_PRIVACY_DECLARATION', 'workshop.estimate.signature.request'],
  ])(
    'WHEN the member holds only the other permission THEN a %s request is 403',
    async (kind, permission) => {
      const { controller } = setup([permission], kind);
      await expect(controller.refresh('r1')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    },
  );
});
