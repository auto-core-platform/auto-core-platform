import { describe, expect, it } from 'vitest';
import { BadRequestError } from '../../../common/errors/application-errors.js';
import { ScannerBusinessError } from '../scanner-errors.js';
import { parseConditions, parseSpecification } from './depot-input.js';

const NOW = new Date('2026-12-05T12:00:00Z');
const condition = (depth?: string, damages: string[] = []) => ({
  ...(depth === undefined ? { ProfileDepth: '' } : { ProfileDepth: depth }),
  Damages: damages.length > 0 ? { string: damages } : '',
});

describe('depot request parsing (ADR-0044 section 9)', () => {
  describe('conditions', () => {
    it('maps FrontLeft, FrontRight, BackLeft, BackRight to FL, FR, RL, RR', () => {
      const parsed = parseConditions({
        FrontLeft: condition('6.5', ['Cut']),
        FrontRight: condition('6'),
        BackLeft: condition('5,5'),
        BackRight: condition('1.006'),
        AdditionalDamageNotes: ' Scratch ',
      });

      expect(parsed.readings).toEqual([
        { position: 'FL', profileDepth: 6.5, damages: ['Cut'] },
        { position: 'FR', profileDepth: 6, damages: [] },
        { position: 'RL', profileDepth: 5.5, damages: [] },
        { position: 'RR', profileDepth: 1.01, damages: [] },
      ]);
      expect(parsed.note).toBe('Scratch');
    });

    it('reads one damage as a string and several as a list', () => {
      const parsed = parseConditions({
        FrontLeft: { ProfileDepth: '5', Damages: { string: 'Cut' } },
        FrontRight: condition('5', ['Cut', 'Cut', 'Bulge']),
      });

      expect(parsed.readings.map((r) => r.damages)).toEqual([
        ['Cut'],
        ['Cut', 'Bulge'],
      ]);
    });

    it.each([
      ['a nil depth', { FrontLeft: condition(undefined) }],
      ['a missing depth element', { FrontLeft: { Damages: '' } }],
      ['a negative depth', { FrontLeft: condition('-1') }],
      ['a depth above 20 mm', { FrontLeft: condition('21') }],
      ['a text depth', { FrontLeft: condition('deep') }],
      ['no tyre at all', {}],
    ])('refuses %s with the profile depth error', (_, request) => {
      expect(() => parseConditions(request)).toThrow(
        expect.objectContaining({ soapStatusCode: 'A10602' }),
      );
    });

    it('refuses more than 10 damages or a damage over 80 characters', () => {
      const many = Array.from({ length: 11 }, (_, i) => `d${i}`);
      expect(() =>
        parseConditions({ FrontLeft: condition('5', many) }),
      ).toThrow(BadRequestError);
      expect(() =>
        parseConditions({ FrontLeft: condition('5', ['x'.repeat(81)]) }),
      ).toThrow(BadRequestError);
    });
  });

  describe('specification', () => {
    const tires = {
      Width: '205',
      WidthHeightRatio: '55',
      Diameter: '16',
      LoadCapacity: '91',
      SpeedIndex: 'v',
      Manufacturer: 'Michelin',
      Model: 'Alpin 6',
    };

    it('reads brand, model, dimension, rim type and DOTs in FL, FR, RL, RR order', () => {
      const parsed = parseSpecification(
        {
          Front: {
            Left: { DOT: 'DOT XXXX 2319' },
            Right: { DOT: '2319' },
            TireSpecifications: tires,
            RimSpecifications: { Type: 'alloy' },
          },
          Back: { Left: { DOT: '2419' }, Right: { DOT: '2420' } },
        },
        NOW,
      );

      expect(parsed).toEqual({
        brand: { front: 'Michelin', rear: undefined },
        model: { front: 'Alpin 6', rear: undefined },
        dimension: { front: '205/55 R16 91V', rear: undefined },
        rimType: 'ALLOY',
        dots: ['DOT XXXX 2319', '2319', '2419', '2420'],
      });
    });

    it('reads the back axle on its own', () => {
      const parsed = parseSpecification(
        {
          Front: { TireSpecifications: tires },
          Back: {
            TireSpecifications: {
              ...tires,
              Width: '225',
              WidthHeightRatio: '50',
              Diameter: '17',
              Manufacturer: 'Continental',
            },
          },
        },
        NOW,
      );

      expect(parsed.brand).toEqual({ front: 'Michelin', rear: 'Continental' });
      expect(parsed.dimension).toEqual({
        front: '205/55 R16 91V',
        rear: '225/50 R17 91V',
      });
    });

    it('leaves fields that are not sent undefined', () => {
      expect(parseSpecification({ Front: { Left: { DOT: '' } } }, NOW)).toEqual(
        {
          brand: {},
          model: {},
          dimension: {},
          rimType: undefined,
          dots: [undefined, undefined, undefined, undefined],
        },
      );
    });

    it.each(['not-a-dot', '2399', '0019', '9930'])(
      'refuses the DOT %s',
      (dot) => {
        expect(() =>
          parseSpecification({ Back: { Right: { DOT: dot } } }, NOW),
        ).toThrow(expect.objectContaining({ soapStatusCode: 'A10603' }));
      },
    );

    it('refuses a DOT in the future', () => {
      expect(() =>
        parseSpecification({ Front: { Left: { DOT: '0140' } } }, NOW),
      ).toThrow(ScannerBusinessError);
    });

    it('refuses an incomplete dimension and an unknown rim type', () => {
      expect(() =>
        parseSpecification(
          { Front: { TireSpecifications: { Width: '205' } } },
          NOW,
        ),
      ).toThrow(BadRequestError);
      expect(() =>
        parseSpecification(
          { Front: { RimSpecifications: { Type: 'Wood' } } },
          NOW,
        ),
      ).toThrow(BadRequestError);
    });
  });
});
