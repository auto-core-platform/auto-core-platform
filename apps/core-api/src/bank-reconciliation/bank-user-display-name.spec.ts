import { describe, expect, it } from 'vitest';
import { userDisplayName } from './bank-user-display-name.js';

describe('userDisplayName', () => {
  it('uses first and last name when present', () => {
    expect(
      userDisplayName({
        firstName: 'Thomas',
        lastName: 'Brunner',
        email: 'a@b.at',
      }),
    ).toBe('Thomas Brunner');
  });

  it('falls back to the e-mail for invited users without a name', () => {
    expect(
      userDisplayName({ firstName: null, lastName: ' ', email: 'a@b.at' }),
    ).toBe('a@b.at');
  });

  it('returns null without a user', () => {
    expect(userDisplayName(null)).toBeNull();
  });
});
