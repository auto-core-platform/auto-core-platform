import { describe, expect, it } from 'vitest';
import { assertMaySign } from './loaner-protocol.service.js';

const booking = (
  status: 'RESERVED' | 'HANDED_OVER' | 'RETURNED',
  signed: ('HANDOVER' | 'RETURN')[] = [],
) => ({ status, protocol_signatures: signed.map((phase) => ({ phase })) });

const withDeductible = { deductibleCents: 50_000 };
const code = (run: () => void) => {
  try {
    run();
  } catch (error) {
    return (error as { getResponse: () => { code: string } }).getResponse()
      .code;
  }
  return null;
};

describe('assertMaySign', () => {
  it('needs the deductible tick at hand-over only', () => {
    expect(
      code(() =>
        assertMaySign(
          booking('HANDED_OVER'),
          'HANDOVER',
          withDeductible,
          false,
        ),
      ),
    ).toBe('LOANER_DEDUCTIBLE_ACK_REQUIRED');
    expect(
      code(() =>
        assertMaySign(booking('HANDED_OVER'), 'HANDOVER', withDeductible, true),
      ),
    ).toBeNull();
    expect(
      code(() =>
        assertMaySign(booking('RETURNED'), 'RETURN', withDeductible, false),
      ),
    ).toBeNull();
    expect(
      code(() =>
        assertMaySign(booking('HANDED_OVER'), 'HANDOVER', null, false),
      ),
    ).toBeNull();
  });

  it('refuses a phase that has not happened or is already signed', () => {
    expect(
      code(() => assertMaySign(booking('RESERVED'), 'HANDOVER', null, true)),
    ).toBe('LOANER_PROTOCOL_NOT_SIGNABLE');
    expect(
      code(() => assertMaySign(booking('HANDED_OVER'), 'RETURN', null, true)),
    ).toBe('LOANER_PROTOCOL_NOT_SIGNABLE');
    expect(
      code(() =>
        assertMaySign(booking('RETURNED', ['RETURN']), 'RETURN', null, true),
      ),
    ).toBe('LOANER_PROTOCOL_ALREADY_SIGNED');
  });
});
