import { describe, expect, it, vi, type Mock } from 'vitest';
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
  search: Mock,
  listAssemblyGroups?: Mock,
): CatalogRouterService {
  const registry = {
    getPartsProvider: () => ({ search, listAssemblyGroups }),
    getLaborProvider: () => ({ search }),
  };
  return new CatalogRouterService(registry as never);
}

function callsFor(search: Mock, adapterId: string): number {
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
  it.each([
    {
      name: 'source=AFTERMARKET with failing provider',
      source: 'AFTERMARKET',
      concern: 'PARTS',
      confirmFallback: false,
      oemConcern,
      oemFails: false,
      expectedCalls: { 'oem-parts': 0, 'unknown-adapter': 1 },
    },
    {
      name: 'OEM empty and fallback confirmed',
      source: 'OEM',
      concern: 'PARTS',
      confirmFallback: true,
      oemConcern,
      oemFails: false,
      expectedCalls: { 'oem-parts': 1, 'unknown-adapter': 1 },
    },
    {
      name: 'OEM error and fallback confirmed',
      source: 'AUTO',
      concern: 'PARTS',
      confirmFallback: true,
      oemConcern,
      oemFails: true,
      expectedCalls: { 'oem-parts': 1, 'unknown-adapter': 1 },
    },
    {
      name: 'no OEM adapter configured',
      source: 'AUTO',
      concern: 'LABOR',
      confirmFallback: false,
      oemConcern: null,
      oemFails: false,
      expectedCalls: { 'unknown-labor': 1 },
    },
  ] as const)(
    'returns 502 with single aftermarket call: $name',
    async ({
      source,
      concern,
      confirmFallback,
      oemConcern: oem,
      oemFails,
      expectedCalls,
    }) => {
      const search = vi.fn((_ctx: unknown, adapterId: string) =>
        adapterId === 'unknown-adapter' ||
        adapterId === 'unknown-labor' ||
        (oemFails && adapterId === 'oem-parts')
          ? Promise.reject(new CatalogProviderError(`bad ${adapterId}`))
          : Promise.resolve([]),
      );
      await expectBadGateway(
        setup(search).search({
          context,
          concern,
          source,
          confirmFallback,
          settings,
          oemConcern: oem,
        }),
      );
      for (const [adapterId, calls] of Object.entries(expectedCalls)) {
        expect(callsFor(search, adapterId)).toBe(calls);
      }
    },
  );

  it('returns aftermarket items after OEM error with confirmFallback', async () => {
    const search = vi.fn((_ctx: unknown, adapterId: string) =>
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
    const search = vi.fn(() => Promise.reject(boom));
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
    const list = vi.fn(() =>
      Promise.reject(new CatalogProviderError('bad unknown-adapter')),
    );
    const router = setup(vi.fn(), list);
    await expectBadGateway(
      router.listAssemblyGroups({ context, settings, oemConcern }),
    );
  });
});
