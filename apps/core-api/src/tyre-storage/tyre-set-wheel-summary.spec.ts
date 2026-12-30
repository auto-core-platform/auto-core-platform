import { TyreSeason } from '@prisma/client';
import { summarizeTyreSetWheels } from './tyre-set-wheel-summary.js';
import type { CreateTyreWheelDto } from '../tyre-measurement/tyre-measurement.dto.js';

const wheel = (
  position: CreateTyreWheelDto['position'],
  extra: Partial<CreateTyreWheelDto>,
): CreateTyreWheelDto => ({
  position,
  treadMiddleMm: 6,
  season: TyreSeason.WINTER,
  ...extra,
});

describe('summarizeTyreSetWheels', () => {
  it('takes brand, model and size from FL and collects every distinct DOT', () => {
    expect(
      summarizeTyreSetWheels([
        wheel('RL', { brand: 'Rear', size: '245/40 R17', dot: '1822' }),
        wheel('FL', {
          brand: 'Front',
          model: 'M',
          size: '225/45 R17',
          dot: '2321',
        }),
        wheel('FR', { dot: '2321' }),
        wheel('RR', { dot: ' 1822 ' }),
      ]),
    ).toEqual({
      brand: 'Front',
      model: 'M',
      dimension: '225/45 R17',
      dot_codes: ['1822', '2321'],
    });
  });

  it('falls back to FR and leaves unset fields out', () => {
    expect(
      summarizeTyreSetWheels([wheel('FR', { size: '205/55 R16' })]),
    ).toEqual({
      dimension: '205/55 R16',
    });
  });

  it('takes a rear pair from RL, else RR', () => {
    expect(
      summarizeTyreSetWheels([
        wheel('RR', { size: '255/35 R19' }),
        wheel('RL', { brand: 'Rear', size: '245/40 R19' }),
      ]),
    ).toEqual({ brand: 'Rear', dimension: '245/40 R19' });
    expect(
      summarizeTyreSetWheels([wheel('RR', { size: '255/35 R19' })]),
    ).toEqual({ dimension: '255/35 R19' });
  });
});
