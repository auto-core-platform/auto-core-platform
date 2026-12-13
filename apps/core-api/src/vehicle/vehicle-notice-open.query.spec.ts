import { openNoticeScope } from './vehicle-notice-open.query.js';

describe('openNoticeScope external_ref (AUT-1800)', () => {
  const tenantId = 'tenant-1';

  it.each([
    ['_', '\\_'],
    ['%', '\\%'],
    ['UIA_RC', 'UIA\\_RC'],
  ])('matches %s literally and keeps the tenant scope', (input, escaped) => {
    const where = openNoticeScope(
      tenantId,
      { external_ref: input },
      {},
    );

    expect(where.tenant_id).toBe(tenantId);
    expect(where.external_ref).toEqual({
      contains: escaped,
      mode: 'insensitive',
    });
  });
});
