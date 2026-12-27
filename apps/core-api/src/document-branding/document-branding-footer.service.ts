import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { DocumentBrandProfile } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { assertPdfRenderableText } from '../pdf-typst/typst-snapshot.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertTenantAdmin } from '../site/site.authorization.js';
import { DocumentBrandingProfileStore } from './document-branding-profile-store.service.js';
import { assertUpdated } from './document-branding-profile.rules.js';
import {
  FOOTER_SELLER_SELECT,
  formerSellerValues,
  replaceFormerSellerValues,
  type SellerHistory,
} from './footer-text.js';
import { validateDocumentBrandTheme } from './theme-v1.js';

/** The update log is read newest first; older renames than this are no longer on a footer. */
const CHANGE_LOG_LIMIT = 200;

type FooterDb = Pick<Prisma.TransactionClient, 'legalEntity' | 'auditLog'>;

/**
 * Finds letterhead footers that still print seller values the legal entity has
 * replaced, and swaps them for today's values.
 */
@Injectable()
export class DocumentBrandingFooterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly profiles: DocumentBrandingProfileStore,
  ) {}

  async status(legalEntityId: string) {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const history = await this.loadFormerValues(
      this.prisma,
      tenantId,
      legalEntityId,
    );
    const profile = await this.prisma.documentBrandProfile.findFirst({
      where: { tenant_id: tenantId, legal_entity_id: legalEntityId },
      select: { active_theme: true, draft_theme: true },
    });
    return {
      outdated: [profile?.active_theme, profile?.draft_theme].some(
        (theme) => rewrittenTheme(theme, history) !== null,
      ),
    };
  }

  /** Only the footer text changes, so other unconfirmed draft edits stay unpublished. */
  async replaceFormerValues(legalEntityId: string) {
    return this.profiles.withLockedProfile(
      legalEntityId,
      async (tx, profile, tenantId) => {
        const history = await this.loadFormerValues(
          tx,
          tenantId,
          legalEntityId,
        );
        const data = footerUpdate(profile, history);
        if (data) {
          const result = await tx.documentBrandProfile.updateMany({
            where: {
              id: profile.id,
              tenant_id: tenantId,
              legal_entity_id: legalEntityId,
              revision: profile.revision,
            },
            data,
          });
          assertUpdated(result.count);
        }
        return this.profiles.readResponse(tx, tenantId, legalEntityId);
      },
    );
  }

  private async loadFormerValues(
    db: FooterDb,
    tenantId: string,
    legalEntityId: string,
  ) {
    const entity = await db.legalEntity.findFirst({
      where: { id: legalEntityId, tenant_id: tenantId },
      select: FOOTER_SELLER_SELECT,
    });
    if (!entity) throw new NotFoundException('Legal entity not found');
    const changes = await db.auditLog.findMany({
      where: {
        tenant_id: tenantId,
        entity_type: 'LegalEntity',
        entity_id: legalEntityId,
        action: 'UPDATE',
      },
      orderBy: { occurred_at: 'desc' },
      take: CHANGE_LOG_LIMIT,
      select: { before: true },
    });
    return formerSellerValues(
      entity,
      changes.map((change) => change.before),
    );
  }
}

/** The theme with its footer brought up to date, or `null` when it holds no former value. */
function rewrittenTheme(stored: unknown, history: SellerHistory) {
  if (!stored) return null;
  const theme = validateDocumentBrandTheme(stored);
  const footerText = replaceFormerSellerValues(theme.footerText, history);
  return footerText === theme.footerText ? null : { ...theme, footerText };
}

function footerUpdate(profile: DocumentBrandProfile, history: SellerHistory) {
  const active = rewrittenTheme(profile.active_theme, history);
  const draft = rewrittenTheme(profile.draft_theme, history);
  if (!active && !draft) return null;
  const revision = profile.revision + 1;
  return {
    revision,
    ...(active
      ? { active_revision: revision, active_theme: printable(active) }
      : {}),
    ...(draft ? { draft_theme: printable(draft) } : {}),
  };
}

function printable(theme: ReturnType<typeof validateDocumentBrandTheme>) {
  const validated = validateDocumentBrandTheme(theme);
  assertPdfRenderableText([validated.footerText]);
  return validated as Prisma.InputJsonValue;
}
