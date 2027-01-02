import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  openingHoursError,
  WORKSHOP_CLOSE_BEFORE_OPEN,
} from './workshop-hours.errors.js';
import { validateSiteCreateInput } from '../site/site.validator.js';

describe('opening-hours errors (AUT-2477)', () => {
  it('answers close before open with a code and the field, no English sentence', () => {
    const error = openingHoursError(
      WORKSHOP_CLOSE_BEFORE_OPEN,
      'openingHours.1.closeTime',
    );
    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.getResponse()).toEqual({
      code: 'WORKSHOP_CLOSE_BEFORE_OPEN',
      message: 'WORKSHOP_CLOSE_BEFORE_OPEN',
      field_issues: [{ field: 'openingHours.1.closeTime', code: 'invalid' }],
    });
  });

  it('site create refuses a closing time before the opening time with that code', () => {
    const hours = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
      weekday,
      isClosed: false,
      openTime: '08:00',
      closeTime: weekday === 2 ? '07:00' : '17:00',
    }));
    try {
      validateSiteCreateInput(
        { name: 'S', openingHours: hours } as never,
        'AT',
      );
      throw new Error('expected a refusal');
    } catch (error) {
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'WORKSHOP_CLOSE_BEFORE_OPEN',
        field_issues: [{ field: 'openingHours.1.closeTime' }],
      });
    }
  });
});
