import { NotFoundException } from '@nestjs/common';
import type { HrSiteScopeService } from './hr-site-scope.service.js';

/** The site scope of a caller who works at every active site (AUT-4928): no limit. */
export function allSitesScope(): HrSiteScopeService {
  return {
    employeeFilter: jest.fn((requestedId?: string) =>
      Promise.resolve(requestedId),
    ),
    assertEmployee: jest.fn().mockResolvedValue(undefined),
    assertEmployees: jest.fn().mockResolvedValue(undefined),
  } as unknown as HrSiteScopeService;
}

/** The site scope of a caller none of the employees belongs to. */
export function otherSiteScope(): HrSiteScopeService {
  const reject = (notFound?: (id: string) => Error, id = 'foreign') =>
    Promise.reject(
      notFound?.(id) ?? new NotFoundException(`Employee ${id} not found`),
    );
  return {
    employeeFilter: jest.fn().mockResolvedValue({ in: [] }),
    assertEmployee: jest.fn((id: string, notFound?: (id: string) => Error) =>
      reject(notFound, id),
    ),
    assertEmployees: jest.fn(
      (ids: string[], notFound?: (id: string) => Error) =>
        ids.length === 0 ? Promise.resolve() : reject(notFound, ids[0]),
    ),
  } as unknown as HrSiteScopeService;
}
