import { ArgumentsHost, Catch, ForbiddenException } from '@nestjs/common';
import { GlobalExceptionFilter } from '../common/filters/global-exception.filter.js';
import { FORBIDDEN_PERMISSION_CODE } from '../permissions/forbidden-permission.js';
import { periodUnlockForbidden } from './fiscal-period-unlock.service.js';

/** The permission refusal of the unlock routes carries its own code, so the client can name the action (AUT-2921). */
@Catch(ForbiddenException)
export class FiscalPeriodUnlockForbiddenFilter extends GlobalExceptionFilter {
  override catch(exception: unknown, host: ArgumentsHost): void {
    super.catch(
      isPermissionRefusal(exception) ? periodUnlockForbidden() : exception,
      host,
    );
  }
}

function isPermissionRefusal(exception: unknown): boolean {
  if (!(exception instanceof ForbiddenException)) return false;
  const body = exception.getResponse();
  return (
    typeof body === 'object' &&
    'code' in body &&
    body.code === FORBIDDEN_PERMISSION_CODE
  );
}
