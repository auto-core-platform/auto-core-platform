import { randomUUID } from 'node:crypto';
import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { FiscalProviderAccount } from '@prisma/client';
import {
  decryptSecretEnvelope,
  encryptSecretEnvelope,
  resolveSecretKek,
  secretEnvelopeContext,
} from '../../common/crypto/secret-envelope.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SETTLEMENT_ERROR_CODES } from '../../settlement/settlement.constants.js';
import {
  AUSTRIAN_SETUP_ERROR_CODES,
  refusedStep,
  toSetupHttpError,
} from './austrian-setup.errors.js';
import {
  AUSTRIAN_SETUP_PROVIDER,
  type AtAccountCredentials,
  type AtSellerIdentity,
  type AustrianSetupProvider,
  type FinanzOnlineUser,
} from './austrian-setup.types.js';

const ENVELOPE_PREFIX = 'fiscal-provider-account';

export type VerifiedAccount = {
  account: FiscalProviderAccount;
  credentials: AtAccountCredentials;
};

function requireKek(): Buffer {
  const kek = resolveSecretKek();
  if (!kek) {
    throw new ServiceUnavailableException({
      code: SETTLEMENT_ERROR_CODES.ACP_RKSV_UNAVAILABLE,
      message: 'Provider keys cannot be stored in this environment.',
    });
  }
  return kek;
}

/** The provider organization of a legal entity: its API key and its one signature unit. */
@Injectable()
export class FiscalProviderAccountService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(AUSTRIAN_SETUP_PROVIDER)
    private readonly provider: AustrianSetupProvider,
  ) {}

  find(tenantId: string, legalEntityId: string) {
    return this.prisma.fiscalProviderAccount.findFirst({
      where: { tenant_id: tenantId, legal_entity_id: legalEntityId },
    });
  }

  /** Sends the register user to the provider. It is never stored or logged. */
  async verifyFinanzOnline(
    tenantId: string,
    seller: AtSellerIdentity,
    user: FinanzOnlineUser,
  ): Promise<Date> {
    // The provider takes no organization without an address.
    const address = seller.street && seller.zip && seller.city;
    if (!address || (!seller.vatId && !seller.taxNumber)) {
      throw refusedStep(
        AUSTRIAN_SETUP_ERROR_CODES.FINANZONLINE_COMPANY_DATA_MISSING,
        'The legal entity needs its address and a VAT ID or tax number.',
      );
    }
    const { account, credentials } = await this.ensure(tenantId, seller);
    try {
      await this.provider.authenticateFinanzOnline(credentials, user);
    } catch (error) {
      throw toSetupHttpError(error);
    }
    const verifiedAt = new Date();
    await this.prisma.fiscalProviderAccount.updateMany({
      where: { id: account.id, tenant_id: tenantId },
      data: { finanzonline_verified_at: verifiedAt },
    });
    return verifiedAt;
  }

  /** The account of a legal entity whose register user the provider accepted. */
  async requireVerified(
    tenantId: string,
    legalEntityId: string,
  ): Promise<VerifiedAccount> {
    const account = await this.find(tenantId, legalEntityId);
    if (!account?.finanzonline_verified_at) {
      throw refusedStep(
        AUSTRIAN_SETUP_ERROR_CODES.FINANZONLINE_USER_MISSING,
        'Enter the FinanzOnline register user first.',
      );
    }
    return { account, credentials: this.credentialsOf(account) };
  }

  credentialsOf(account: FiscalProviderAccount): AtAccountCredentials {
    const json = decryptSecretEnvelope(
      account.api_credentials_envelope!,
      secretEnvelopeContext(ENVELOPE_PREFIX, account.tenant_id, account.id),
      requireKek(),
    );
    return JSON.parse(json) as AtAccountCredentials;
  }

  /** The id of the one signature unit, stored before the first provider call. */
  async signatureUnitId(account: FiscalProviderAccount): Promise<string> {
    const where = { id: account.id, tenant_id: account.tenant_id };
    await this.prisma.fiscalProviderAccount.updateMany({
      where: { ...where, provider_unit_id: null },
      data: { provider_unit_id: randomUUID() },
    });
    const stored = await this.prisma.fiscalProviderAccount.findFirstOrThrow({
      where,
    });
    return stored.provider_unit_id!;
  }

  private async ensure(
    tenantId: string,
    seller: AtSellerIdentity,
  ): Promise<VerifiedAccount> {
    const existing = await this.find(tenantId, seller.legalEntityId);
    if (existing?.api_credentials_envelope) {
      return { account: existing, credentials: this.credentialsOf(existing) };
    }
    const kek = requireKek();
    const organization = await this.provider
      .ensureOrganization(seller)
      .catch((error: unknown) => {
        throw toSetupHttpError(error);
      });
    const id = existing?.id ?? randomUUID();
    const data = {
      provider_organization_id: organization.organizationId,
      api_credentials_envelope: encryptSecretEnvelope(
        JSON.stringify(organization.credentials),
        secretEnvelopeContext(ENVELOPE_PREFIX, tenantId, id),
        kek,
      ),
    };
    const account = await this.prisma.fiscalProviderAccount.upsert({
      where: {
        tenant_id_legal_entity_id: {
          tenant_id: tenantId,
          legal_entity_id: seller.legalEntityId,
        },
      },
      create: {
        id,
        tenant_id: tenantId,
        legal_entity_id: seller.legalEntityId,
        ...data,
      },
      update: {},
    });
    return { account, credentials: this.credentialsOf(account) };
  }
}
