import { describe, expect, it } from 'vitest';
import { occasionOf } from './tyre-prepare-occasion.js';

const task = (title: string, declined = false) => ({
  title,
  customer_declined_at: declined ? new Date(0) : null,
});

describe('occasionOf (AUT-4163)', () => {
  it.each([
    'Reifenwechsel',
    'Radwechsel bitte',
    'Räder wechseln',
    'Räderwechsel Sommer auf Winter',
    'Reifen tauschen',
    'Winterreifen montieren',
    'auf Sommerräder',
    'Reifen umstecken',
    'Tyre change',
    'wheel swap',
  ])('reads "%s" as a tyre change', (text) => {
    expect(occasionOf({ reported_issue: text }, undefined).tyreChange).toBe(
      true,
    );
  });

  it.each([
    'Ölservice',
    'Radlager wechseln',
    'Zahnrad wechseln',
    'Wischer tauschen',
    'Reifendruck prüfen',
  ])('does not read "%s" as a tyre change', (text) => {
    expect(occasionOf({ reported_issue: text }, undefined).tyreChange).toBe(
      false,
    );
  });

  it('knows the tenant type by its current name', () => {
    const order = { tasks: [task('Saisonservice Gummi')] };
    expect(occasionOf(order, 'Saisonservice Gummi').tyreChange).toBe(true);
    expect(occasionOf(order, 'Reifenwechsel').tyreChange).toBe(false);
  });

  it('joins issue and tasks once each and drops declined tasks', () => {
    expect(
      occasionOf(
        {
          reported_issue: ' Ölservice ',
          tasks: [
            task('Ölservice'),
            task('Bremsen  prüfen'),
            task('Reifenwechsel', true),
          ],
        },
        'Reifenwechsel',
      ),
    ).toEqual({ occasion: 'Ölservice · Bremsen prüfen', tyreChange: false });
  });

  it('has no occasion without text', () => {
    expect(occasionOf({ reported_issue: '  ', tasks: [] }, undefined)).toEqual({
      occasion: null,
      tyreChange: false,
    });
  });
});
