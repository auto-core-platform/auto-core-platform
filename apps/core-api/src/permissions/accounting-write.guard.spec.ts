import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it } from '@jest/globals';
import { CreditNotesController } from '../credit-notes/credit-notes.controller.js';
import { SavedViewsController } from '../saved-views/saved-views.controller.js';
import { VehicleSaleController } from '../vehicle-stock/vehicle-sale.controller.js';
import { AccountingWriteGuard } from './accounting-write.guard.js';
import { DunningApprovalController } from '../finance/dunning/notice/dunning-approval.controller.js';

type Handler = (...args: never[]) => unknown;

function contextFor(
  target: { controller: object; handler: Handler },
  user: object | undefined,
  method: string,
): ExecutionContext {
  return {
    getType: () => 'http',
    getClass: () => target.controller,
    getHandler: () => target.handler,
    switchToHttp: () => ({ getRequest: () => ({ user, method }) }),
  } as unknown as ExecutionContext;
}

const accounting = { userId: 'u1', tenantId: 't1', role: 'ACCOUNTING' };
const guard = new AccountingWriteGuard();
const finalize = {
  controller: VehicleSaleController,
  handler: VehicleSaleController.prototype.finalize as Handler,
};
const findOne = {
  controller: VehicleSaleController,
  handler: VehicleSaleController.prototype.findOne as Handler,
};
const savedViewCreate = {
  controller: SavedViewsController,
  handler: SavedViewsController.prototype.create as Handler,
};

describe('AccountingWriteGuard (AUT-2420)', () => {
  // Scenario 1
  it('refuses ACCOUNTING on a write the table does not allow it', () => {
    expect(() =>
      guard.canActivate(contextFor(finalize, accounting, 'POST')),
    ).toThrow(ForbiddenException);
  });

  // AUT-1352: credit-note writes are open to ACCOUNTING
  it('admits ACCOUNTING on a credit-note finalize', () => {
    expect(
      guard.canActivate(
        contextFor(
          {
            controller: CreditNotesController,
            handler: CreditNotesController.prototype.finalize,
          },
          accounting,
          'POST',
        ),
      ),
    ).toBe(true);
  });

  // AUT-1085: a member grant opens the approval; PermissionGuard decides who holds it.
  it('leaves the dunning approval to its permission guard', () => {
    expect(
      guard.canActivate(
        contextFor(
          {
            controller: DunningApprovalController,
            handler: DunningApprovalController.prototype.approve,
          },
          accounting,
          'POST',
        ),
      ),
    ).toBe(true);
  });

  // Scenario 2
  it('admits an ACCOUNTING write the table allows', () => {
    expect(
      guard.canActivate(contextFor(savedViewCreate, accounting, 'POST')),
    ).toBe(true);
  });

  // Scenario 3
  it('leaves reads of ACCOUNTING alone', () => {
    expect(guard.canActivate(contextFor(findOne, accounting, 'GET'))).toBe(
      true,
    );
  });

  // Scenario 4
  it.each(['OWNER', 'ADMIN', 'SALES'])('does not restrict %s', (role) => {
    expect(
      guard.canActivate(contextFor(finalize, { ...accounting, role }, 'POST')),
    ).toBe(true);
  });

  // Scenario 5 and anti-criterion: a controller without a table entry
  it('denies ACCOUNTING on a write route without an operation-table entry', () => {
    class FixtureController {
      write() {
        return null;
      }
    }
    const fixture = {
      controller: FixtureController,
      handler: FixtureController.prototype.write as Handler,
    };
    expect(() =>
      guard.canActivate(contextFor(fixture, accounting, 'POST')),
    ).toThrow(ForbiddenException);
    expect(() =>
      guard.canActivate(contextFor(fixture, accounting, 'DELETE')),
    ).toThrow(ForbiddenException);
    expect(guard.canActivate(contextFor(fixture, accounting, 'GET'))).toBe(
      true,
    );
  });

  it('leaves API keys and unauthenticated routes to their own guards', () => {
    expect(
      guard.canActivate(
        contextFor(finalize, { ...accounting, apiKeyId: 'k1' }, 'POST'),
      ),
    ).toBe(true);
    expect(guard.canActivate(contextFor(finalize, undefined, 'POST'))).toBe(
      true,
    );
  });
});
