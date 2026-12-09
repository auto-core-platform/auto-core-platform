import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  isApiKeyPrincipal,
  type AuthenticatedUser,
} from '../auth/types/authenticated-user.js';
import { OPERATION_TABLE } from './operation-table.js';
import type { OperationEntry } from './operation-types.js';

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
    const operation = Object.hasOwn(OPERATION_TABLE, key)
      ? OPERATION_TABLE[key]
      : undefined;
    if (!operation || !isAccountingAdmitted(operation)) {
      throw new ForbiddenException('Missing permission for this operation.');
    }
    return true;
  }
}
