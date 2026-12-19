import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import type { Request } from 'express';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { verifySignatureDispatchTask } from './signature-dispatch-task.js';

/**
 * Application authentication for the dispatch worker route (same pattern as the PDF and outbox workers). Runs after
 * CloudTasksWorkerGuard and binds the tenant from the signed payload, never from a header alone.
 */
@Injectable()
export class SignatureDispatchTaskGuard implements CanActivate {
  constructor(private readonly tenantContext: TenantContextService) {}

  canActivate(executionContext: ExecutionContext): boolean {
    const request = executionContext.switchToHttp().getRequest<Request>();
    const claims = verifySignatureDispatchTask(request.body, workerSecret());
    const routeMatches =
      request.params?.signatureRequestId === claims.signatureRequestId;
    // Cloud Tasks always sends the tenant header; a call without it is not a task.
    const tenantMatches = request.get('x-tenant-id') === claims.tenantId;
    if (!routeMatches || !tenantMatches) {
      throw new ForbiddenException(
        'Signature dispatch task does not match this request',
      );
    }
    this.tenantContext.setTenantIdForWorker(claims.tenantId);
    return true;
  }
}

function workerSecret(): string {
  const secret = process.env.CLOUD_TASKS_WORKER_SECRET;
  if (!secret) throw new InternalServerErrorException();
  return secret;
}
