import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import {
  isApiKeyPrincipal,
  type AuthenticatedUser,
} from '../auth/types/authenticated-user.js';
import { OPERATION_TABLE } from './operation-table.js';
import type { OperationEntry } from './operation-types.js';
import { forbiddenPermission } from './forbidden-permission.js';

/**
 * AUT-1085: writes an ACCOUNTING member holds only with a member grant; the route's PermissionGuard decides.
 */
const MEMBER_GRANTED_OPERATIONS: ReadonlySet<string> = new Set([
  'DunningApprovalController.approve',
  'DunningApprovalController.undo',
  'DunningNoticeStatusController.send',
  'DunningNoticeStatusController.cancel',
  'DunningNoticePdfController.generate',
]);

/** A route without a table entry is denied. */
function mayWrite(key: string): boolean {
  if (!Object.hasOwn(OPERATION_TABLE, key)) {
    return false;
  }
  return (
    MEMBER_GRANTED_OPERATIONS.has(key) ||
    isAccountingAdmitted(OPERATION_TABLE[key])
  );
}

const READ_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Whether the operation table admits ACCOUNTING; other route kinds keep their own policy. */
function isAccountingAdmitted(operation: OperationEntry): boolean {
  switch (operation.kind) {
    case 'protected':
      return operation.legacy.includes('ACCOUNTING');
    case 'session':
    case 'api_key':
      return operation.legacy?.includes('ACCOUNTING') ?? false;
    default:
      return true;
  }
}

/**
 * Interim global restriction (AUT-2420): until PermissionGuard is registered globally, a signed-in
 * ACCOUNTING member may only call a non-read route that the operation table allows ACCOUNTING.
 * A route without a table entry is denied (deny by default). Public routes, API keys, workers and
 * every other role are left to their existing policy.
 */
@Injectable()
export class AccountingWriteGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') {
      return true;
    }
    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: AuthenticatedUser }>();
    const { user } = request;
    if (
      !user?.tenantId ||
      user.role !== 'ACCOUNTING' ||
      isApiKeyPrincipal(user) ||
      READ_METHODS.has(request.method.toUpperCase())
    ) {
      return true;
    }
    const key = `${context.getClass().name}.${context.getHandler().name}`;
    if (!mayWrite(key)) {
      throw forbiddenPermission();
    }
    return true;
  }
}
