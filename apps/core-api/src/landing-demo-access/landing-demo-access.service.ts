import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  type OnModuleInit,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  NotificationChannel,
  NotificationRecipientKind,
  TenantMemberRole,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { acquireTenantAuthorizationLock } from '../permissions/authorization-lock.js';
import { syncActivatedMemberShadow } from '../permissions/shadow-roles.js';
import type { ActionCodeSettings, UserRecord } from 'firebase-admin/auth';
import {
  getFirebaseAdminApp,
  getFirebaseAdminAuth,
} from '../auth/firebase-admin.js';
import {
  NotificationOutboxService,
  type NotificationOutboxTxClient,
} from '../notifications/notification-outbox.service.js';
import { NotificationCloudTasksService } from '../notifications/notification-cloud-tasks.service.js';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';
import { setActiveTenant } from '../common/services/user-active-tenant.js';
import { advanceScopeEpoch } from '../auth/scope-epoch.js';
import {
  readLandingDemoAccessConfig,
  type LandingDemoAccessConfig,
} from './landing-demo-access.config.js';
import type { LandingDemoAccessRequestDto } from './landing-demo-access.dto.js';
import {
  demoAccessExpiresAt,
  demoMagicLinkExpiresAt,
  hashClientIp,
  hashDemoEmail,
  isLandingDemoHoneypotTriggered,
  isLandingDemoSingleLineText,
  normalizeDemoEmail,
} from './demo-role-restrictions.js';
import {
  renderLandingDemoMagicLinkEmail,
  renderLandingDemoOperatorAlertEmail,
} from './landing-demo-access.email.js';
import { PublicRateLimitStore } from './public-rate-limit.store.js';
import { TurnstileVerifier } from './turnstile.verifier.js';
import { LandingDemoSignInGrantService } from './landing-demo-sign-in-grant.service.js';

export type LandingDemoSubmitMeta = {
  ip: string | null;
};

export const LANDING_DEMO_EMAIL_LINK_PROVIDER_DISABLED_CODE =
  'LANDING_DEMO_EMAIL_LINK_PROVIDER_DISABLED';
const LANDING_DEMO_EMAIL_LINK_PROVIDER_DISABLED_MESSAGE =
  'Der Demo-Zugang ist vorübergehend nicht verfügbar. Bitte versuchen Sie es später erneut.';

/**
 * Fixed response deadline (AUT-2740): every submit answers at this point in time, whichever path ran, so the
 * response time does not reveal whether an e-mail belongs to a protected account. Must stay above the
 * slowest expected provisioning run; an overrun is logged so the value can be raised.
 */
export const LANDING_DEMO_RESPONSE_DEADLINE_MS = 4000;
const RATE_LIMIT_SCOPE_IP = 'landing_demo_ip';
const RATE_LIMIT_SCOPE_EMAIL = 'landing_demo_email';

function isFirebaseEmailLinkProviderDisabledError(cause: unknown): boolean {
  if (!cause || typeof cause !== 'object') {
    return false;
  }
  const err = cause as { code?: unknown; errorInfo?: { code?: unknown } };
  const code =
    typeof err.code === 'string'
      ? err.code
      : typeof err.errorInfo?.code === 'string'
        ? err.errorInfo.code
        : undefined;
  return (
    code === 'auth/operation-not-allowed' || code === 'operation-not-allowed'
  );
}

type ProvisioningDecision = { skip: boolean; allowReenable: boolean };
const SKIP_PROVISIONING: ProvisioningDecision = {
  skip: true,
  allowReenable: false,
};

type FirebaseEmailSignInConfig = {
  enabled?: boolean;
  passwordRequired?: boolean;
};

async function fetchFirebaseEmailSignInConfig(): Promise<
  FirebaseEmailSignInConfig | undefined
> {
  const app = getFirebaseAdminApp();
  const projectId =
    app.options.projectId ??
    process.env.FIREBASE_PROJECT_ID ??
    process.env.GOOGLE_CLOUD_PROJECT;
  const credential = app.options.credential;
  if (!projectId || !credential?.getAccessToken) {
    return undefined;
  }

  const { access_token: accessToken } = await credential.getAccessToken();
  if (!accessToken) {
    return undefined;
  }

  const emulatorHost = process.env.FIREBASE_AUTH_EMULATOR_HOST?.trim();
  const baseUrl = emulatorHost
    ? `http://${emulatorHost}/identitytoolkit.googleapis.com`
    : 'https://identitytoolkit.googleapis.com';
  const response = await fetch(
    `${baseUrl}/admin/v2/projects/${encodeURIComponent(projectId)}/config`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  if (!response.ok) {
    return undefined;
  }

  const config = (await response.json()) as {
    signIn?: { email?: FirebaseEmailSignInConfig };
  };
  return config.signIn?.email ?? {};
}

@Injectable()
export class LandingDemoAccessService implements OnModuleInit {
  private readonly logger = new Logger(LandingDemoAccessService.name);
  private readonly config: LandingDemoAccessConfig;

  constructor(
    private readonly systemPrisma: SystemPrismaService,
    private readonly rateLimits: PublicRateLimitStore,
    private readonly turnstile: TurnstileVerifier,
    private readonly outbox: NotificationOutboxService,
    private readonly notificationWakeUps: NotificationCloudTasksService,
    private readonly demoGrants: LandingDemoSignInGrantService,
  ) {
    this.config = readLandingDemoAccessConfig();
  }

  getConfig(): LandingDemoAccessConfig {
    return this.config;
  }

  onModuleInit(): void {
    void this.warnIfEmailLinkProviderDisabled();
  }

  async warnIfEmailLinkProviderDisabled(): Promise<void> {
    if (!this.config.enabled) {
      return;
    }
    try {
      const emailSignIn = await fetchFirebaseEmailSignInConfig();
      if (
        emailSignIn &&
        (!emailSignIn.enabled || emailSignIn.passwordRequired === true)
      ) {
        this.logger.warn(
          `[${LANDING_DEMO_EMAIL_LINK_PROVIDER_DISABLED_CODE}] LANDING_DEMO_ACCESS_ENABLED=true, but Firebase Auth email-link sign-in (passwordless) is disabled for this project. Enable Email/Password -> Email link (passwordless sign-in) in Firebase Console -> Authentication -> Sign-in method.`,
        );
      }
    } catch {
      // Non-fatal startup probe; runtime request handling still classifies auth/operation-not-allowed.
    }
  }

  async submit(
    body: LandingDemoAccessRequestDto,
    meta: LandingDemoSubmitMeta,
  ): Promise<{ ok: true }> {
    if (isLandingDemoHoneypotTriggered(body.website)) {
      return { ok: true };
    }

    this.assertAvailable();

    const captchaOk = await this.turnstile.verify(this.config, {
      token: body.turnstileToken,
      remoteIp: meta.ip,
    });
    if (!captchaOk) {
      throw new UnprocessableEntityException({
        code: 'LANDING_DEMO_CAPTCHA_FAILED',
        message: 'Die Sicherheitsprüfung ist fehlgeschlagen.',
      });
    }

    await this.assertRateLimits(body.email, meta.ip);

    const demoTenant = await this.systemPrisma.tenant.findFirst({
      where: {
        slug: this.config.demoTenantSlug,
        is_landing_demo_tenant: true,
        is_active: true,
      },
      select: { id: true, name: true, default_locale: true },
    });

    if (!demoTenant) {
      throw new ServiceUnavailableException(
        'Demo tenant is not provisioned in this environment.',
      );
    }

    const now = new Date();
    const normalizedEmail = normalizeDemoEmail(body.email);
    const { name, betrieb } = this.requireContactNames(body);

    const startedAt = Date.now();
    try {
      return await this.runProvisioningWithUniformResult({
        body,
        meta,
        demoTenant,
        normalizedEmail,
        name,
        betrieb,
        now,
      });
    } finally {
      const remaining =
        LANDING_DEMO_RESPONSE_DEADLINE_MS - (Date.now() - startedAt);
      if (remaining > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, remaining));
      } else {
        this.logger.warn(
          `Landing demo response deadline of ${LANDING_DEMO_RESPONSE_DEADLINE_MS} ms exceeded; raise it to keep response times uniform.`,
        );
      }
    }
  }

  /** Fails closed: production needs a configured captcha. */
  private assertAvailable(): void {
    if (!this.config.enabled) {
      throw new ServiceUnavailableException(
        'Demo self-service is not enabled in this environment.',
      );
    }
    if (
      process.env.NODE_ENV === 'production' &&
      (!this.config.turnstileEnabled || !this.config.turnstileSecret?.trim())
    ) {
      throw new ServiceUnavailableException(
        'Demo self-service captcha is not configured in production.',
      );
    }
  }

  private requireContactNames(body: LandingDemoAccessRequestDto): {
    name: string;
    betrieb: string;
  } {
    const name = body.name.trim();
    const betrieb = body.betrieb.trim();
    if (!name || !betrieb) {
      throw new UnprocessableEntityException({
        code: 'LANDING_DEMO_INVALID_REQUEST',
        message: 'Name und Betrieb sind erforderlich.',
      });
    }
    if (
      !isLandingDemoSingleLineText(name) ||
      !isLandingDemoSingleLineText(betrieb)
    ) {
      throw new UnprocessableEntityException({
        code: 'LANDING_DEMO_INVALID_REQUEST',
        message: 'Name und Betrieb dürfen keine Zeilenumbrüche enthalten.',
      });
    }
    return { name, betrieb };
  }

  private async runProvisioningWithUniformResult(input: {
    body: LandingDemoAccessRequestDto;
    meta: LandingDemoSubmitMeta;
    demoTenant: {
      id: string;
      name: string;
      default_locale: 'de' | 'en';
    };
    normalizedEmail: string;
    name: string;
    betrieb: string;
    now: Date;
  }): Promise<{ ok: true }> {
    const { body, meta, demoTenant, normalizedEmail, name, betrieb, now } =
      input;
    const decision = await this.resolveProvisioningDecision(normalizedEmail);

    const accessRequest =
      await this.systemPrisma.landingDemoAccessRequest.create({
        data: {
          id: randomUUID(),
          email: normalizedEmail,
          name,
          betrieb,
          telefon: body.telefon?.trim() || null,
          nachricht: body.nachricht?.trim() || null,
          consent_recorded_at: now,
          client_ip_hash: hashClientIp(meta.ip),
        },
      });

    if (decision.skip) {
      await this.enqueueOperatorAlertOnly({
        demoTenantId: demoTenant.id,
        accessRequestId: accessRequest.id,
        name: accessRequest.name,
        betrieb: accessRequest.betrieb,
        email: accessRequest.email,
        telefon: accessRequest.telefon,
        nachricht: accessRequest.nachricht,
        existingAccountBlocked: true,
      });
      return { ok: true };
    }

    let provisioned: { userId: string; firebaseUid: string };
    try {
      provisioned = await this.provisionDemoUser({
        email: normalizedEmail,
        demoTenantId: demoTenant.id,
        now,
        allowReenable: decision.allowReenable,
      });
    } catch (cause) {
      this.logger.error(
        `Landing demo provisioning failed for ${normalizedEmail}: ${
          cause instanceof Error ? cause.message : String(cause)
        }`,
      );
      throw new ServiceUnavailableException(
        'Demo access could not be provisioned right now.',
      );
    }

    const { userId, firebaseUid } = provisioned;

    try {
      await this.systemPrisma.$transaction(async (tx) => {
        const outboxTx = tx as unknown as NotificationOutboxTxClient;

        await tx.landingDemoSignInGrant.updateMany({
          where: {
            user_id: userId,
            invalidated_at: null,
          },
          data: { invalidated_at: now },
        });

        const grantExpiresAt = demoMagicLinkExpiresAt(now);
        const grant = await tx.landingDemoSignInGrant.create({
          data: {
            id: randomUUID(),
            access_request_id: accessRequest.id,
            user_id: userId,
            expires_at: grantExpiresAt,
          },
        });

        const signInUrl = await this.buildMagicSignInUrl(
          normalizedEmail,
          this.config.signInContinueUrl,
        );

        const magicDraft = renderLandingDemoMagicLinkEmail({
          recipientEmail: normalizedEmail,
          signInUrl,
          validUntil: grantExpiresAt,
          betrieb: accessRequest.betrieb,
          documentLocale: demoTenant.default_locale,
        });
        const operatorDraft = this.renderOperatorDraft({
          name: accessRequest.name,
          betrieb: accessRequest.betrieb,
          email: accessRequest.email,
          telefon: accessRequest.telefon,
          nachricht: accessRequest.nachricht,
        });

        const magicEnqueue = await this.outbox.enqueueInTx(outboxTx, {
          tenantId: demoTenant.id,
          eventType: 'LANDING_DEMO_MAGIC_LINK',
          occurrenceId: grant.id,
          channel: NotificationChannel.EMAIL,
          recipientKind: NotificationRecipientKind.CUSTOMER,
          recipientKey: `landing-demo:${normalizedEmail}`,
          sourceEntityType: 'landing_demo_sign_in_grant',
          sourceEntityId: grant.id,
          email: magicDraft,
          payload: {
            consentTextVersion: this.config.consentTextVersion,
          },
        });

        const operatorEnqueue = operatorDraft
          ? await this.outbox.enqueueInTx(outboxTx, {
              tenantId: demoTenant.id,
              eventType: 'LANDING_DEMO_OPERATOR_ALERT',
              occurrenceId: accessRequest.id,
              channel: NotificationChannel.EMAIL,
              recipientKind: NotificationRecipientKind.INTERNAL_TEAM,
              recipientKey: 'landing-demo-operator',
              sourceEntityType: 'landing_demo_access_request',
              sourceEntityId: accessRequest.id,
              email: operatorDraft,
            })
          : null;

        if (!magicEnqueue.blocked && magicEnqueue.created) {
          await this.wakeUpOutboxRow(magicEnqueue.id, demoTenant.id);
        }
        if (
          operatorEnqueue &&
          !operatorEnqueue.blocked &&
          operatorEnqueue.created
        ) {
          await this.wakeUpOutboxRow(operatorEnqueue.id, demoTenant.id);
        }
      });
    } catch (cause) {
      await this.handleOutboxTransactionError({
        cause,
        userId,
        accessRequestId: accessRequest.id,
        normalizedEmail,
        now,
      });
    }

    await this.syncDemoClaims(firebaseUid, demoTenant.id);

    return { ok: true };
  }

  private async handleOutboxTransactionError(input: {
    cause: unknown;
    userId: string;
    accessRequestId: string;
    normalizedEmail: string;
    now: Date;
  }): Promise<never> {
    await this.systemPrisma.landingDemoSignInGrant.updateMany({
      where: {
        user_id: input.userId,
        access_request_id: input.accessRequestId,
        consumed_at: null,
      },
      data: { invalidated_at: input.now },
    });

    if (isFirebaseEmailLinkProviderDisabledError(input.cause)) {
      this.logger.error(
        `[${LANDING_DEMO_EMAIL_LINK_PROVIDER_DISABLED_CODE}] Firebase Auth email-link sign-in (passwordless) is disabled for this project (email=${input.normalizedEmail}). Enable Email/Password -> Email link (passwordless sign-in) in Firebase Console -> Authentication -> Sign-in method.`,
      );
      throw new ServiceUnavailableException({
        code: LANDING_DEMO_EMAIL_LINK_PROVIDER_DISABLED_CODE,
        message: LANDING_DEMO_EMAIL_LINK_PROVIDER_DISABLED_MESSAGE,
      });
    }

    this.logger.error(
      `Landing demo outbox transaction failed for ${input.normalizedEmail}: ${
        input.cause instanceof Error ? input.cause.message : String(input.cause)
      }`,
    );
    throw new ServiceUnavailableException(
      'Demo access could not be completed right now.',
    );
  }

  /** No operator address configured: no lead mail is built (no hard-coded fallback recipient). */
  private renderOperatorDraft(
    input: Omit<
      Parameters<typeof renderLandingDemoOperatorAlertEmail>[0],
      'operatorEmail'
    >,
  ): ReturnType<typeof renderLandingDemoOperatorAlertEmail> | null {
    const operatorEmail = this.config.operatorEmail;
    if (!operatorEmail) {
      this.logger.warn(
        'LANDING_DEMO_OPERATOR_EMAIL is not set; no operator alert mail is sent.',
      );
      return null;
    }
    return renderLandingDemoOperatorAlertEmail({ ...input, operatorEmail });
  }

  private async enqueueOperatorAlertOnly(input: {
    demoTenantId: string;
    accessRequestId: string;
    name: string;
    betrieb: string;
    email: string;
    telefon: string | null;
    nachricht: string | null;
    existingAccountBlocked: boolean;
  }): Promise<void> {
    const operatorDraft = this.renderOperatorDraft({
      name: input.name,
      betrieb: input.betrieb,
      email: input.email,
      telefon: input.telefon,
      nachricht: input.nachricht,
      existingAccountBlocked: input.existingAccountBlocked,
    });

    if (!operatorDraft) {
      return;
    }

    await this.systemPrisma.$transaction(async (tx) => {
      const outboxTx = tx as unknown as NotificationOutboxTxClient;
      const operatorEnqueue = await this.outbox.enqueueInTx(outboxTx, {
        tenantId: input.demoTenantId,
        eventType: 'LANDING_DEMO_OPERATOR_ALERT',
        occurrenceId: input.accessRequestId,
        channel: NotificationChannel.EMAIL,
        recipientKind: NotificationRecipientKind.INTERNAL_TEAM,
        recipientKey: 'landing-demo-operator',
        sourceEntityType: 'landing_demo_access_request',
        sourceEntityId: input.accessRequestId,
        email: operatorDraft,
      });
      if (!operatorEnqueue.blocked && operatorEnqueue.created) {
        await this.wakeUpOutboxRow(operatorEnqueue.id, input.demoTenantId);
      }
    });
  }

  private async resolveProvisioningDecision(
    normalizedEmail: string,
  ): Promise<ProvisioningDecision> {
    const firebaseUser = await getFirebaseAdminAuth()
      .getUserByEmail(normalizedEmail)
      .catch(() => null);

    if (
      firebaseUser?.email &&
      normalizeDemoEmail(firebaseUser.email) !== normalizedEmail
    ) {
      return SKIP_PROVISIONING;
    }

    const linkedByUid = await this.findUserLinkedToFirebaseUid(
      firebaseUser?.uid,
    );
    if (
      linkedByUid &&
      normalizeDemoEmail(linkedByUid.email) !== normalizedEmail
    ) {
      return SKIP_PROVISIONING;
    }

    const existingUser = await this.systemPrisma.user.findFirst({
      where: { email: normalizedEmail },
      select: { id: true },
    });
    const userIds = new Set(
      [linkedByUid?.id, existingUser?.id].filter(
        (id): id is string => id !== undefined,
      ),
    );

    if (await this.anyUserHasProtectedRows(userIds)) {
      return SKIP_PROVISIONING;
    }
    if (!firebaseUser?.disabled) {
      return { skip: false, allowReenable: false };
    }
    return (await this.isDisabledByDemoCleanup(userIds))
      ? { skip: false, allowReenable: true }
      : SKIP_PROVISIONING;
  }

  private async findUserLinkedToFirebaseUid(
    firebaseUid: string | undefined,
  ): Promise<{ id: string; email: string } | null> {
    if (!firebaseUid) {
      return null;
    }
    return this.systemPrisma.user.findFirst({
      where: { firebaseUid },
      select: { id: true, email: true },
    });
  }

  private async anyUserHasProtectedRows(
    userIds: ReadonlySet<string>,
  ): Promise<boolean> {
    for (const userId of userIds) {
      if (await this.demoGrants.userHasProtectedAccountRows(userId)) {
        return true;
      }
    }
    return false;
  }

  private async isDisabledByDemoCleanup(
    userIds: ReadonlySet<string>,
  ): Promise<boolean> {
    if (userIds.size === 0) {
      return false;
    }
    for (const userId of userIds) {
      if (!(await this.demoGrants.wasDisabledByDemoCleanup(userId))) {
        return false;
      }
    }
    return true;
  }

  private async assertRateLimits(
    email: string,
    ip: string | null,
  ): Promise<void> {
    const ipKey = hashClientIp(ip) ?? 'unknown';
    const emailKey = hashDemoEmail(email);

    const ipDecision = await this.rateLimits.consume(
      { scope: RATE_LIMIT_SCOPE_IP, key: ipKey },
      {
        max: this.config.rateLimitIp.max,
        ttlMs: this.config.rateLimitIp.ttlSeconds * 1000,
      },
    );
    if (!ipDecision.allowed) {
      throw new HttpException(
        {
          code: 'LANDING_DEMO_RATE_LIMITED',
          message: 'Zu viele Anfragen. Bitte versuchen Sie es später erneut.',
          retryAfterSeconds: ipDecision.retryAfterSeconds,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const emailDecision = await this.rateLimits.consume(
      { scope: RATE_LIMIT_SCOPE_EMAIL, key: emailKey },
      {
        max: this.config.rateLimitEmail.max,
        ttlMs: this.config.rateLimitEmail.ttlSeconds * 1000,
      },
    );
    if (!emailDecision.allowed) {
      throw new HttpException(
        {
          code: 'LANDING_DEMO_RATE_LIMITED',
          message: 'Zu viele Anfragen. Bitte versuchen Sie es später erneut.',
          retryAfterSeconds: emailDecision.retryAfterSeconds,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private async ensureFirebaseUser(input: {
    email: string;
    allowReenable: boolean;
  }): Promise<UserRecord> {
    const firebaseAuth = getFirebaseAdminAuth();
    const existing = await firebaseAuth
      .getUserByEmail(input.email)
      .catch(() => null);
    if (!existing) {
      return firebaseAuth.createUser({
        email: input.email,
        emailVerified: false,
      });
    }

    const linked = await this.findUserLinkedToFirebaseUid(existing.uid);
    const conflicting =
      (linked && normalizeDemoEmail(linked.email) !== input.email) ||
      (existing.disabled && !input.allowReenable);
    if (conflicting) {
      throw new UnprocessableEntityException({
        code: 'LANDING_DEMO_ACCOUNT_CONFLICT',
        message: 'Demo access cannot be provisioned for this email.',
      });
    }
    return existing.disabled
      ? firebaseAuth.updateUser(existing.uid, { disabled: false })
      : existing;
  }

  private async provisionDemoUser(input: {
    email: string;
    demoTenantId: string;
    now: Date;
    allowReenable: boolean;
  }): Promise<{ userId: string; firebaseUid: string }> {
    const firebaseUser = await this.ensureFirebaseUser(input);

    const expiresAt = demoAccessExpiresAt(input.now);

    let user = await this.systemPrisma.user.findFirst({
      where: {
        OR: [{ firebaseUid: firebaseUser.uid }, { email: input.email }],
      },
    });

    if (
      user &&
      normalizeDemoEmail(user.email) !== input.email &&
      (await this.demoGrants.userHasNonDemoActiveMembership(user.id))
    ) {
      throw new UnprocessableEntityException({
        code: 'LANDING_DEMO_ACCOUNT_CONFLICT',
        message: 'Demo access cannot be provisioned for this email.',
      });
    }

    const isNewUser = !user;
    if (!user) {
      user = await this.systemPrisma.user.create({
        data: {
          email: input.email,
          firebaseUid: firebaseUser.uid,
          active_tenant_id: input.demoTenantId,
        },
      });
    } else if (user.firebaseUid !== firebaseUser.uid) {
      user = await this.systemPrisma.user.update({
        where: { id: user.id },
        data: {
          email: input.email,
          firebaseUid: user.firebaseUid ?? firebaseUser.uid,
        },
      });
    }

    const shouldSetActiveTenant =
      isNewUser ||
      !(await this.demoGrants.userHasNonDemoActiveMembership(user.id));

    if (shouldSetActiveTenant) {
      await setActiveTenant(
        this.systemPrisma.user,
        user.id,
        input.demoTenantId,
      );
    }

    await this.systemPrisma.$transaction(async (tx) => {
      await acquireTenantAuthorizationLock(tx, input.demoTenantId);
      await tx.tenantMember.upsert({
        where: {
          tenant_id_user_id: {
            tenant_id: input.demoTenantId,
            user_id: user.id,
          },
        },
        update: {
          role: TenantMemberRole.DEMO,
          is_active: true,
          demo_access_expires_at: expiresAt,
          demo_cleanup_disabled_at: null,
        },
        create: {
          tenant_id: input.demoTenantId,
          user_id: user.id,
          role: TenantMemberRole.DEMO,
          is_active: true,
          demo_access_expires_at: expiresAt,
        },
      });
      await advanceScopeEpoch(tx, {
        kind: 'member',
        tenantId: input.demoTenantId,
        userId: user.id,
      });
      await syncActivatedMemberShadow(tx, input.demoTenantId, user.id);
    });

    const demoSite = await this.systemPrisma.site.findFirst({
      where: { tenant_id: input.demoTenantId, is_active: true },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });

    if (demoSite && shouldSetActiveTenant) {
      await this.systemPrisma.$transaction(async (tx) => {
        await tx.siteMembership.upsert({
          where: {
            tenant_id_user_id_site_id: {
              tenant_id: input.demoTenantId,
              user_id: user.id,
              site_id: demoSite.id,
            },
          },
          update: { is_active: true },
          create: {
            tenant_id: input.demoTenantId,
            user_id: user.id,
            site_id: demoSite.id,
            is_active: true,
          },
        });
        await advanceScopeEpoch(tx, {
          kind: 'member',
          tenantId: input.demoTenantId,
          userId: user.id,
        });
      });
      await this.systemPrisma.user.update({
        where: { id: user.id },
        data: { active_site_id: demoSite.id },
      });
    }

    return { userId: user.id, firebaseUid: firebaseUser.uid };
  }

  private async buildMagicSignInUrl(
    email: string,
    continueUrl: string | undefined,
  ): Promise<string> {
    if (!continueUrl) {
      throw new BadRequestException(
        'LANDING_DEMO_SIGN_IN_CONTINUE_URL is not configured.',
      );
    }

    const actionCodeSettings: ActionCodeSettings = {
      url: continueUrl,
      handleCodeInApp: true,
    };

    return getFirebaseAdminAuth().generateSignInWithEmailLink(
      email,
      actionCodeSettings,
    );
  }

  private async wakeUpOutboxRow(
    outboxId: string,
    tenantId: string,
  ): Promise<void> {
    await this.notificationWakeUps
      .enqueueWakeUp({ outboxId, tenantId })
      .catch((cause: unknown) =>
        this.logger.warn(
          `Could not schedule notification ${outboxId}: ${
            cause instanceof Error ? cause.name : 'unknown error'
          }`,
        ),
      );
  }

  private async syncDemoClaims(
    firebaseUid: string,
    demoTenantId: string,
  ): Promise<void> {
    const firebaseAuth = getFirebaseAdminAuth();
    const firebaseUser = await firebaseAuth.getUser(firebaseUid);
    const nextClaims = {
      ...(firebaseUser.customClaims ?? {}),
      tenantId: demoTenantId,
      role: TenantMemberRole.DEMO,
    };
    delete (nextClaims as Record<string, unknown>).platformRole;
    await firebaseAuth.setCustomUserClaims(firebaseUid, nextClaims);
  }
}
