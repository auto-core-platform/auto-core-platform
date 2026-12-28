import { escapeLike } from '../common/utils/like-escape.util.js';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { assertVendorPhones } from './vendor-phone.validation.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { Vendor, Prisma, PurchaseCostType } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  buildHistoryMeta,
  resolveHistoryPagination,
} from '../common/utils/history-pagination.util.js';
import {
  accountNumberTaken,
  isUniqueViolation,
  normalizeVendorAccountNumber,
  normalizeOptionalAccountNumber,
  type VendorMatchReason,
} from './vendor-duplicate.js';
import {
  assertVendorTaxIdentity,
  assertVendorTaxIdentityAfterUpdate,
  normalizeVendorCountry,
  normalizeVendorText,
  normalizeVendorVatId,
} from './vendor-tax-identity.validation.js';
import {
  findVendorConflicts,
  isStaleWrite,
  vendorChangedConflict,
  VENDOR_GUARDED_COLUMNS,
  type VendorGuardedField,
} from './vendor-concurrency.js';

type VendorAddressInput = {
  addressStreet?: string | null;
  addressZip?: string | null;
  addressCity?: string | null;
  addressCountry?: string | null;
  vatId?: string | null;
};

/** Normalised address columns of the fields that were sent. Blank clears. */
function toAddressColumns(data: VendorAddressInput) {
  const pick = <T>(
    sent: string | null | undefined,
    normalize: (v: string | null | undefined) => T,
  ) => (sent === undefined ? undefined : normalize(sent));
  return {
    address_street: pick(data.addressStreet, normalizeVendorText),
    address_zip: pick(data.addressZip, normalizeVendorText),
    address_city: pick(data.addressCity, normalizeVendorText),
    address_country: pick(data.addressCountry, normalizeVendorCountry),
    vat_id: pick(data.vatId, normalizeVendorVatId),
  };
}
import { normalizeVendorBank, type VendorBankData } from './vendor-bank.js';
import {
  bankConfirmationIds,
  toVendorHistory,
  type VendorBankConfirmationView,
  type VendorHistoryEntry,
  type VendorHistoryRow,
} from './vendor-history.js';
import {
  ibanChangeColumns,
  type IbanChange,
  type VendorBankConfirmationInput,
} from './vendor-bank-change.js';
import { VENDOR_BANK_PERMISSION } from './vendor-bank-mask.interceptor.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { callerHoldsPermission } from '../permissions/customer-read-access.js';
import { forbiddenPermission } from '../permissions/forbidden-permission.js';
import { AuditService } from '../audit/audit.service.js';
import { resolveAuditActors } from '../audit/audit-actor.resolver.js';
import { normalizeAuditValue } from '../audit/audit-diff.util.js';
import { withIdTieBreak } from '../common/utils/stable-order-by.js';
import {
  paymentTermsProblem,
  type VendorPaymentTerms,
} from './vendor-payment-terms.js';

const DUPLICATE_CANDIDATE_LIMIT = 5;
const HOLDER_LOOKUP_PAGE_SIZE = 100;
const HISTORY_UPDATE_LIMIT = 200;
/** Guarded writes that lose the race are re-checked against the new row. */
const STALE_WRITE_ATTEMPTS = 3;

/** Values the client had loaded for the fields it sends (AUT-3701). */
type VendorExpectedInput = Partial<
  Record<Exclude<VendorGuardedField, 'contacts'>, string | null>
> & { contacts?: VendorContactInput[] };

type VendorCreateInput = {
  name: string;
  email?: string | null;
  accountNumber?: string | null;
  phone?: string | null;
  ownCustomerNumber?: string | null;
  contacts?: VendorContactInput[];
  iban?: string | null;
  bic?: string | null;
  brandIds?: number[];
  paymentTermDays?: number | null;
  skontoDays?: number | null;
  skontoPercent?: number | null;
  isActive?: boolean;
} & VendorAddressInput;

type VendorUpdateInput = Partial<VendorCreateInput> & {
  /** AUT-3274: null clears the preset. */
  defaultCostType?: PurchaseCostType | null;
  expected?: VendorExpectedInput;
  bankConfirmation?: VendorBankConfirmationInput;
};

export type VendorDuplicateCandidate = {
  id: string;
  name: string;
  accountNumber: string | null;
  matchedOn: VendorMatchReason[];
};

function assertValidPaymentTerms(terms: VendorPaymentTerms) {
  const problem = paymentTermsProblem(terms);
  if (!problem) return;
  throw new BadRequestException(
    problem === 'INCOMPLETE'
      ? 'Skonto days and Skonto percent must be set together'
      : 'Skonto days must be shorter than the payment term',
  );
}

/** The terms as they will be stored: sent values win, the others stay. */
function paymentTermsAfterUpdate(
  existing: Vendor,
  data: {
    paymentTermDays?: number | null;
    skontoDays?: number | null;
    skontoPercent?: number | null;
  },
) {
  const storedPercent =
    existing.skonto_percent === null ? null : Number(existing.skonto_percent);
  const after = <T>(sent: T | undefined, stored: T) =>
    sent === undefined ? stored : sent;
  return {
    paymentTermDays: after(data.paymentTermDays, existing.payment_term_days),
    skontoDays: after(data.skontoDays, existing.skonto_days),
    skontoPercent: after(data.skontoPercent, storedPercent),
  };
}

/** Link types that block deleting a vendor (tenant-wide). */
export const VENDOR_LINKED_COUNT_SELECT = {
  purchase_orders: true,
  purchase_invoices: true,
  vehicle_purchases: true,
  vehicle_orders: true,
  vendorArticles: true,
  vendorCreditNotes: true,
} as const;

export function sumLinkedRecords(count: {
  purchase_orders: number;
  purchase_invoices: number;
  vehicle_purchases: number;
  vehicle_orders: number;
  vendorArticles: number;
  vendorCreditNotes: number;
}): number {
  return (
    count.purchase_orders +
    count.purchase_invoices +
    count.vehicle_purchases +
    count.vehicle_orders +
    count.vendorArticles +
    count.vendorCreditNotes
  );
}

export type VendorContactInput = {
  name: string;
  role?: string | null;
  phone?: string | null;
  email?: string | null;
};

function normalizeText(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/** Stored as a JSON list; blank optional fields are dropped so the UI never renders empty links. */
function normalizeContacts(
  contacts: VendorContactInput[] | undefined,
): Prisma.InputJsonValue {
  return (contacts ?? []).map((contact) => ({
    name: contact.name.trim(),
    role: normalizeText(contact.role),
    phone: normalizeText(contact.phone),
    email: normalizeText(contact.email),
  }));
}

/** Phone and contacts of a create or update; fields that were not sent stay untouched. */
function contactPatch(data: {
  phone?: string | null;
  ownCustomerNumber?: string | null;
  contacts?: VendorContactInput[];
}) {
  return {
    phone: data.phone === undefined ? undefined : normalizeText(data.phone),
    own_customer_number:
      data.ownCustomerNumber === undefined
        ? undefined
        : normalizeText(data.ownCustomerNumber),
    contacts:
      data.contacts === undefined
        ? undefined
        : normalizeContacts(data.contacts),
  };
}

@Injectable()
export class VendorService {
  constructor(
    private prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly permissions: PermissionResolver,
    private readonly audit: AuditService,
  ) {}

  /** Setting or clearing bank details needs `vendor.bank.manage`; other vendor edits do not (AUT-3702). */
  private async assertMayManageBank(bank: {
    iban?: string | null;
    bic?: string | null;
  }): Promise<void> {
    if (bank.iban === undefined && bank.bic === undefined) return;
    const allowed = await callerHoldsPermission(
      this.tenantContext,
      this.permissions,
      VENDOR_BANK_PERMISSION,
    );
    if (!allowed) throw forbiddenPermission();
  }

  async create(data: VendorCreateInput): Promise<Vendor> {
    const tenantId = await this.tenantContext.getTenantId();

    if (data.brandIds?.length) {
      const validBrandsCount = await this.prisma.brand.count({
        where: {
          id: { in: data.brandIds },
          tenant_id: tenantId,
        },
      });
      if (validBrandsCount !== data.brandIds.length) {
        throw new BadRequestException(
          'One or more brands are invalid or belong to another tenant',
        );
      }
    }

    assertVendorPhones(data, {});
    assertValidPaymentTerms(data);
    const address = toAddressColumns(data);
    assertVendorTaxIdentity(
      address.address_country ?? null,
      address.vat_id ?? null,
    );
    const bank = normalizeVendorBank(data);
    // An empty value on a new vendor sets nothing and needs no bank right.
    await this.assertMayManageBank(
      Object.fromEntries(Object.entries(bank).filter(([, value]) => value)),
    );

    const accountNumber = normalizeOptionalAccountNumber(data.accountNumber);
    if (accountNumber !== null) {
      await this.assertAccountNumberFree(tenantId, accountNumber);
    }

    return this.createAudited({
      data: {
        tenant_id: tenantId,
        name: data.name,
        email: data.email,
        account_number: accountNumber,
        ...contactPatch(data),
        ...bank,
        payment_term_days: data.paymentTermDays,
        skonto_days: data.skontoDays,
        skonto_percent: data.skontoPercent,
        is_active: data.isActive,
        ...address,
        supportedBrands: data.brandIds?.length
          ? {
              connect: data.brandIds.map((id) => ({ id })),
            }
          : undefined,
      },
      include: {
        supportedBrands: true,
      },
    }).catch((error: unknown) =>
      this.rethrowAccountNumberTaken(error, tenantId, accountNumber),
    );
  }

  /** The vendor and its creation entry in the audit log are written together (AUT-3726). */
  private createAudited(args: {
    data: Prisma.VendorUncheckedCreateInput;
    include: { supportedBrands: true };
  }) {
    return this.prisma.$transaction(async (tx) => {
      const vendor = await tx.vendor.create(args);
      await this.audit.recordTenantMutation(
        {
          entityType: 'Vendor',
          entityId: vendor.id,
          action: 'CREATE',
          after: normalizeAuditValue(vendor),
        },
        tx,
      );
      return vendor;
    });
  }

  /** Throws 409 VENDOR_ACCOUNT_NUMBER_TAKEN when another vendor of the tenant has the number (case-insensitive). */
  private async assertAccountNumberFree(
    tenantId: string,
    accountNumber: string,
    excludeId?: string,
  ): Promise<void> {
    const holder = await this.findAccountNumberHolder(
      tenantId,
      accountNumber,
      excludeId,
    );
    if (holder) throw accountNumberTaken(holder);
  }

  /**
   * The vendor holding the number, compared like the unique index: upper(btrim(account_number)).
   * The database pre-filter is a case-insensitive `contains`, a superset of every stored value whose
   * trimmed form equals the number (also values with surrounding spaces); `%`, `_` and `\\` match literally.
   * The exact comparison happens here, page by page, so no holder is lost to a result cap.
   */
  private async findAccountNumberHolder(
    tenantId: string,
    accountNumber: string,
    excludeId?: string,
  ): Promise<{ id: string; name: string } | null> {
    const wanted = normalizeVendorAccountNumber(accountNumber).toUpperCase();
    let cursor: string | undefined;
    for (;;) {
      const page = await this.prisma.vendor.findMany({
        where: {
          tenant_id: tenantId,
          account_number: {
            contains: escapeLike(wanted),
            mode: 'insensitive',
          },
          ...(excludeId ? { id: { not: excludeId } } : {}),
        },
        select: { id: true, name: true, account_number: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: HOLDER_LOOKUP_PAGE_SIZE,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      const holder = page.find(
        (row) =>
          normalizeVendorAccountNumber(
            row.account_number ?? '',
          ).toUpperCase() === wanted,
      );
      if (holder) return { id: holder.id, name: holder.name };
      if (page.length < HOLDER_LOOKUP_PAGE_SIZE) return null;
      cursor = page[page.length - 1].id;
    }
  }

  /** A concurrent create loses the race at the unique index: answer with the same business error. */
  private async rethrowAccountNumberTaken(
    error: unknown,
    tenantId: string,
    accountNumber: string | null,
    excludeId?: string,
  ): Promise<never> {
    if (accountNumber === null || !isUniqueViolation(error)) throw error;
    const holder = await this.findAccountNumberHolder(
      tenantId,
      accountNumber,
      excludeId,
    );
    if (!holder) throw error;
    throw accountNumberTaken(holder);
  }

  /** The trimmed new account number, checked against the tenant's other vendors; unchanged numbers pass without a lookup. */
  private async checkedAccountNumberChange(
    tenantId: string,
    existing: Vendor,
    requested: string | null | undefined,
  ): Promise<string | null | undefined> {
    if (requested === undefined) return undefined;
    const accountNumber = normalizeOptionalAccountNumber(requested);
    if (accountNumber === null) return null;
    const unchanged =
      accountNumber.toUpperCase() ===
      normalizeVendorAccountNumber(existing.account_number ?? '').toUpperCase();
    if (!unchanged) {
      await this.assertAccountNumberFree(tenantId, accountNumber, existing.id);
    }
    return accountNumber;
  }

  /** Vendors of the tenant with the same name or email (case-insensitive): a hint before saving, never a block. */
  async findDuplicateCandidates(params: {
    name?: string;
    email?: string;
    excludeId?: string;
  }): Promise<VendorDuplicateCandidate[]> {
    const tenantId = await this.tenantContext.getTenantId();
    const name = params.name?.trim();
    const email = params.email?.trim();
    const matchers: Prisma.VendorWhereInput[] = [];
    if (name) matchers.push({ name: { equals: name, mode: 'insensitive' } });
    if (email) matchers.push({ email: { equals: email, mode: 'insensitive' } });
    if (!matchers.length) return [];
    const rows = await this.prisma.vendor.findMany({
      where: {
        tenant_id: tenantId,
        OR: matchers,
        ...(params.excludeId ? { id: { not: params.excludeId } } : {}),
      },
      select: { id: true, name: true, email: true, account_number: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      // The insensitive `equals` may treat `_` and `%` as wildcards: read more, keep the exact matches.
      take: DUPLICATE_CANDIDATE_LIMIT * 10,
    });
    const same = (a: string | null, b?: string) =>
      a !== null &&
      b !== undefined &&
      a.trim().toLowerCase() === b.toLowerCase();
    return rows
      .map((row) => ({
        id: row.id,
        name: row.name,
        accountNumber: row.account_number,
        matchedOn: [
          ...(same(row.name, name) ? (['name'] as const) : []),
          ...(same(row.email, email) ? (['email'] as const) : []),
        ],
      }))
      .filter((candidate) => candidate.matchedOn.length > 0)
      .slice(0, DUPLICATE_CANDIDATE_LIMIT);
  }

  async findAll(
    params?: Prisma.VendorFindManyArgs,
    includeInactive = false,
  ): Promise<{
    data: Prisma.VendorGetPayload<{ include: { supportedBrands: true } }>[];
    total: number;
  }> {
    const tenantId = await this.tenantContext.getTenantId();
    const activeOnly: Prisma.VendorWhereInput = includeInactive
      ? {}
      : { is_active: true };
    // return type any to support paginated response
    if (
      params &&
      (params.where || params.orderBy || params.skip !== undefined)
    ) {
      const [data, total] = await Promise.all([
        this.prisma.vendor.findMany({
          ...params,
          where: {
            ...(params.where ?? {}),
            ...activeOnly,
            tenant_id: tenantId,
          },
          include: {
            supportedBrands: true,
          },
          orderBy: withIdTieBreak(params.orderBy),
        }),
        this.prisma.vendor.count({
          where: {
            ...(params.where ?? {}),
            ...activeOnly,
            tenant_id: tenantId,
          },
        }),
      ]);
      return { data, total };
    }

    const result = await this.prisma.vendor.findMany({
      where: { ...activeOnly, tenant_id: tenantId },
      include: {
        supportedBrands: true,
      },
      orderBy: { name: 'asc' },
    });
    return { data: result, total: result.length };
  }

  async findOne(id: string): Promise<
    Prisma.VendorGetPayload<{
      include: {
        supportedBrands: true;
      };
    }> & { linked_records_count: number }
  > {
    const tenantId = await this.tenantContext.getTenantId();
    const vendor = await this.prisma.vendor.findFirst({
      where: { id, tenant_id: tenantId },
      include: {
        _count: { select: VENDOR_LINKED_COUNT_SELECT },
        supportedBrands: true,
      },
    });
    if (!vendor) {
      throw new NotFoundException(`Vendor ${id} not found`);
    }
    const { _count, ...rest } = vendor;
    return { ...rest, linked_records_count: sumLinkedRecords(_count) };
  }

  /**
   * Open (not completed, not cancelled) orders of the vendor at the caller's authorized sites,
   * newest first, paged. `status: 'all'` also lists completed and cancelled ones.
   */
  async getOpenOrders(
    id: string,
    options?: {
      page?: number;
      limit?: number;
      siteId?: string;
      status?: 'open' | 'all';
    },
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    const vendor = await this.prisma.vendor.findFirst({
      where: { id, tenant_id: tenantId },
      select: { id: true },
    });
    if (!vendor) {
      throw new NotFoundException(`Vendor ${id} not found`);
    }
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const pagination = resolveHistoryPagination(options);
    const where: Prisma.PurchaseOrderWhereInput = {
      tenant_id: tenantId,
      vendor_id: id,
      ...(options?.status === 'all'
        ? {}
        : { status: { notIn: ['COMPLETED', 'CANCELLED'] } }),
      // A requested site only narrows the authorized ones, never widens them.
      site_id: {
        in: options?.siteId
          ? authorizedSiteIds.filter((siteId) => siteId === options.siteId)
          : authorizedSiteIds,
      },
    };
    const [data, total] = await Promise.all([
      this.prisma.purchaseOrder.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: pagination.skip,
        take: pagination.limit,
        include: {
          items: true,
          site: { select: { id: true, name: true } },
        },
      }),
      this.prisma.purchaseOrder.count({ where }),
    ]);
    return { data, meta: buildHistoryMeta(pagination, total) };
  }

  /** Bank columns of an update; an IBAN change needs the phone confirmation (AUT-3702). */
  private checkedBankUpdate(
    existing: Vendor,
    data: VendorBankData & {
      bankConfirmation?: VendorBankConfirmationInput;
    },
  ) {
    const bank = normalizeVendorBank(data);
    const change = ibanChangeColumns(
      existing.iban,
      bank.iban,
      data.bankConfirmation,
      this.tenantContext.getAuthenticatedUser()?.userId ?? null,
    );
    if (!change) {
      return { guard: {}, columns: bank, confirmation: undefined };
    }
    return {
      // An IBAN change applies only to the value it was confirmed against.
      guard: { iban: existing.iban },
      columns: {
        ...bank,
        bank_confirmation_id: change.bank_confirmation_id,
      },
      confirmation: change.confirmation,
    };
  }

  async update(id: string, data: VendorUpdateInput): Promise<Vendor> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.updateOnce(id, data);
      } catch (error: unknown) {
        const retry = data.expected !== undefined && isStaleWrite(error);
        if (!retry || attempt >= STALE_WRITE_ATTEMPTS) throw error;
      }
    }
  }

  /** With `expected`, the write only lands on the row version the conflict check has seen. */
  private async updateOnce(
    id: string,
    data: VendorUpdateInput,
  ): Promise<Vendor> {
    const tenantId = await this.tenantContext.getTenantId();
    const existing = await this.prisma.vendor.findFirst({
      where: { id, tenant_id: tenantId },
    });
    if (!existing) {
      throw new NotFoundException(`Vendor ${id} not found`);
    }
    // Before the conflict check: its 409 would tell a caller without the right whether a guessed IBAN is stored.
    await this.assertMayManageBank(data);
    await this.assertNotChangedMeanwhile(tenantId, existing, data);

    const accountNumber = await this.checkedAccountNumberChange(
      tenantId,
      existing,
      data.accountNumber,
    );
    assertVendorPhones(data, existing);
    const bankUpdate = this.checkedBankUpdate(existing, data);

    assertValidPaymentTerms(paymentTermsAfterUpdate(existing, data));

    const address = toAddressColumns(data);
    assertVendorTaxIdentityAfterUpdate(existing, address);

    if (data.brandIds?.length) {
      const validBrandsCount = await this.prisma.brand.count({
        where: {
          id: { in: data.brandIds },
          tenant_id: tenantId,
        },
      });
      if (validBrandsCount !== data.brandIds.length) {
        throw new BadRequestException(
          'One or more brands are invalid or belong to another tenant',
        );
      }
    }

    const args = {
      where: {
        ...(data.expected
          ? { id, tenant_id: tenantId, updatedAt: existing.updatedAt }
          : { id }),
        ...bankUpdate.guard,
      },
      data: {
        name: data.name,
        email: data.email,
        account_number: accountNumber,
        ...contactPatch(data),
        ...bankUpdate.columns,
        payment_term_days: data.paymentTermDays,
        skonto_days: data.skontoDays,
        skonto_percent: data.skontoPercent,
        default_cost_type: data.defaultCostType,
        is_active: data.isActive,
        ...address,
        supportedBrands: data.brandIds
          ? {
              set: data.brandIds.map((id) => ({ id })),
            }
          : undefined,
      },
      include: {
        supportedBrands: true,
      },
    } satisfies Prisma.VendorUpdateArgs;

    const vendor = await this.writeVendorUpdate(
      tenantId,
      args,
      bankUpdate.confirmation,
    ).catch((error: unknown) => {
      const checked =
        accountNumber === undefined ? existing.account_number : accountNumber;
      return this.rethrowAccountNumberTaken(error, tenantId, checked, id);
    });

    return vendor;
  }

  /** 409 when a sent field no longer holds the value the client had loaded. */
  private async assertNotChangedMeanwhile(
    tenantId: string,
    existing: Vendor,
    data: VendorUpdateInput,
  ): Promise<void> {
    if (!data.expected) return;
    const fields = findVendorConflicts(existing, data, data.expected);
    if (fields.length === 0) return;
    const last = await this.prisma.auditLog.findFirst({
      where: {
        tenant_id: tenantId,
        entity_type: 'Vendor',
        entity_id: existing.id,
        action: 'UPDATE',
        OR: fields.map((field) => ({
          changed_fields: { array_contains: VENDOR_GUARDED_COLUMNS[field] },
        })),
      },
      orderBy: { occurred_at: 'desc' },
      select: { actor_user_id: true },
    });
    const uid = last?.actor_user_id ?? null;
    const emailByUid = await this.resolveActorEmails(tenantId, [uid]);
    throw vendorChangedConflict(fields, (uid && emailByUid.get(uid)) || null);
  }

  /** The log stores only the sign-in uid (AUT-2669): the actor's email is resolved at read time, tenant-scoped. */
  private async resolveActorEmails(
    tenantId: string,
    actorIds: Array<string | null>,
  ): Promise<Map<string, string>> {
    const uids = [
      ...new Set(actorIds.filter((value): value is string => Boolean(value))),
    ];
    const members = uids.length
      ? await this.prisma.tenantMember.findMany({
          where: { tenant_id: tenantId, user: { firebaseUid: { in: uids } } },
          select: { user: { select: { firebaseUid: true, email: true } } },
        })
      : [];
    const emailByUid = new Map<string, string>();
    for (const { user } of members) {
      if (user.firebaseUid) emailByUid.set(user.firebaseUid, user.email);
    }
    return emailByUid;
  }

  /** A confirmed IBAN change stores its confirmation in the same transaction. */
  private async writeVendorUpdate<
    T extends Prisma.VendorUpdateArgs & { where: { id: string } },
  >(tenantId: string, args: T, confirmation: IbanChange['confirmation']) {
    if (!confirmation) return this.prisma.vendor.update(args);
    return this.prisma.$transaction(async (tx) => {
      const vendor = await tx.vendor.update(args);
      await tx.vendorBankConfirmation.create({
        data: {
          ...confirmation,
          tenant_id: tenantId,
          vendor_id: args.where.id,
        },
      });
      return vendor;
    });
  }

  /** Who created the vendor and changed its master data, newest first. IBAN and BIC are masked (AUT-3726). */
  async getHistory(vendorId: string): Promise<VendorHistoryEntry[]> {
    const tenantId = await this.tenantContext.getTenantId();
    const vendor = await this.prisma.vendor.findFirst({
      where: { id: vendorId, tenant_id: tenantId },
      select: { id: true },
    });
    if (!vendor) {
      throw new NotFoundException(`Vendor ${vendorId} not found`);
    }
    const rows = await this.findHistoryRows(tenantId, vendorId);
    const actors = await resolveAuditActors(
      this.prisma,
      tenantId,
      rows.map((row) => row.actor_user_id),
    );
    return toVendorHistory(
      rows,
      actors,
      await this.findBankConfirmations(
        tenantId,
        vendorId,
        bankConfirmationIds(rows),
      ),
    );
  }

  /** The newest updates, then the creation: it is read on its own so that many updates never push it out. */
  private async findHistoryRows(
    tenantId: string,
    vendorId: string,
  ): Promise<VendorHistoryRow[]> {
    const read = (action: 'CREATE' | 'UPDATE', take: number) =>
      this.prisma.auditLog.findMany({
        where: {
          tenant_id: tenantId,
          entity_type: 'Vendor',
          entity_id: vendorId,
          action,
        },
        orderBy: [{ occurred_at: 'desc' }, { id: 'desc' }],
        take,
        select: {
          action: true,
          before: true,
          after: true,
          changed_fields: true,
          actor_user_id: true,
          occurred_at: true,
        },
      });
    const [updates, creation] = await Promise.all([
      read('UPDATE', HISTORY_UPDATE_LIMIT),
      read('CREATE', 1),
    ]);
    return [...updates, ...creation];
  }

  private async findBankConfirmations(
    tenantId: string,
    vendorId: string,
    ids: string[],
  ): Promise<Map<string, VendorBankConfirmationView>> {
    if (ids.length === 0) return new Map();
    const found = await this.prisma.vendorBankConfirmation.findMany({
      where: { tenant_id: tenantId, vendor_id: vendorId, id: { in: ids } },
      select: { id: true, contact_name: true, confirmed_on: true },
    });
    return new Map(
      found.map((row) => [
        row.id,
        {
          contactName: row.contact_name,
          confirmedOn: row.confirmed_on.toISOString().slice(0, 10),
        },
      ]),
    );
  }

  async remove(id: string): Promise<Vendor> {
    const tenantId = await this.tenantContext.getTenantId();
    const vendor = await this.prisma.vendor.findFirst({
      where: { id, tenant_id: tenantId },
    });
    if (!vendor) {
      throw new NotFoundException(`Vendor ${id} not found`);
    }

    // Vendors are tenant-wide: links are counted across all sites.
    const [
      purchaseOrdersCount,
      purchaseInvoicesCount,
      vehiclePurchasesCount,
      vehicleOrdersCount,
      vendorArticlesCount,
      vendorCreditNotesCount,
    ] = await Promise.all([
      // site-scope-exempt: vendors are tenant-wide, so delete checks span all sites
      this.prisma.purchaseOrder.count({
        where: { tenant_id: tenantId, vendor_id: id },
      }),
      this.prisma.purchaseInvoice.count({
        where: { tenant_id: tenantId, vendor_id: id },
      }),
      // site-scope-exempt: vendors are tenant-wide, so delete checks span all sites
      this.prisma.vehiclePurchase.count({
        where: { tenant_id: tenantId, vendor_id: id },
      }),
      // site-scope-exempt: vendors are tenant-wide, so delete checks span all sites
      this.prisma.vehicleOrder.count({
        where: { tenant_id: tenantId, vendor_id: id },
      }),
      this.prisma.vendorArticle.count({
        where: { tenant_id: tenantId, vendor_id: id },
      }),
      this.prisma.vendorCreditNote.count({
        where: { tenant_id: tenantId, vendor_id: id },
      }),
    ]);

    if (
      purchaseOrdersCount > 0 ||
      purchaseInvoicesCount > 0 ||
      vehiclePurchasesCount > 0 ||
      vehicleOrdersCount > 0 ||
      vendorArticlesCount > 0 ||
      vendorCreditNotesCount > 0
    ) {
      throw new BadRequestException({
        code: 'VENDOR_HAS_LINKED_RECORDS',
        message: 'Vendor cannot be deleted because linked records exist.',
        purchaseOrders: String(purchaseOrdersCount),
        purchaseInvoices: String(purchaseInvoicesCount),
        vehiclePurchases: String(vehiclePurchasesCount),
        vehicleOrders: String(vehicleOrdersCount),
        vendorArticles: String(vendorArticlesCount),
        vendorCreditNotes: String(vendorCreditNotesCount),
      });
    }

    const deleteResult = await this.prisma.vendor.deleteMany({
      where: { id, tenant_id: tenantId },
    });

    if (deleteResult.count === 0) {
      throw new NotFoundException(`Vendor ${id} not found`);
    }

    return vendor;
  }

  async getArticles(vendorId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const vendor = await this.prisma.vendor.findFirst({
      where: { id: vendorId, tenant_id: tenantId },
    });
    if (!vendor) {
      throw new NotFoundException(`Vendor ${vendorId} not found`);
    }

    return this.prisma.vendorArticle.findMany({
      where: { tenant_id: tenantId, vendor_id: vendorId },
      include: {
        catalog_item: {
          select: {
            id: true,
            sku: true,
            name: true,
          },
        },
      },
      orderBy: {
        vendor_article_no: 'asc',
      },
    });
  }
}
