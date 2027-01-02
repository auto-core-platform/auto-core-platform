import { vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import type { HrSiteScopeService } from './hr-site-scope.service.js';

/** The site scope of a caller who works at every active site (AUT-4928): no limit. */
export function allSitesScope(): HrSiteScopeService {
  return {
    employeeFilter: vi.fn((requestedId?: string) =>
      Promise.resolve(requestedId),
    ),
    assertEmployee: vi.fn().mockResolvedValue(undefined),
    assertEmployees: vi.fn().mockResolvedValue(undefined),
  } as unknown as HrSiteScopeService;
}

/** The site scope of a caller none of the employees belongs to. */
export function otherSiteScope(): HrSiteScopeService {
  const reject = (notFound?: (id: string) => Error, id = 'foreign') =>
    Promise.reject(
      notFound?.(id) ?? new NotFoundException(`Employee ${id} not found`),
    );
  return {
    employeeFilter: vi.fn().mockResolvedValue({ in: [] }),
    assertEmployee: vi.fn((id: string, notFound?: (id: string) => Error) =>
      reject(notFound, id),
    ),
    assertEmployees: vi.fn(
      (ids: string[], notFound?: (id: string) => Error) =>
        ids.length === 0 ? Promise.resolve() : reject(notFound, ids[0]),
    ),
  } as unknown as HrSiteScopeService;
}
