export const PLATFORM_TENANT_NOT_FOUND_CODE = 'PLATFORM_TENANT_NOT_FOUND';
export const PLATFORM_TENANT_INACTIVE_CODE = 'PLATFORM_TENANT_INACTIVE';
export const PLATFORM_TENANT_SLUG_INVALID_CODE = 'PLATFORM_TENANT_SLUG_INVALID';

const TENANT_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isValidTenantSlug(slug: string): boolean {
  return TENANT_SLUG_PATTERN.test(slug);
}
