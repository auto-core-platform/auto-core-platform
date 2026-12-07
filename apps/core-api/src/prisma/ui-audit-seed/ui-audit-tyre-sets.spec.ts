import { evaluateTyreWheel } from '../../tyre-measurement/tyre-evaluation.js';
import { TYRE_SETS, tyreSetWheels } from './ui-audit-loaner-tyre.js';

describe('UI audit tyre sets (AUT-2110)', () => {
  const asOf = new Date();
  const statusOf = (key: string) => {
    const set = TYRE_SETS.find((candidate) => candidate.key === key);
    if (!set) throw new Error(`unknown set ${key}`);
    return tyreSetWheels(set).map(
      (wheel) =>
        evaluateTyreWheel(wheel, {
          country: 'AT',
          weightClass: 'UP_TO_3500_KG',
          asOf,
        }).status,
    );
  };

  it('gives every set four measured wheels with a valid DOT', () => {
    for (const set of TYRE_SETS) {
      const wheels = tyreSetWheels(set);
      expect(wheels.map((wheel) => wheel.position)).toEqual([
        'FL',
        'FR',
        'RL',
        'RR',
      ]);
      expect(wheels.every((wheel) => wheel.dot === set.dot)).toBe(true);
      expect(() => statusOf(set.key)).not.toThrow();
    }
  });

  it('has a set with the traffic light "Erneuerung empfohlen"', () => {
    expect(statusOf('UIA-RS-03')).toContain('RECOMMENDED');
  });

  it('has a winter set below 4 mm with a DOT older than 6 years', () => {
    const winter = TYRE_SETS.find((set) => set.key === 'UIA-RS-02');
    expect(winter?.season).toBe('WINTER');
    expect(winter?.tread).toBeLessThan(4);
    const year = 2000 + Number(winter?.dot.slice(2));
    expect(asOf.getFullYear() - year).toBeGreaterThan(6);
  });

  it('spreads the sets over two shelves and has one set on the car', () => {
    expect(new Set(TYRE_SETS.map((set) => set.shelf))).toEqual(
      new Set(['RL-A', 'RL-B']),
    );
    expect(TYRE_SETS.filter((set) => set.onVehicle)).toHaveLength(1);
  });
});
