import { describe, expect, it } from 'vitest';
import { withClearedCustomFields } from './vehicle-cleared-fields.js';

describe('withClearedCustomFields (AUT-4284)', () => {
  it('adds the cleared fields to the answer', () => {
    const cleared = [{ key: 'nr', label: 'Nummer', label_en: 'Number' }];
    expect(withClearedCustomFields({ id: 'v' }, cleared)).toEqual({
      id: 'v',
      cleared_custom_fields: cleared,
    });
  });

  it('leaves the answer unchanged when nothing was cleared', () => {
    const answer = { id: 'v' };
    expect(withClearedCustomFields(answer, [])).toBe(answer);
  });
});
