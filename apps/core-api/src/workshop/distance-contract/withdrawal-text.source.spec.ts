import { CodeWithdrawalTextSource } from './withdrawal-text.source.js';

describe('CodeWithdrawalTextSource (AUT-4239)', () => {
  it.each(['AT', 'DE'] as const)(
    'has no bundle for %s until the official wording is in',
    (country) => {
      expect(new CodeWithdrawalTextSource().find(country)).toBeNull();
    },
  );
});
