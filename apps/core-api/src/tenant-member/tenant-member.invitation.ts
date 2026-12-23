import { Injectable, Logger } from '@nestjs/common';
import type { Auth } from 'firebase-admin/auth';
import type { DisplayLanguage } from '../common/i18n/display-language.js';
import { SideEffectGuard } from '../dry-run/side-effect-guard.js';
import { EmailProviderResolver } from '../notifications/email/email-provider.resolver.js';
import { decideEmailDelivery } from '../notifications/notification-decision.js';
import { readNotificationDeliveryConfig } from '../notifications/notification-delivery.config.js';

const ROLE_LABELS: Record<DisplayLanguage, Record<string, string>> = {
  de: {
    OWNER: 'Inhaber',
    ADMIN: 'Administrator',
    TECH: 'Mechaniker',
    SALES: 'Verkauf',
    ACCOUNTING: 'Buchhaltung',
  },
  en: {
    OWNER: 'Owner',
    ADMIN: 'Administrator',
    TECH: 'Technician',
    SALES: 'Sales',
    ACCOUNTING: 'Accounting',
  },
};

export function invitationRoleLabel(
  role: string,
  language: DisplayLanguage,
): string {
  return ROLE_LABELS[language][role] ?? role;
}

export interface InvitationContext {
  email: string;
  tenantName: string;
  inviterLabel: string;
  roleLabel: string;
  language: DisplayLanguage;
  /** Unique per send (a resend is a new message); lets a provider dedupe a retried HTTP call of that send. */
  idempotencyKey: string;
}

export interface InvitationDelivery {
  /** Password-set link; null when Firebase could not produce one. */
  inviteLink: string | null;
  /** True only when a provider accepted the message. */
  emailSent: boolean;
}

export interface InvitationMessage {
  subject: string;
  text: string;
}

/** For a person who already signs in: no password link, only where they now have access (AUT-3223). */
export function buildExistingAccountMessage(
  ctx: Pick<
    InvitationContext,
    'tenantName' | 'inviterLabel' | 'roleLabel' | 'language'
  >,
): InvitationMessage {
  if (ctx.language === 'en') {
    return {
      subject: `Access to ${ctx.tenantName}`,
      text: [
        'Hello,',
        '',
        `${ctx.inviterLabel} has added you to ${ctx.tenantName} as ${ctx.roleLabel}.`,
        'Sign in with your existing account.',
      ].join('\n'),
    };
  }
  return {
    subject: `Zugang zu ${ctx.tenantName}`,
    text: [
      'Guten Tag,',
      '',
      `${ctx.inviterLabel} hat Sie zu ${ctx.tenantName} hinzugefügt (Rolle: ${ctx.roleLabel}).`,
      'Melden Sie sich mit Ihrem bestehenden Konto an.',
    ].join('\n'),
  };
}

export function buildInvitationMessage(
  ctx: Pick<
    InvitationContext,
    'tenantName' | 'inviterLabel' | 'roleLabel' | 'language'
  >,
  link: string,
): InvitationMessage {
  if (ctx.language === 'en') {
    return {
      subject: `Invitation to ${ctx.tenantName}`,
      text: [
        'Hello,',
        '',
        `${ctx.inviterLabel} has invited you to ${ctx.tenantName} as ${ctx.roleLabel}.`,
        'Use this link to set your password and sign in:',
        link,
        '',
        'If you did not expect this invitation, you can ignore this email.',
      ].join('\n'),
    };
  }
  return {
    subject: `Einladung zu ${ctx.tenantName}`,
    text: [
      'Guten Tag,',
      '',
      `${ctx.inviterLabel} hat Sie zu ${ctx.tenantName} eingeladen (Rolle: ${ctx.roleLabel}).`,
      'Über diesen Link legen Sie Ihr Passwort fest und melden sich an:',
      link,
      '',
      'Wenn Sie diese Einladung nicht erwartet haben, können Sie diese E-Mail ignorieren.',
    ].join('\n'),
  };
}

/**
 * Sends the invitation e-mail with a "set password" link (AUT-1646). Delivery follows the same
 * mode/allowlist gate as the notification outbox. It never throws: the membership already exists, and
 * the admin can copy the link or resend.
 */
@Injectable()
export class TenantInvitationService {
  private readonly logger = new Logger(TenantInvitationService.name);

  constructor(private readonly providers: EmailProviderResolver) {}

  async deliver(
    firebaseAuth: Auth,
    ctx: InvitationContext,
  ): Promise<InvitationDelivery> {
    let inviteLink: string;
    try {
      inviteLink = await firebaseAuth.generatePasswordResetLink(ctx.email);
    } catch (error) {
      this.logger.warn(`Invite link generation failed: ${String(error)}`);
      return { inviteLink: null, emailSent: false };
    }

    const emailSent = await this.sendEmail(
      ctx,
      buildInvitationMessage(ctx, inviteLink),
      inviteLink,
    );
    return { inviteLink, emailSent };
  }

  /** True only when a provider accepted the message. */
  notifyExistingAccount(ctx: InvitationContext): Promise<boolean> {
    return this.sendEmail(ctx, buildExistingAccountMessage(ctx));
  }

  /** `secret` is the password-set link: it must never reach the logs, not even inside a provider error. */
  private async sendEmail(
    ctx: InvitationContext,
    message: InvitationMessage,
    secret?: string,
  ): Promise<boolean> {
    try {
      SideEffectGuard.assertAllowed('EMAIL');
      const config = readNotificationDeliveryConfig();
      const decision = decideEmailDelivery({
        mode: config.mode,
        liveProvider: config.liveProvider,
        allowlist: config.allowlist,
        recipientEmail: ctx.email,
      });
      if (decision.action === 'suppress' || !config.fromAddress) {
        return false;
      }
      await this.providers.resolve(decision.provider).send(
        {
          to: ctx.email,
          from: { email: config.fromAddress, name: ctx.tenantName },
          replyTo: null,
          subject: message.subject,
          text: message.text,
          tags: ['tenant-invitation'],
        },
        { idempotencyKey: ctx.idempotencyKey },
      );
      return true;
    } catch (error) {
      const reason = secret
        ? String(error).replaceAll(secret, '[link]')
        : String(error);
      this.logger.warn(`Invitation e-mail not sent: ${reason}`);
      return false;
    }
  }
}
