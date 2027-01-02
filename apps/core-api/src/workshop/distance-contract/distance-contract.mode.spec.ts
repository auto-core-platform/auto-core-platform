import {
  onlineOrderMode,
  type DistanceOrder,
} from './distance-contract.mode.js';
import {
  FakeWithdrawalTextSource,
  fakeSeller,
} from './distance-contract.spec.support.js';

const source = new FakeWithdrawalTextSource();
const noTexts = { find: () => null };

const snapshot = (type: 'PRIVATE' | 'COMPANY' = 'PRIVATE') => ({
  customer: { type } as never,
  seller: fakeSeller(),
});

const customer = {
  id: 'customer-1',
  email: 'erika@example.at',
  contact_email_ok: true,
};

const remoteOrder = (
  overrides: Partial<DistanceOrder> = {},
): DistanceOrder => ({
  status: 'INTAKE',
  intake_channel: 'REMOTE_ONLY',
  customer,
  ...overrides,
});

describe('onlineOrderMode (AUT-4239)', () => {
  const previous = process.env.CUSTOMER_ESTIMATE_SEND_ENABLED;

  beforeEach(() => {
    process.env.CUSTOMER_ESTIMATE_SEND_ENABLED = 'true';
  });

  afterAll(() => {
    if (previous === undefined) {
      delete process.env.CUSTOMER_ESTIMATE_SEND_ENABLED;
    } else {
      process.env.CUSTOMER_ESTIMATE_SEND_ENABLED = previous;
    }
  });

  it('offers a private remote order with its texts', () => {
    const online = onlineOrderMode(source, snapshot(), remoteOrder());

    expect(online.mode).toBe('DISTANCE');
    expect(online.mode === 'DISTANCE' && online.texts.version).toBe('fake-v1');
  });

  it.each([
    ['a company', 'COMPANY', {}],
    ['a car in the shop', 'PRIVATE', { check_in: { status: 'COMPLETED' } }],
    ['started work', 'PRIVATE', { status: 'IN_PROGRESS' }],
    ['a handed-over car', 'PRIVATE', { vehicle_handed_over_at: new Date(0) }],
    ['an unanswered intake question', 'PRIVATE', { intake_channel: null }],
  ] as const)('leaves %s as before', (_name, type, overrides) => {
    expect(
      onlineOrderMode(
        source,
        snapshot(type),
        remoteOrder(overrides as Partial<DistanceOrder>),
      ),
    ).toEqual({ mode: 'PLAIN' });
  });

  it('blocks without a text bundle', () => {
    expect(onlineOrderMode(noTexts, snapshot(), remoteOrder())).toEqual({
      mode: 'BLOCKED',
    });
  });

  it.each([
    ['no customer', { customer: null }],
    [
      'an unconfirmed address',
      { customer: { ...customer, contact_email_ok: false } },
    ],
    ['no address', { customer: { ...customer, email: null } }],
  ])('blocks with %s', (_name, overrides) => {
    expect(onlineOrderMode(source, snapshot(), remoteOrder(overrides))).toEqual(
      { mode: 'BLOCKED' },
    );
  });

  it('blocks while the customer send flag is off', () => {
    process.env.CUSTOMER_ESTIMATE_SEND_ENABLED = 'false';

    expect(onlineOrderMode(source, snapshot(), remoteOrder())).toEqual({
      mode: 'BLOCKED',
    });
  });

  it('looks at the address of the contact who approves', () => {
    const order = remoteOrder({
      approver_kind: 'CONTACT',
      approver_customer: { ...customer, id: 'contact-1', email: null },
    });

    expect(onlineOrderMode(source, snapshot(), order)).toEqual({
      mode: 'BLOCKED',
    });
  });
});
