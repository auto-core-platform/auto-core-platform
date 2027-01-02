import {
  afterAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from 'vitest';
import { Logger } from '@nestjs/common';
import type { Auth } from 'firebase-admin/auth';
import type { EmailProviderResolver } from '../notifications/email/email-provider.resolver.js';
import { EmailProviderError } from '../notifications/email/email-provider.js';
import { FakeEmailProvider } from '../notifications/email/fake-email-provider.js';
import {
  buildInvitationMessage,
  invitationRoleLabel,
  TenantInvitationService,
  type InvitationContext,
} from './tenant-member.invitation.js';
import { resolveInvitationStatuses } from './tenant-member.invitation-status.js';

const ctx: InvitationContext = {
  email: 'neu@example.at',
  tenantName: 'Autohaus Muster',
  inviterLabel: 'chef@example.at',
  roleLabel: 'Mechaniker',
  language: 'de',
  idempotencyKey: 'key-1',
};

describe('TenantInvitationService', () => {
  const fake = new FakeEmailProvider();
  const resolver = { resolve: () => fake } as unknown as EmailProviderResolver;
  const service = new TenantInvitationService(resolver);
  const auth = {
    generatePasswordResetLink: vi.fn(),
  } as unknown as Auth & { generatePasswordResetLink: Mock };
  const env = { ...process.env };

  beforeEach(() => {
    fake.reset();
    auth.generatePasswordResetLink.mockReset();
    auth.generatePasswordResetLink.mockResolvedValue('https://auth/reset?x=1');
    process.env.NOTIFICATION_EMAIL_MODE = 'fake';
    process.env.NOTIFICATION_EMAIL_FROM_ADDRESS = 'noreply@example.at';
  });

  afterAll(() => {
    process.env = env;
  });

  it('sends exactly one invitation e-mail containing the set-password link', async () => {
    const result = await service.deliver(auth, ctx);

    expect(result).toEqual({
      inviteLink: 'https://auth/reset?x=1',
      emailSent: true,
    });
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]?.message.to).toBe('neu@example.at');
    expect(fake.sent[0]?.message.text).toContain('https://auth/reset?x=1');
    expect(fake.sent[0]?.message.subject).toBe('Einladung zu Autohaus Muster');
  });

  it('still returns the link for copying when e-mail delivery is off', async () => {
    process.env.NOTIFICATION_EMAIL_MODE = 'off';

    const result = await service.deliver(auth, ctx);

    expect(result).toEqual({
      inviteLink: 'https://auth/reset?x=1',
      emailSent: false,
    });
    expect(fake.sent).toHaveLength(0);
  });

  it('reports emailSent false when the provider fails', async () => {
    fake.failNext(new EmailProviderError('permanent', 'BOOM', 'boom'));

    const result = await service.deliver(auth, ctx);

    expect(result.emailSent).toBe(false);
    expect(result.inviteLink).toBe('https://auth/reset?x=1');
  });

  it('tells an existing account about the access without a password link', async () => {
    expect(await service.notifyExistingAccount(ctx)).toBe(true);

    expect(auth.generatePasswordResetLink).not.toHaveBeenCalled();
    expect(fake.sent[0]?.message.subject).toBe('Zugang zu Autohaus Muster');
    expect(fake.sent[0]?.message.text).toContain('bestehenden Konto');
    expect(fake.sent[0]?.message.text).not.toContain('https://');
  });

  it('keeps the link out of the log when a provider error repeats it', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    fake.failNext(
      new EmailProviderError(
        'permanent',
        'BOOM',
        'rejected: https://auth/reset?x=1',
      ),
    );

    await service.deliver(auth, ctx);

    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).not.toContain('https://auth');
    warn.mockRestore();
  });

  it('returns no link and no e-mail when Firebase cannot create the link', async () => {
    auth.generatePasswordResetLink.mockRejectedValue(new Error('down'));

    const result = await service.deliver(auth, ctx);

    expect(result).toEqual({ inviteLink: null, emailSent: false });
    expect(fake.sent).toHaveLength(0);
  });
});

describe('buildInvitationMessage', () => {
  it('renders English copy for an English tenant', () => {
    const message = buildInvitationMessage(
      { ...ctx, roleLabel: 'Technician', language: 'en' },
      'https://link',
    );

    expect(message.subject).toBe('Invitation to Autohaus Muster');
    expect(message.text).toContain('set your password');
    expect(message.text).toContain('https://link');
  });

  it('labels roles per language', () => {
    expect(invitationRoleLabel('TECH', 'de')).toBe('Mechaniker');
    expect(invitationRoleLabel('TECH', 'en')).toBe('Technician');
  });
});

describe('resolveInvitationStatuses', () => {
  it('marks members without a first sign-in as INVITED', async () => {
    const auth = {
      getUsers: vi.fn().mockResolvedValue({
        users: [
          { uid: 'a', metadata: { lastSignInTime: null } },
          {
            uid: 'b',
            metadata: { lastSignInTime: 'Mon, 01 Dec 2026 10:00:00 GMT' },
          },
        ],
      }),
    } as unknown as Auth;

    const statuses = await resolveInvitationStatuses(auth, ['a', 'b', null]);

    expect(statuses.get('a')).toBe('INVITED');
    expect(statuses.get('b')).toBe('ACCEPTED');
  });

  it('returns an empty map when Firebase fails', async () => {
    const auth = {
      getUsers: vi.fn().mockRejectedValue(new Error('down')),
    } as unknown as Auth;

    expect((await resolveInvitationStatuses(auth, ['a'])).size).toBe(0);
  });
});
