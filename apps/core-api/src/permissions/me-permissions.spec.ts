import { buildMePermissions } from './me-permissions.js';
import { legacyAccess } from './permission-resolver.js';

const principal = { tenantId: 'tenant-1', userId: 'user-1' };

describe('buildMePermissions', () => {
  it('returns the sorted set, identity and version of a SALES member', () => {
    const result = buildMePermissions(legacyAccess('SALES'), principal);
    expect(result).toMatchObject({
      tenantId: 'tenant-1',
      memberId: 'user-1',
      uiProfile: 'STANDARD',
    });
    expect(result.permissions).toEqual([...result.permissions].sort());
    expect(result.permissions).toContain('customer.note.read');
    expect(result.permissions).not.toContain('views.shared.manage');
    expect(result.permissionsVersion).toMatch(/^p\d+-[0-9a-f]{16}$/);
  });

  it('gives the mechanic profile to TECH and none to a member without a role', () => {
    expect(buildMePermissions(legacyAccess('TECH'), principal).uiProfile).toBe(
      'MECHANIC',
    );
    const empty = buildMePermissions(legacyAccess(null), principal);
    expect(empty.uiProfile).toBe('NONE');
    expect(empty.permissions).toEqual([]);
  });

  it('changes the version with the role and keeps it stable for the same access', () => {
    const owner = buildMePermissions(legacyAccess('OWNER'), principal);
    expect(buildMePermissions(legacyAccess('OWNER'), principal)).toEqual(owner);
    expect(
      buildMePermissions(legacyAccess('SALES'), principal).permissionsVersion,
    ).not.toBe(owner.permissionsVersion);
  });
});
