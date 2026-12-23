import { OPERATION_TABLE } from './operation-table.js';
import { legacyAccess } from './permission-resolver.js';

function entryOf(handler: string) {
  const entry = OPERATION_TABLE[`HrController.${handler}`];
  if (entry?.kind !== 'protected') throw new Error(`${handler} not protected`);
  return entry;
}

describe('people leave-notices operation table (AUT-3086)', () => {
  it('allows every role including DEMO to listMyLeaveNotices', () => {
    const entry = entryOf('listMyLeaveNotices');
    expect(entry.permissions).toEqual(['hr.self.leave.read']);
    expect([...entry.legacy].sort()).toEqual([
      'ACCOUNTING',
      'ADMIN',
      'DEMO',
      'OWNER',
      'SALES',
      'TECH',
    ]);
  });

  it('excludes DEMO from markMyLeaveNoticeRead', () => {
    const entry = entryOf('markMyLeaveNoticeRead');
    expect(entry.permissions).toEqual(['hr.self.leave.read']);
    expect([...entry.legacy].sort()).toEqual([
      'ACCOUNTING',
      'ADMIN',
      'OWNER',
      'SALES',
      'TECH',
    ]);
  });

  it.each(['listManagerLeaveNotices', 'markManagerLeaveNoticeRead'] as const)(
    'keeps %s to OWNER and ADMIN',
    (handler) => {
      const entry = entryOf(handler);
      expect(entry.permissions).toEqual(['hr.leave.decide']);
      expect([...entry.legacy].sort()).toEqual(['ADMIN', 'OWNER']);
    },
  );

  it.each([
    ['OWNER', true],
    ['ADMIN', true],
    ['SALES', false],
    ['TECH', false],
    ['ACCOUNTING', false],
    ['DEMO', false],
  ] as const)('%s holds hr.leave.decide: %s', (role, held) => {
    expect(legacyAccess(role).permissions.has('hr.leave.decide')).toBe(held);
  });
});
