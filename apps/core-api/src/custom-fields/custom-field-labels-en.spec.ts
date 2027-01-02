import { describe, expect, it } from 'vitest';
import { CustomFieldType, Prisma } from '@prisma/client';
import { optionLabelsEnData } from './custom-field-labels-en.js';

const previous = {
  options: ['Gold', 'Silber'],
  retired_options: ['Alt'],
  option_labels_en: { Gold: 'Gold', Silber: 'Silver', Alt: 'Old' },
};
const select = (overrides: Partial<Parameters<typeof optionLabelsEnData>[0]>) =>
  optionLabelsEnData({
    type: CustomFieldType.SELECT,
    requested: undefined,
    submitted: undefined,
    previous,
    next: previous,
    ...overrides,
  });

describe('optionLabelsEnData (AUT-4281)', () => {
  it('leaves the labels when neither labels nor options change', () => {
    expect(select({})).toBeUndefined();
  });

  it('keeps the label of a removed option while records still hold it', () => {
    expect(
      select({
        submitted: ['Silber'],
        next: { options: ['Silber'], retired_options: ['Alt', 'Gold'] },
      }),
    ).toEqual({ Silber: 'Silver', Alt: 'Old', Gold: 'Gold' });
  });

  it('drops the label of a removed option nobody holds', () => {
    expect(
      select({
        submitted: ['Silber'],
        next: { options: ['Silber'], retired_options: null },
      }),
    ).toEqual({ Silber: 'Silver' });
  });

  it('replaces the labels of the sent options and keeps retired and unconverted ones', () => {
    expect(
      select({
        requested: { Silber: ' Silver 2 ' },
        submitted: ['Silber'],
        converted: ['Gold'],
        next: { options: ['Silber', 'Gold'], retired_options: ['Alt'] },
      }),
    ).toEqual({ Silber: 'Silver 2', Gold: 'Gold', Alt: 'Old' });
  });

  it('clears the labels of the current options with null', () => {
    expect(
      select({
        requested: null,
        next: { options: previous.options, retired_options: null },
      }),
    ).toBe(Prisma.DbNull);
  });

  it('accepts a label for an option a repeated conversion has already removed', () => {
    expect(
      select({
        requested: { Weg: 'Gone' },
        converted: ['Weg'],
        next: { options: ['Gold'], retired_options: null },
        submitted: ['Gold'],
      }),
    ).toBe(Prisma.DbNull);
  });

  it.each([
    ['an unknown option', { Platin: 'Platinum' }],
    ['a value that is no text', { Gold: 1 }],
    ['a text over 100 characters', { Gold: 'x'.repeat(101) }],
  ])('rejects %s', (_name, requested) => {
    expect(() => select({ requested })).toThrow(
      'English option labels must map an option',
    );
  });

  it('has no option labels for other field types', () => {
    expect(
      select({ type: CustomFieldType.TEXT, requested: null }),
    ).toBeUndefined();
    expect(() =>
      select({ type: CustomFieldType.TEXT, requested: { Gold: 'Gold' } }),
    ).toThrow();
  });
});
