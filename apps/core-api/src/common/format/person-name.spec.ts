import { describe, expect, it } from '@jest/globals';
import { personName } from './person-name.js';

const user = {
  firstName: 'Anna',
  lastName: 'Berger',
  email: 'anna@example.test',
  employees: [
    { name: 'Other Tenant Name', tenant_id: 'tenant-2' },
    { name: 'A. Berger', tenant_id: 'tenant-1' },
  ],
};
const unnamed = { ...user, firstName: null, lastName: '' };

describe('personName (AUT-3895)', () => {
  it('uses the account name first', () => {
    expect(personName(user, 'tenant-1')).toBe('Anna Berger');
  });

  it('uses the employee record of the same tenant when the account has no name', () => {
    expect(personName(unnamed, 'tenant-1')).toBe('A. Berger');
  });

  it('never takes an employee name of another tenant', () => {
    expect(personName(unnamed, 'tenant-3')).toBe('anna@example.test');
  });
});
