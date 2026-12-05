import { Injectable } from '@nestjs/common';
import {
  DEFAULT_DISPLAY_LANGUAGE,
  type DisplayLanguage,
} from '../../../common/i18n/display-language.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { ScannerPrincipal } from '../scanner-principal.js';

/** Language of `DisplayMessage`: the linked user's locale, else the tenant default (ADR-0044 section 1). */
@Injectable()
export class ScannerLocaleService {
  constructor(private readonly prisma: PrismaService) {}

  async resolve(
    principal: ScannerPrincipal,
    scannerUserId: string | undefined,
  ): Promise<DisplayLanguage> {
    if (scannerUserId) {
      const link = await this.prisma.scannerUserLink.findFirst({
        where: {
          integration_id: principal.integrationId,
          scanner_user_id: scannerUserId,
          is_active: true,
        },
        select: { user: { select: { locale: true } } },
      });
      if (link?.user.locale) {
        return link.user.locale;
      }
    }
    const tenant = await this.prisma.tenant.findFirst({
      where: { id: principal.tenantId },
      select: { default_locale: true },
    });
    return tenant?.default_locale ?? DEFAULT_DISPLAY_LANGUAGE;
  }
}
