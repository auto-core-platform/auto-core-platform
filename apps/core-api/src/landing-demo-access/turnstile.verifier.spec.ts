import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from 'vitest';
import { TurnstileVerifier } from './turnstile.verifier.js';

describe('TurnstileVerifier (S14)', () => {
  const verifier = new TurnstileVerifier();
  const environment = process.env.NODE_ENV;
  let fetchMock: MockInstance<typeof fetch>;

  beforeEach(() => {
    fetchMock = vi.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    process.env.NODE_ENV = environment;
    fetchMock.mockRestore();
  });

  const answer = (body: object, status = 200) =>
    fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));

  it('refuses everybody in production while the captcha is switched off', async () => {
    const off = { turnstileEnabled: false, turnstileSecret: undefined };

    await expect(verifier.verify(off, { token: 't' })).resolves.toBe(true);
    process.env.NODE_ENV = 'production';
    await expect(verifier.verify(off, { token: 't' })).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['the secret', undefined, 'token'],
    ['a secret of blanks', '  ', 'token'],
    ['the token', 'secret', undefined],
  ])('refuses without %s and asks nobody', async (_case, secret, token) => {
    await expect(
      verifier.verify(
        { turnstileEnabled: true, turnstileSecret: secret },
        { token },
      ),
    ).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('follows the answer of the captcha service', async () => {
    const on = { turnstileEnabled: true, turnstileSecret: 'secret' };

    answer({ success: true });
    await expect(verifier.verify(on, { token: 't' })).resolves.toBe(true);
    answer({ success: false });
    await expect(verifier.verify(on, { token: 't' })).resolves.toBe(false);
    answer({ success: true }, 500);
    await expect(verifier.verify(on, { token: 't' })).resolves.toBe(false);
  });
});
