import { describe, expect, it } from 'vitest';
import { OPERATION_TABLE } from './operation-table.js';

describe('working time limits operation table (AUT-3010)', () => {
  const legacy = (handler: string) => {
    const entry = OPERATION_TABLE[`HrAttendanceRulesController.${handler}`];
    if (entry?.kind !== 'protected') throw new Error(`${handler} unprotected`);
    return [...entry.legacy].sort();
  };

  it.each(['getRules', 'updateRules'])(
    'keeps %s to OWNER and ADMIN (403 for every other role)',
    (handler) => {
      expect(legacy(handler)).toEqual(['ADMIN', 'OWNER']);
    },
  );

  it('lets ACCOUNTING read the hints of the month report (AUT-3018)', () => {
    expect(legacy('getHints')).toEqual(['ACCOUNTING', 'ADMIN', 'OWNER']);
  });

  it('lets every role read its own hints', () => {
    expect(legacy('getMyHints')).toContain('TECH');
  });
});
