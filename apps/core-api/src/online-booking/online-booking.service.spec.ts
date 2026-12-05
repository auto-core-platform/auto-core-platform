import {
  APPOINTMENT_TYPE_SEEDS,
  PUBLIC_SLUG_PATTERN,
} from './online-booking.constants.js';
import { buildPublicSlug } from './online-booking.service.js';

describe('buildPublicSlug', () => {
  it('slugifies the site name and appends the suffix', () => {
    expect(buildPublicSlug('Werkstatt Müller & Söhne', 'ab12cd')).toBe(
      'werkstatt-muller-sohne-ab12cd',
    );
  });

  it('falls back to a generic base when the name has no usable characters', () => {
    expect(buildPublicSlug('!!!', 'ab12cd')).toBe('werkstatt-ab12cd');
  });

  it('never exceeds the 48 character limit and matches the public pattern', () => {
    const slug = buildPublicSlug('a'.repeat(200), 'ab12cd');
    expect(slug.length).toBeLessThanOrEqual(48);
    expect(PUBLIC_SLUG_PATTERN.test(slug)).toBe(true);
  });
});

describe('APPOINTMENT_TYPE_SEEDS', () => {
  it('matches the ADR-0041 seed catalogue', () => {
    expect(APPOINTMENT_TYPE_SEEDS.map((s) => [s.key, s.minutes])).toEqual([
      ['service', 120],
      ['inspection_57a', 60],
      ['tyre_change', 30],
      ['diagnosis', 60],
      ['other', 60],
    ]);
  });
});
