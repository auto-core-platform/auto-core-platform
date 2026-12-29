import { createHash } from 'node:crypto';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  LoanerBookingStatus,
  LoanerProtocolPhase,
  Prisma,
} from '@prisma/client';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { TypstRenderer } from '../pdf-typst/typst-renderer.js';
import {
  callerHoldsPermission,
  canReadCustomerData,
} from '../permissions/customer-read-access.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { reencodeCheckInSignaturePng } from '../workshop/workshop-check-in-signature-upload.js';
import { findActorUserId } from './loaner-actor.helpers.js';
import type { SignLoanerProtocolDto } from './dto/loaner-protocol.dto.js';
import { listLoanerBookingDamages } from './loaner-damage.helpers.js';
import {
  buildLoanerProtocolDocument,
  loanerProtocolParties,
} from './loaner-protocol.document.js';
import {
  buildTermsSnapshot,
  findCurrentTerms,
  LOANER_TERMS_BOOKING_SELECT,
  namedDrivers,
  readTermsSnapshot,
  termsLanguage,
  withNamedDrivers,
  type LoanerTermsSnapshot,
} from './loaner-terms.helpers.js';
import { LoanerVehiclesAuthorization } from './loaner-vehicles.authorization.js';
import {
  loanerDeductibleAckRequiredException,
  loanerForbiddenWriteException,
  loanerProtocolAlreadySignedException,
  loanerProtocolNotSignableException,
  loanerSignatureInvalidException,
} from './loaner.errors.js';

const PNG_PREFIX = 'data:image/png;base64,';

const PROTOCOL_SELECT = {
  status: true,
  planned_from: true,
  planned_to: true,
  handed_over_at: true,
  returned_at: true,
  odometer_out: true,
  odometer_in: true,
  fuel_out: true,
  fuel_in: true,
  damage_notes_out: true,
  damage_notes_in: true,
  damage_claim_due_on: true,
  damage_claim_rule: true,
  terms_snapshot: true,
  loaner_vehicle_id: true,
  customer: LOANER_TERMS_BOOKING_SELECT.customer,
  agreed_daily_rate_cents: true,
  id: true,
  loaner_vehicle: {
    select: {
      display_name: true,
      insurance_note: true,
      vehicle: { select: { make: true, model: true, plate: true } },
      site: {
        select: {
          timezone: true,
          legal_entity_id: true,
          legal_entity: {
            select: {
              name: true,
              address_street: true,
              address_zip: true,
              address_city: true,
              phone: true,
              country_iso: true,
              loaner_driver_retention_months: true,
            },
          },
        },
      },
    },
  },
  abroad_allowed: true,
  abroad_countries: true,
  drivers: {
    select: {
      is_customer: true,
      name: true,
      address_street: true,
      address_zip: true,
      address_city: true,
    },
    orderBy: { position: 'asc' },
  },
  protocol_signatures: {
    select: { phase: true, signed_by_name: true, signed_at: true },
    orderBy: { signed_at: 'asc' },
  },
} satisfies Prisma.LoanerBookingSelect;

type ProtocolBooking = Prisma.LoanerBookingGetPayload<{
  select: typeof PROTOCOL_SELECT;
}>;

function isSignable(
  status: LoanerBookingStatus,
  phase: LoanerProtocolPhase,
): boolean {
  if (phase === LoanerProtocolPhase.RETURN) {
    return status === LoanerBookingStatus.RETURNED;
  }
  return (
    status === LoanerBookingStatus.HANDED_OVER ||
    status === LoanerBookingStatus.RETURNED
  );
}

/** One signature per phase, and no hand-over signature without the deductible tick. */
export function assertMaySign(
  booking: {
    status: LoanerBookingStatus;
    protocol_signatures: { phase: LoanerProtocolPhase }[];
  },
  phase: LoanerProtocolPhase,
  terms: { deductibleCents: number | null } | null,
  acknowledged: boolean,
): void {
  if (!isSignable(booking.status, phase)) {
    throw loanerProtocolNotSignableException();
  }
  if (booking.protocol_signatures.some((row) => row.phase === phase)) {
    throw loanerProtocolAlreadySignedException();
  }
  const needsTick =
    phase === LoanerProtocolPhase.HANDOVER && Boolean(terms?.deductibleCents);
  if (needsTick && !acknowledged) {
    throw loanerDeductibleAckRequiredException();
  }
}

/** AUT-3992: the terms of a protocol, its signatures and the signed PDFs. */
@Injectable()
export class LoanerProtocolService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly authorization: LoanerVehiclesAuthorization,
    private readonly typst: TypstRenderer,
    @Inject(PermissionResolver)
    private readonly permissionResolver?: PermissionResolver,
  ) {}

  async getProtocol(bookingId: string) {
    this.authorization.assertReadAccess();
    const { tenantId, booking } = await this.load(bookingId);
    const snapshot = await this.resolveTerms(tenantId, booking);
    const canReadCustomer = await this.canReadCustomer();
    // Who drives is only for who may edit loaner bookings (AUT-3990).
    const drivers = (await this.canReadDrivers()) ? namedDrivers(booking) : '—';
    const terms = withNamedDrivers(snapshot, drivers);
    return {
      // The drivers named in the text are customer data.
      terms: canReadCustomer ? terms : null,
      signatures: booking.protocol_signatures.map((signature) => ({
        phase: signature.phase,
        signedByName: canReadCustomer ? signature.signed_by_name : '',
        signedAt: signature.signed_at,
      })),
      damageClaimDueOn:
        booking.damage_claim_due_on?.toISOString().slice(0, 10) ?? null,
      damageClaimRule: booking.damage_claim_rule,
    };
  }

  async sign(bookingId: string, dto: SignLoanerProtocolDto) {
    this.authorization.assertWriteAccess();
    if (!(await this.canReadCustomer())) throw loanerForbiddenWriteException();
    const { tenantId, booking } = await this.load(bookingId);
    const terms = readTermsSnapshot(booking.terms_snapshot);
    const acknowledged = dto.deductibleAcknowledged === true;
    assertMaySign(booking, dto.phase, terms, acknowledged);
    const signaturePng = await this.decodeSignature(dto.signature);
    const signedAt = new Date();
    const printed = withNamedDrivers(terms, namedDrivers(booking));
    const pdf = await this.render(tenantId, booking, printed, {
      phase: dto.phase,
      signedByName: dto.signedByName,
      signedAt,
      signaturePng,
    });
    try {
      await this.prisma.loanerProtocolSignature.create({
        data: {
          tenant_id: tenantId,
          booking_id: bookingId,
          phase: dto.phase,
          signed_by_name: dto.signedByName,
          signed_at: signedAt,
          deductible_acknowledged: acknowledged,
          pdf: new Uint8Array(pdf),
          pdf_sha256: createHash('sha256').update(pdf).digest('hex'),
          created_by_user_id: await findActorUserId(
            this.prisma,
            this.tenantContext,
            tenantId,
          ),
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw loanerProtocolAlreadySignedException();
      }
      throw error;
    }
    return this.getProtocol(bookingId);
  }

  async getSignedPdf(bookingId: string, phase: LoanerProtocolPhase) {
    this.authorization.assertReadAccess();
    // The PDF names the drivers.
    if (!(await this.canReadDrivers())) throw loanerForbiddenWriteException();
    const { tenantId, booking } = await this.load(bookingId);
    const row = await this.prisma.loanerProtocolSignature.findFirst({
      where: { tenant_id: tenantId, booking_id: bookingId, phase },
      select: { pdf: true },
    });
    if (!row) {
      throw new NotFoundException(`No signed protocol for ${bookingId}`);
    }
    const plate = booking.loaner_vehicle.vehicle?.plate ?? bookingId;
    return {
      filename: `loaner-${phase.toLowerCase()}-${plate.replace(/[^A-Za-z0-9-]+/g, '-')}.pdf`,
      pdf: Buffer.from(row.pdf),
    };
  }

  private async load(bookingId: string) {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const booking = await this.prisma.loanerBooking.findFirst({
      where: {
        tenant_id: tenantId,
        id: bookingId,
        loaner_vehicle: { site_id: siteId },
      },
      select: PROTOCOL_SELECT,
    });
    if (!booking) {
      throw new NotFoundException(`Loaner booking ${bookingId} not found`);
    }
    return { tenantId, booking };
  }

  /** Frozen text after hand-over; a reservation shows the current approved version. */
  private async resolveTerms(
    tenantId: string,
    booking: ProtocolBooking,
  ): Promise<LoanerTermsSnapshot | null> {
    if (booking.status !== LoanerBookingStatus.RESERVED) {
      return readTermsSnapshot(booking.terms_snapshot);
    }
    const version = await findCurrentTerms(
      this.prisma,
      tenantId,
      booking.loaner_vehicle.site.legal_entity_id,
    );
    return version ? buildTermsSnapshot(version, booking) : null;
  }

  private async decodeSignature(dataUrl: string): Promise<Buffer> {
    if (!dataUrl.startsWith(PNG_PREFIX))
      throw loanerSignatureInvalidException();
    try {
      return await reencodeCheckInSignaturePng(
        Buffer.from(dataUrl.slice(PNG_PREFIX.length), 'base64'),
      );
    } catch {
      throw loanerSignatureInvalidException();
    }
  }

  private async render(
    tenantId: string,
    booking: ProtocolBooking,
    terms: LoanerTermsSnapshot | null,
    signature: {
      phase: LoanerProtocolPhase;
      signedByName: string;
      signedAt: Date;
      signaturePng: Buffer;
    },
  ): Promise<Buffer> {
    const { loaner_vehicle: loaner, customer } = booking;
    const entity = loaner.site.legal_entity;
    const damages = await listLoanerBookingDamages(this.prisma, tenantId, {
      id: booking.id,
      loaner_vehicle_id: booking.loaner_vehicle_id,
      handed_over_at: booking.handed_over_at,
    });
    const locale = terms?.language ?? (await this.tenantLocale(tenantId));
    const returned = signature.phase === LoanerProtocolPhase.RETURN;
    const document = buildLoanerProtocolDocument({
      tenantId,
      locale,
      timeZone: loaner.site.timezone,
      terms,
      ...loanerProtocolParties({
        company: entity,
        vehicle: loaner.vehicle,
        displayName: loaner.display_name,
        customer,
      }),
      handedOverAt: booking.handed_over_at,
      plannedTo: booking.planned_to,
      returnedAt: booking.returned_at,
      odometerOut: booking.odometer_out,
      odometerIn: booking.odometer_in,
      fuelOut: booking.fuel_out,
      fuelIn: booking.fuel_in,
      dailyRateCents: booking.agreed_daily_rate_cents,
      existingDamages: damages.atHandover,
      newDamages: returned ? damages.newAtReturn : [],
      handOverNotes: booking.damage_notes_out,
      returnNotes: returned ? booking.damage_notes_in : null,
      ...signature,
    });
    return this.typst.render({ tenantId, ...document });
  }

  private async tenantLocale(tenantId: string): Promise<'de' | 'en'> {
    const tenant = await this.prisma.tenant.findFirst({
      where: { id: tenantId },
      select: { default_locale: true },
    });
    return termsLanguage(tenant?.default_locale ?? 'de');
  }

  private async canReadDrivers(): Promise<boolean> {
    return (
      (await this.canReadCustomer()) &&
      callerHoldsPermission(
        this.tenantContext,
        this.permissionResolver,
        'loaner.booking.update',
      )
    );
  }

  private canReadCustomer(): Promise<boolean> {
    return canReadCustomerData(this.tenantContext, this.permissionResolver);
  }
}
