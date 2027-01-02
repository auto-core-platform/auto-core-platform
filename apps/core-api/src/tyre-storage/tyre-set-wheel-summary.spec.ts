import { describe, expect, it } from 'vitest';
import { TyreSeason } from '@prisma/client';
import {
  axleValue,
  mergeAxleValues,
  summarizeTyreSetWheels,
} from './tyre-set-wheel-summary.js';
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
  it('takes brand, model and size from FL, adds a differing rear and collects every distinct DOT', () => {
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
      brand: 'Front · Rear',
      model: 'M',
      dimension: '225/45 R17 · 245/40 R17',
      dot_codes: ['1822', '2321'],
    });
  });

  it('AUT-4181: keeps brand and size of a staggered rear axle', () => {
    const rear = { brand: 'Michelin', size: '225/50 R17' };
    expect(
      summarizeTyreSetWheels([
        wheel('FL', { brand: 'Conti', size: '205/55 R16' }),
        wheel('RL', rear),
        wheel('RR', rear),
      ]),
    ).toEqual({
      brand: 'Conti · Michelin',
      dimension: '205/55 R16 · 225/50 R17',
    });
  });

  it('AUT-4181: gives each wheel the value of its axle', () => {
    expect(axleValue('205/55 R16 · 225/50 R17', 'FR')).toBe('205/55 R16');
    expect(axleValue('205/55 R16 · 225/50 R17', 'RL')).toBe('225/50 R17');
    expect(axleValue('205/55 R16', 'RR')).toBe('205/55 R16');
    expect(axleValue(null, 'FL')).toBeNull();
  });

  it('AUT-4181: merges an update per axle and keeps the axle that is not sent', () => {
    const stored = 'Conti · Michelin';
    expect(mergeAxleValues({ front: 'Conti', rear: 'Michelin' }, null)).toBe(
      stored,
    );
    expect(mergeAxleValues({ front: 'Pirelli' }, stored)).toBe(
      'Pirelli · Michelin',
    );
    expect(mergeAxleValues({ rear: 'Pirelli' }, stored)).toBe(
      'Conti · Pirelli',
    );
    expect(mergeAxleValues({ front: 'Pirelli', rear: 'Pirelli' }, stored)).toBe(
      'Pirelli',
    );
    expect(mergeAxleValues({ rear: 'Pirelli' }, null)).toBe('Pirelli');
    expect(mergeAxleValues({}, stored)).toBeUndefined();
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
