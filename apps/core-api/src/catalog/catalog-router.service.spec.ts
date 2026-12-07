import { BadGatewayException } from '@nestjs/common';
import { CatalogRouterService } from './catalog-router.service.js';
import { CatalogProviderError } from './providers/catalog-provider.error.js';
import type { CatalogSearchContext } from './providers/catalog-provider.types.js';

const context: CatalogSearchContext = {
  tenantId: 'tenant-1',
  workshopOrderId: 'order-1',
  vehicleId: 'vehicle-1',
  makeBrandId: 1,
  identityKeys: {},
  oemConcernCode: null,
  query: 'brake',
};
const settings = {
  defaultPartsAftermarketAdapterId: 'unknown-adapter',
  defaultLaborAftermarketAdapterId: 'unknown-labor',
};
const oemConcern = { partsAdapterId: 'oem-parts', laborAdapterId: 'oem-labor' };
const hit = [{ externalId: 'x' }];

function setup(
  search: jest.Mock,
  listAssemblyGroups?: jest.Mock,
): CatalogRouterService {
  const registry = {
    getPartsProvider: () => ({ search, listAssemblyGroups }),
    getLaborProvider: () => ({ search }),
  };
  return new CatalogRouterService(registry as never);
}

function callsFor(search: jest.Mock, adapterId: string): number {
  return search.mock.calls.filter((c) => c[1] === adapterId).length;
}

async function expectBadGateway(promise: Promise<unknown>): Promise<void> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(BadGatewayException);
  const message = (error as BadGatewayException).message;
  expect(message).toBe('Catalog provider request failed');
  expect(message).not.toContain('unknown-adapter');
}

describe('CatalogRouterService', () => {
  const failing = (): jest.Mock =>
    jest.fn((_ctx: unknown, adapterId: string) =>
      adapterId === 'unknown-adapter' || adapterId === 'unknown-labor'
        ? Promise.reject(new CatalogProviderError('bad unknown-adapter'))
        : Promise.resolve([]),
    );

  it('returns 502 for source=AFTERMARKET with failing provider', async () => {
    const search = failing();
    const router = setup(search);
    await expectBadGateway(
      router.search({
        context,
        concern: 'PARTS',
        source: 'AFTERMARKET',
        confirmFallback: false,
        settings,
        oemConcern,
      }),
    );
    expect(callsFor(search, 'unknown-adapter')).toBe(1);
  });

  it('returns 502 with one aftermarket call when OEM is empty and fallback confirmed', async () => {
    const search = failing();
    const router = setup(search);
    await expectBadGateway(
      router.search({
        context,
        concern: 'PARTS',
        source: 'OEM',
        confirmFallback: true,
        settings,
        oemConcern,
      }),
    );
    expect(callsFor(search, 'oem-parts')).toBe(1);
    expect(callsFor(search, 'unknown-adapter')).toBe(1);
  });

  it('returns 502 with one aftermarket call when OEM errors and fallback confirmed', async () => {
    const search = jest.fn((_ctx: unknown, adapterId: string) =>
      Promise.reject(new CatalogProviderError(`fail ${adapterId}`)),
    );
    const router = setup(search);
    await expectBadGateway(
      router.search({
        context,
        concern: 'PARTS',
        source: 'AUTO',
        confirmFallback: true,
        settings,
        oemConcern,
      }),
    );
    expect(callsFor(search, 'unknown-adapter')).toBe(1);
  });

  it('returns 502 when no OEM adapter is configured and aftermarket fails', async () => {
    const search = failing();
    const router = setup(search);
    await expectBadGateway(
      router.search({
        context,
        concern: 'LABOR',
        source: 'AUTO',
        confirmFallback: false,
        settings,
        oemConcern: null,
      }),
    );
    expect(callsFor(search, 'unknown-labor')).toBe(1);
  });

  it('keeps fallbackRequired for OEM error without confirmFallback', async () => {
    const search = jest.fn(() => Promise.reject(new CatalogProviderError()));
    const result = await setup(search).search({
      context,
      concern: 'PARTS',
      source: 'AUTO',
      confirmFallback: false,
      settings,
      oemConcern,
    });
    expect(result).toMatchObject({
      oemStatus: 'ERROR',
      fallbackRequired: true,
      items: [],
    });
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('keeps fallbackRequired for empty OEM without confirmFallback', async () => {
    const search = jest.fn(() => Promise.resolve([]));
    const result = await setup(search).search({
      context,
      concern: 'PARTS',
      source: 'AUTO',
      confirmFallback: false,
      settings,
      oemConcern,
    });
    expect(result).toMatchObject({
      oemStatus: 'EMPTY',
      fallbackRequired: true,
    });
  });

  it('returns aftermarket items after OEM error with confirmFallback', async () => {
    const search = jest.fn((_ctx: unknown, adapterId: string) =>
      adapterId === 'oem-parts'
        ? Promise.reject(new CatalogProviderError())
        : Promise.resolve(hit),
    );
    const result = await setup(search).search({
      context,
      concern: 'PARTS',
      source: 'AUTO',
      confirmFallback: true,
      settings,
      oemConcern,
    });
    expect(result).toMatchObject({
      sourceUsed: 'AFTERMARKET',
      oemStatus: 'ERROR',
      fallbackReason: 'ERROR',
      items: hit,
    });
  });

  it('rethrows non-provider errors unchanged', async () => {
    const boom = new Error('boom');
    const search = jest.fn(() => Promise.reject(boom));
    await expect(
      setup(search).search({
        context,
        concern: 'PARTS',
        source: 'AFTERMARKET',
        confirmFallback: false,
        settings,
        oemConcern,
      }),
    ).rejects.toBe(boom);
  });

  it('returns 502 for listAssemblyGroups provider error', async () => {
    const list = jest.fn(() =>
      Promise.reject(new CatalogProviderError('bad unknown-adapter')),
    );
    const router = setup(jest.fn(), list);
    await expectBadGateway(
      router.listAssemblyGroups({ context, settings, oemConcern }),
    );
  });
});
