import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants.js';
import { describe, expect, it } from '@jest/globals';
import { TradeInRevaluationController } from '../vehicle-stock/trade-in-revaluation/trade-in-revaluation.controller.js';
import { VehicleSaleController } from '../vehicle-stock/vehicle-sale.controller.js';
import { VehicleMediaController } from '../vehicle-stock/vehicle-media/vehicle-media.controller.js';
import { VehicleListingController } from '../vehicle/listing/vehicle-listing.controller.js';
import { UNGUARDED_PROTECTED_CONTROLLERS } from './guard-exemptions.js';
import { PermissionGuard } from './permission.guard.js';
import { legacyAccessOfRole } from './permission-resolver.js';
import type { PermissionResolver } from './permission-resolver.js';

type Controller = { prototype: object; name: string };

const WRITES: ReadonlyArray<[Controller, string]> = [
  [VehicleSaleController, 'create'],
  [VehicleSaleController, 'updateDraft'],
  [VehicleSaleController, 'finalize'],
  [VehicleSaleController, 'upsertTradeIn'],
  [VehicleSaleController, 'removeTradeIn'],
  [TradeInRevaluationController, 'saveArrival'],
  [TradeInRevaluationController, 'propose'],
  [TradeInRevaluationController, 'sign'],
  [TradeInRevaluationController, 'takeOut'],
  [VehicleSaleController, 'correctGewaehrleistungSnapshot'],
  [VehicleSaleController, 'generateKaufvertragPdf'],
  [VehicleSaleController, 'reverse'],
  [VehicleSaleController, 'setMarginWaiver'],
  [VehicleSaleController, 'setTaxCase'],
  [VehicleListingController, 'create'],
  [VehicleListingController, 'patch'],
  [VehicleListingController, 'patchChannel'],
  [VehicleMediaController, 'upload'],
  [VehicleMediaController, 'reorder'],
  [VehicleMediaController, 'setCover'],
  [VehicleMediaController, 'remove'],
];
const READS: ReadonlyArray<[Controller, string]> = [
  [VehicleSaleController, 'findOne'],
  [VehicleSaleController, 'getTaxCase'],
  [VehicleSaleController, 'getKaufvertragPdf'],
  [VehicleSaleController, 'getReversalStatus'],
  [TradeInRevaluationController, 'getState'],
  [TradeInRevaluationController, 'getFile'],
  [TradeInRevaluationController, 'getStatement'],
];

function guardFor(role: string): PermissionGuard {
  const resolver = {
    resolveUser: () => Promise.resolve(legacyAccessOfRole(role)),
  } as unknown as PermissionResolver;
  return new PermissionGuard(resolver);
}

function contextFor(
  [controller, handler]: [Controller, string],
  method: string,
): ExecutionContext {
  const fn = (controller.prototype as Record<string, () => unknown>)[handler];
  return {
    getType: () => 'http',
    getClass: () => controller,
    getHandler: () => fn,
    switchToHttp: () => ({
      getRequest: () => ({
        method,
        path: '/api/vehicle-sales/x',
        user: { userId: 'u1', tenantId: 't1', role: 'ACCOUNTING' },
      }),
    }),
  } as unknown as ExecutionContext;
}

function routeOf(entry: [Controller, string], method: string) {
  return { entry, ctx: contextFor(entry, method) };
}

describe('vehicle sale, listing and media permission guard (AUT-2354)', () => {
  it.each([
    VehicleSaleController,
    VehicleListingController,
    VehicleMediaController,
  ])(
    'guards %p with PermissionGuard and keeps it off the exemption list',
    (controller) => {
      const guards = Reflect.getMetadata(
        GUARDS_METADATA,
        controller,
      ) as unknown[];
      expect(guards).toContain(PermissionGuard);
      expect(UNGUARDED_PROTECTED_CONTROLLERS).not.toContain(controller.name);
    },
  );

  it.each(WRITES)('refuses ACCOUNTING on %p.%s with 403', async (c, h) => {
    const { ctx } = routeOf([c, h], 'POST');
    await expect(guardFor('ACCOUNTING').canActivate(ctx)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it.each(WRITES)('keeps SALES and ADMIN on %p.%s', async (c, h) => {
    for (const role of ['SALES', 'ADMIN']) {
      const { ctx } = routeOf([c, h], 'POST');
      await expect(guardFor(role).canActivate(ctx)).resolves.toBe(true);
    }
  });

  // The role without write rights sees the photos and can change nothing.
  it.each(['list', 'content'])('keeps DEMO read on photos (%s)', async (h) => {
    const { ctx } = routeOf([VehicleMediaController, h], 'GET');
    await expect(guardFor('DEMO').canActivate(ctx)).resolves.toBe(true);
  });

  it.each(['upload', 'reorder', 'setCover', 'remove'])(
    'refuses DEMO on photo %s with 403',
    async (h) => {
      const { ctx } = routeOf([VehicleMediaController, h], 'POST');
      await expect(guardFor('DEMO').canActivate(ctx)).rejects.toThrow(
        ForbiddenException,
      );
    },
  );

  it.each(['list', 'content'])('refuses TECH on photo %s', async (h) => {
    const { ctx } = routeOf([VehicleMediaController, h], 'GET');
    await expect(guardFor('TECH').canActivate(ctx)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it.each(READS)('keeps ACCOUNTING read on %p.%s', async (c, h) => {
    const { ctx } = routeOf([c, h], 'GET');
    await expect(guardFor('ACCOUNTING').canActivate(ctx)).resolves.toBe(true);
  });

  it.each(READS)('refuses TECH on %p.%s with 403', async (c, h) => {
    const { ctx } = routeOf([c, h], 'GET');
    await expect(guardFor('TECH').canActivate(ctx)).rejects.toThrow(
      ForbiddenException,
    );
  });
});
