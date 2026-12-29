import { BayKind } from '@prisma/client';
import {
  bayRequirementOf,
  withBayRequirements,
  type BayBoundType,
} from './workshop-planner.bay-requirement.js';

const types: BayBoundType[] = [
  { name: 'Service', seed_key: null, required_bay_kind: BayKind.LIFT },
  {
    name: 'Achsvermessung',
    seed_key: null,
    required_bay_kind: BayKind.ALIGNMENT,
  },
  {
    name: '§57a',
    seed_key: 'inspection_57a',
    required_bay_kind: BayKind.LIFT,
  },
];

describe('bayRequirementOf (AUT-4141)', () => {
  it('prefers the most special kind of several tasks', () => {
    expect(
      bayRequirementOf(
        [{ title: 'Service' }, { title: 'Achsvermessung' }],
        types,
      ),
    ).toEqual({ kind: BayKind.ALIGNMENT, typeName: 'Achsvermessung' });
  });

  it('matches the §57a task by its flag, not its title', () => {
    expect(
      bayRequirementOf(
        [{ title: '§57a Begutachtung', is_pickerl: true }],
        types,
      ),
    ).toEqual({ kind: BayKind.LIFT, typeName: '§57a' });
  });

  it('ignores declined tasks and orders without a typed task', () => {
    expect(
      bayRequirementOf(
        [{ title: 'Achsvermessung', customer_declined_at: new Date() }],
        types,
      ),
    ).toBeUndefined();
    expect(bayRequirementOf([{ title: 'Ölwechsel' }], types)).toBeUndefined();
  });

  it('leaves rows untouched without types that need a kind', () => {
    const rows = [{ orderId: 'a' }];
    expect(withBayRequirements(rows, [], [])).toBe(rows);
    expect(withBayRequirements(rows, [], undefined)).toBe(rows);
  });
});
