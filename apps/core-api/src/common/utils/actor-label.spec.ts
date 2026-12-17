import { resolveActorLabel } from './actor-label.js';

describe('resolveActorLabel (AUT-2558)', () => {
  const employees = [
    { tenant_id: 'other', name: 'Other Tenant Name' },
    { tenant_id: 't1', name: ' Mitarbeiter Name ' },
  ];

  it('prefers the employee name of this tenant', () => {
    expect(
      resolveActorLabel({ firstName: 'A', lastName: 'B', employees }, 't1'),
    ).toBe('Mitarbeiter Name');
  });

  it('falls back to first and last name', () => {
    expect(
      resolveActorLabel(
        { firstName: 'Anna', lastName: 'Huber', employees: [] },
        't1',
      ),
    ).toBe('Anna Huber');
    expect(resolveActorLabel({ firstName: 'Anna', lastName: null }, 't1')).toBe(
      'Anna',
    );
  });

  it('is null without any name and never contains an e-mail address', () => {
    const user = {
      firstName: null,
      lastName: ' ',
      email: 'qa-admin@local.test',
      employees: [{ tenant_id: 'other', name: 'x' }],
    };
    const label = resolveActorLabel(user, 't1');
    expect(label).toBeNull();
    expect(resolveActorLabel(null, 't1')).toBeNull();
    expect(JSON.stringify([label])).not.toContain('@');
  });
});
