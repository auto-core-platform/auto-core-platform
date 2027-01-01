import {
  ForbiddenException,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
  Inject,
} from '@nestjs/common';
import { PlatformAdminRole, TenantMemberRole } from '@prisma/client';
import type { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { DASHBOARD_REALTIME_SERVICE_TOKEN } from '../dashboard-realtime/dashboard-realtime.tokens.js';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';
import { setActiveTenant } from '../common/services/user-active-tenant.js';
import { restoreActiveSiteForTenant } from '../site/site-restore.js';
import { getFirebaseAdminAuth } from './firebase-admin.js';
import { LandingDemoSignInGrantService } from '../landing-demo-access/landing-demo-sign-in-grant.service.js';
import type {
  AuthenticatedUser,
  PlatformAuthenticatedUser,
  TenantAuthenticatedUser,
} from './types/authenticated-user.js';
import { DisplayLanguage } from '@prisma/client';
import {
  DEFAULT_DISPLAY_LANGUAGE,
  DEFAULT_FORMAT_LOCALE,
} from '../common/i18n/display-language.js';
import { resolveUserLanguage } from '../common/i18n/locale-resolution.js';
import { isMembershipCurrentlyValid } from './membership-validity.js';
import {
  MEMBER_ROLE_SELECT,
  primaryRoleOf,
  type MemberRoleState,
} from '../permissions/member-roles.js';
import {
  resolveCountryPack,
  type CountryIso,
  type CountryCapabilities,
} from '../common/country-pack/country-pack.registry.js';

type AuthSessionClaims = {
  sub: string;
  email: string;
  emailVerified?: boolean;
  auth_time?: number;
};

type UserAccessMembership = MemberRoleState & {
  tenant_id: string;
  is_active: boolean;
  demo_access_expires_at: Date | null;
  tenant: {
    id: string;
    name: string;
    slug: string;
    is_active: boolean;
    default_locale: DisplayLanguage;
    format_locale: string;
  };
};

type UserAccessRecord = {
  id: string;
  firebaseUid: string;
  email: string;
  locale: DisplayLanguage | null;
  active_tenant_id: string | null;
  active_site_id: string | null;
  platformAdmin: {
    is_active: boolean;
    role: PlatformAdminRole;
  } | null;
  memberships: UserAccessMembership[];
};

export type AuthSessionTenant = {
  id: string;
  name: string;
  slug: string;
};

export type ResolveTenantUserOptions = {
  /** Writes: do not fall back to another membership when the chosen active tenant is unusable (AUT-3220). */
  pinActiveTenant?: boolean;
};

export type AuthSessionMembership = {
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  role: TenantMemberRole | null;
  isActive: boolean;
};

export type AuthSession = {
  userId: string;
  email: string;
  activeTenant: AuthSessionTenant;
  /** Null for a member without any role. */
  activeRole: TenantMemberRole | null;
  activeSiteId: string | null;
  memberships: AuthSessionMembership[];
  platformRole?: PlatformAdminRole;
  locale: DisplayLanguage | null;
  effectiveLocale: DisplayLanguage;
  defaultLocale: DisplayLanguage;
  formatLocale: string;
  effectiveCapabilities: CountryCapabilities | null;
  /** AUT-4404: country of the active site's company; new customers start with it. */
  companyCountryIso?: CountryIso | null;
  bankReconciliationEnabled: boolean;
  dunningEnabled: boolean;
  tyreQrScanEnabled: boolean;
  tyrePrepareListEnabled: boolean;
  tyreStorageReceiptEnabled: boolean;
  customFieldsEnabled: boolean;
  onlineBookingEnabled: boolean;
  publicApiWriteEnabled: boolean;
  /** AUT-4530: platform flag of the counter collective invoice. */
  counterCollectiveBillingEnabled: boolean;
};

const USER_ACCESS_SELECT = {
  id: true,
  firebaseUid: true,
  email: true,
  locale: true,
  active_tenant_id: true,
  active_site_id: true,
  platformAdmin: {
    select: {
      is_active: true,
      role: true,
    },
  },
  memberships: {
    where: {
      is_active: true,
      tenant: {
        is_active: true,
      },
    },
    orderBy: [{ createdAt: 'asc' as const }],
    select: {
      tenant_id: true,
      ...MEMBER_ROLE_SELECT,
      is_active: true,
      demo_access_expires_at: true,
      tenant: {
        select: {
          id: true,
          name: true,
          slug: true,
          is_active: true,
          default_locale: true,
          format_locale: true,
        },
      },
    },
  },
};

/** Finance modules a tenant switched on; off without a settings row. */
function financeModuleFlags(
  settings: {
    bank_reconciliation_enabled?: boolean;
    dunning_enabled?: boolean;
  } | null,
) {
  return {
    bankReconciliationEnabled: settings?.bank_reconciliation_enabled ?? false,
    dunningEnabled: settings?.dunning_enabled ?? false,
  };
}

/** The session fields that follow from the country of the active site's company. */
function companyFields(country: CountryIso | undefined) {
  return {
    effectiveCapabilities: country
      ? resolveCountryPack(country).capabilities
      : null,
    companyCountryIso: country ?? null,
  };
}

@Injectable()
export class AuthSessionService {
  private readonly logger = new Logger(AuthSessionService.name);

  constructor(
    private readonly systemPrisma: SystemPrismaService,
    private readonly landingDemoGrants: LandingDemoSignInGrantService,
    @Optional()
    @Inject(DASHBOARD_REALTIME_SERVICE_TOKEN)
    private readonly dashboardRealtime?: DashboardRealtimeService,
  ) {}

  async resolveTenantUser(
    claims: AuthSessionClaims,
    options: ResolveTenantUserOptions = {},
  ): Promise<TenantAuthenticatedUser | null> {
    const resolvedSession = await this.resolveSessionForClaims(claims, options);

    if (!resolvedSession) {
      return null;
    }

    const { session, user } = resolvedSession;
    const nextUser: TenantAuthenticatedUser = {
      userId: session.userId,
      email: session.email,
      tenantId: session.activeTenant.id,
      // A member without any role reaches only own-session and context routes.
      role: session.activeRole ?? '',
      activeSiteId: user.active_site_id,
    };

    if (session.platformRole) {
      nextUser.platformRole = session.platformRole;
    }
    if (claims.auth_time !== undefined) {
      nextUser.authTimeSeconds = claims.auth_time;
    }

    return nextUser;
  }

  async resolvePlatformAdmin(
    claims: AuthSessionClaims,
  ): Promise<PlatformAuthenticatedUser | null> {
    const user = await this.findUserAccessRecordByIdentity(claims);

    if (!user?.platformAdmin?.is_active) {
      return null;
    }

    return {
      userId: user.firebaseUid,
      email: user.email,
      platformRole: user.platformAdmin.role,
    };
  }

  async getSessionForAuthenticatedUser(
    user: AuthenticatedUser,
  ): Promise<AuthSession> {
    const session = await this.getSessionForClaims({
      sub: user.userId,
      email: user.email,
      emailVerified: true,
    });

    if (!session) {
      throw await this.noTenantSessionError({
        sub: user.userId,
        email: user.email,
        emailVerified: true,
      });
    }

    return session;
  }

  /**
   * AUT-1505: a user whose active memberships all belong to deactivated tenants gets the
   * dedicated TENANT_INACTIVE code instead of the generic "no membership" 401, so the web
   * app can explain the lock instead of looping back to the login form.
   */
  async noTenantSessionError(
    claims: AuthSessionClaims,
  ): Promise<UnauthorizedException> {
    const inactiveMembership = await this.systemPrisma.tenantMember.findFirst({
      where: {
        is_active: true,
        user: { firebaseUid: claims.sub },
        tenant: { is_active: false },
      },
      select: { tenant_id: true },
    });
    if (inactiveMembership) {
      return new UnauthorizedException({
        statusCode: 401,
        code: 'TENANT_INACTIVE',
        message: 'The tenant of this account is deactivated.',
      });
    }
    return new UnauthorizedException(
      'No tenant membership found for authenticated user.',
    );
  }

  async getSessionForClaims(
    claims: AuthSessionClaims,
  ): Promise<AuthSession | null> {
    const resolvedSession = await this.resolveSessionForClaims(claims);
    if (!resolvedSession) {
      return null;
    }
    return this.withEffectiveCapabilities(
      resolvedSession.session,
      resolvedSession.user.id,
    );
  }

  private async withEffectiveCapabilities(
    session: AuthSession,
    userId: string,
  ): Promise<AuthSession> {
    const tenantId = session.activeTenant.id;
    const [membership, financeSettings, tenantFlags] = await Promise.all([
      session.activeSiteId
        ? this.systemPrisma.siteMembership.findFirst({
            where: {
              tenant_id: tenantId,
              user_id: userId,
              site_id: session.activeSiteId,
              is_active: true,
              tenantMember: { tenant_id: tenantId, is_active: true },
              site: {
                tenant_id: tenantId,
                id: session.activeSiteId,
                is_active: true,
                legal_entity: { tenant_id: tenantId, is_active: true },
              },
            },
            select: {
              site: {
                select: { legal_entity: { select: { country_iso: true } } },
              },
            },
          })
        : Promise.resolve(null),
      this.systemPrisma.financeSettings.findFirst({
        where: { tenant_id: tenantId },
        select: { bank_reconciliation_enabled: true, dunning_enabled: true },
      }),
      this.systemPrisma.tenant?.findFirst?.({
        where: { id: tenantId },
        select: {
          custom_fields_enabled: true,
          online_booking_enabled: true,
          public_api_write_enabled: true,
          counter_collective_billing_enabled: true,
          tyreStorageSettings: {
            select: {
              tyre_qr_scan_enabled: true,
              tyre_prepare_list_enabled: true,
              tyre_storage_receipt_enabled: true,
            },
          },
        },
      }) ?? Promise.resolve(null),
    ]);
    return {
      ...session,
      ...companyFields(membership?.site.legal_entity.country_iso),
      ...financeModuleFlags(financeSettings),
      customFieldsEnabled: tenantFlags?.custom_fields_enabled ?? false,
      onlineBookingEnabled: tenantFlags?.online_booking_enabled ?? false,
      tyreQrScanEnabled:
        tenantFlags?.tyreStorageSettings?.tyre_qr_scan_enabled ?? false,
      tyrePrepareListEnabled:
        tenantFlags?.tyreStorageSettings?.tyre_prepare_list_enabled ?? false,
      tyreStorageReceiptEnabled:
        tenantFlags?.tyreStorageSettings?.tyre_storage_receipt_enabled ?? false,
      publicApiWriteEnabled: tenantFlags?.public_api_write_enabled ?? false,
      counterCollectiveBillingEnabled:
        tenantFlags?.counter_collective_billing_enabled ?? false,
    };
  }

  private async resolveSessionForClaims(
    claims: AuthSessionClaims,
    options: ResolveTenantUserOptions = {},
  ): Promise<{ session: AuthSession; user: UserAccessRecord } | null> {
    const user = await this.findUserAccessRecordByIdentity(claims);

    if (!user) {
      return null;
    }

    user.memberships = user.memberships.filter((membership) =>
      isMembershipCurrentlyValid(membership),
    );

    const activeMembership = await this.ensureActiveMembership(user, options);

    if (!activeMembership) {
      return null;
    }

    if (activeMembership.is_demo) {
      await this.landingDemoGrants.assertDemoSignInGrantForSession(user.id);
    }

    return {
      session: this.buildSession(user, activeMembership),
      user,
    };
  }

  async switchTenant(
    user: AuthenticatedUser,
    tenantId: string,
  ): Promise<AuthSession> {
    const userRecord = await this.findUserAccessRecordByIdentity({
      sub: user.userId,
      email: user.email,
      emailVerified: true,
    });

    if (!userRecord) {
      throw new UnauthorizedException(
        'No tenant membership found for authenticated user.',
      );
    }

    const validMemberships = userRecord.memberships.filter((membership) =>
      isMembershipCurrentlyValid(membership),
    );

    const requestedMembership = validMemberships.find(
      (membership) => membership.tenant_id === tenantId,
    );

    if (!requestedMembership) {
      throw new ForbiddenException('You do not have access to that tenant.');
    }

    if (
      !requestedMembership.is_active ||
      !requestedMembership.tenant.is_active
    ) {
      throw new ForbiddenException('Requested tenant is inactive.');
    }

    const demoOnlyUser = validMemberships.every(
      (membership) => membership.is_demo,
    );
    if (demoOnlyUser && !requestedMembership.is_demo) {
      throw new ForbiddenException(
        'Demo accounts may only access the demo tenant.',
      );
    }

    // Claims first: a failed IdP sync must leave no DB state or realtime event behind.
    // Authorization reads tenant and role from Postgres, so claims are not authoritative.
    try {
      await this.syncUserClaimsFromRecord(userRecord, requestedMembership);
    } catch (error) {
      this.logger.error(
        'Firebase claims sync failed during switchTenant.',
        error instanceof Error ? error.stack : String(error),
      );
      throw new ServiceUnavailableException(
        'Identity provider is unavailable.',
      );
    }

    if (userRecord.active_tenant_id !== requestedMembership.tenant_id) {
      // auth:claims_updated is emitted below.
      await this.changeActiveTenant(userRecord, requestedMembership.tenant_id);
    }

    this.dashboardRealtime?.emitClaimsUpdated(
      userRecord.firebaseUid,
      requestedMembership.tenant_id,
    );

    return this.withEffectiveCapabilities(
      this.buildSession(userRecord, requestedMembership),
      userRecord.id,
    );
  }

  private async findUserAccessRecordByIdentity(
    claims: AuthSessionClaims,
  ): Promise<UserAccessRecord | null> {
    const byUid = await this.systemPrisma.user.findFirst({
      where: { firebaseUid: claims.sub },
      select: USER_ACCESS_SELECT,
    });

    if (byUid) {
      if (!byUid.firebaseUid) {
        return null;
      }
      return byUid as UserAccessRecord;
    }

    // Email fallback only for verified emails, and only to *link* an
    // un-bound row; never match a row already bound to a different uid.
    if (!claims.emailVerified) {
      return null;
    }

    const byEmail = await this.systemPrisma.user.findFirst({
      where: {
        email: claims.email,
        firebaseUid: null,
      },
      select: USER_ACCESS_SELECT,
    });

    if (!byEmail) {
      return null;
    }

    await this.systemPrisma.user.update({
      where: { id: byEmail.id },
      data: { firebaseUid: claims.sub },
    });

    return {
      ...byEmail,
      firebaseUid: claims.sub,
    };
  }

  private async ensureActiveMembership(
    user: UserAccessRecord,
    options: ResolveTenantUserOptions,
  ): Promise<UserAccessMembership | null> {
    const current = user.memberships.find(
      (membership) => membership.tenant_id === user.active_tenant_id,
    );
    // AUT-3220: a write never moves the user to another tenant on its own. Once a tenant is chosen
    // and it is no longer usable (locked, membership ended), the write fails instead of landing elsewhere.
    if (
      !current &&
      options.pinActiveTenant &&
      user.active_tenant_id !== null &&
      user.active_tenant_id !== undefined
    ) {
      return null;
    }
    const activeMembership = current ?? user.memberships[0] ?? null;

    if (!activeMembership) {
      return null;
    }

    if ((user.active_tenant_id ?? null) !== activeMembership.tenant_id) {
      await this.changeActiveTenant(user, activeMembership.tenant_id);
    }

    return activeMembership;
  }

  /**
   * Ruling 11: the shared helper atomically nulls active_site_id so the composite FK
   * (active_tenant_id, active_site_id) is never violated. AUT-979: then the last or only
   * activatable site of the new tenant becomes active, if there is one.
   */
  private async changeActiveTenant(
    user: UserAccessRecord,
    tenantId: string,
  ): Promise<void> {
    await setActiveTenant(this.systemPrisma.user, user.id, tenantId);
    const siteId = await restoreActiveSiteForTenant(
      this.systemPrisma,
      user.id,
      tenantId,
    );
    user.active_tenant_id = tenantId;
    user.active_site_id = siteId;
    // Ruling 9/11: every socket for this user leaves the previous tenant's site room.
    this.dashboardRealtime?.emitSiteContextUpdated(
      user.firebaseUid,
      siteId,
      tenantId,
      { tenantSwitched: true },
    );
  }

  private buildSession(
    user: UserAccessRecord,
    activeMembership: UserAccessMembership,
  ): AuthSession {
    const defaultLocale =
      activeMembership.tenant.default_locale ?? DEFAULT_DISPLAY_LANGUAGE;
    const formatLocale =
      activeMembership.tenant.format_locale ?? DEFAULT_FORMAT_LOCALE;
    const session: AuthSession = {
      userId: user.firebaseUid,
      email: user.email,
      activeTenant: {
        id: activeMembership.tenant.id,
        name: activeMembership.tenant.name,
        slug: activeMembership.tenant.slug,
      },
      activeRole: primaryRoleOf(activeMembership),
      activeSiteId: user.active_site_id,
      memberships: user.memberships.map((membership) => ({
        tenantId: membership.tenant_id,
        tenantName: membership.tenant.name,
        tenantSlug: membership.tenant.slug,
        role: primaryRoleOf(membership),
        isActive: membership.is_active,
      })),
      locale: user.locale,
      defaultLocale,
      formatLocale,
      effectiveCapabilities: null,
      bankReconciliationEnabled: false,
      dunningEnabled: false,
      tyreQrScanEnabled: false,
      tyrePrepareListEnabled: false,
      tyreStorageReceiptEnabled: false,
      customFieldsEnabled: false,
      onlineBookingEnabled: false,
      publicApiWriteEnabled: false,
      counterCollectiveBillingEnabled: false,
      effectiveLocale: resolveUserLanguage(user.locale, defaultLocale),
    };

    if (user.platformAdmin?.is_active) {
      session.platformRole = user.platformAdmin.role;
    }

    return session;
  }

  private async syncUserClaimsFromRecord(
    user: UserAccessRecord,
    activeMembership: UserAccessMembership,
  ): Promise<void> {
    const firebaseAuth = getFirebaseAdminAuth();
    const firebaseUser = await firebaseAuth.getUser(user.firebaseUid);
    const nextClaims = {
      ...(firebaseUser.customClaims ?? {}),
    } as Record<string, unknown>;

    delete nextClaims.tenantId;
    delete nextClaims.role;
    delete nextClaims.platformRole;

    nextClaims.tenantId = activeMembership.tenant_id;
    const role = primaryRoleOf(activeMembership);
    if (role) {
      nextClaims.role = role;
    }

    if (user.platformAdmin?.is_active) {
      nextClaims.platformRole = user.platformAdmin.role;
    }

    await firebaseAuth.setCustomUserClaims(user.firebaseUid, nextClaims);
  }
}
