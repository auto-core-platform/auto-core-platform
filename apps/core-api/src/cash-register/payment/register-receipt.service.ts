import {
  Injectable,
  Logger,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  CashReceiptEventKind,
  RegisterOutageKind,
  type CashMovement,
  type LegalEntityCountry,
} from '@prisma/client';
import QRCode from 'qrcode';
import { SideEffectGuard } from '../../dry-run/side-effect-guard.js';
import { isPlainEmailAddress } from '../../notifications/email/email-address.js';
import { EmailProviderResolver } from '../../notifications/email/email-provider.resolver.js';
import { decideEmailDelivery } from '../../notifications/notification-decision.js';
import { readNotificationDeliveryConfig } from '../../notifications/notification-delivery.config.js';
import { TypstRenderer } from '../../pdf-typst/typst-renderer.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { lockSites } from '../../site/document-retarget.helpers.js';
import { buildAtReceiptDocument } from '../austria/at-receipt.document.js';
import type { AtSignedReceipt } from '../austria/at-sign-body.js';
import { CashActorService } from '../cash-actor.service.js';
import type {
  OfferRegisterReceiptDto,
  RegisterPaymentDto,
} from './dto/register-payment.dto.js';
import type {
  ReceiptSnapshot,
  StoredTseTransaction,
} from './receipt-snapshot.js';
import { RegisterContextService } from './register-context.service.js';
import { RegisterPaymentService } from './register-payment.service.js';
import {
  AT_SIGNATURE_FAILED_TEXT,
  hasReceipt,
} from './register-payment.view.js';
import { buildRegisterReceiptDocument } from './register-receipt.document.js';

const SEND_TIMEOUT_MS = 15_000;

function refuse(code: string, message: string) {
  return new UnprocessableEntityException({ code, message });
}

function qrPng(data: string | null | undefined): Promise<Buffer> | null {
  return data
    ? QRCode.toBuffer(data, {
        width: 400,
        margin: 1,
        errorCorrectionLevel: 'M',
      })
    : null;
}

/** AUT-4489: print (again: "Kopie"), electronic offer and "printer not working". */
@Injectable()
export class RegisterReceiptService {
  private readonly logger = new Logger(RegisterReceiptService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: RegisterPaymentService,
    private readonly registers: RegisterContextService,
    private readonly actors: CashActorService,
    private readonly typst: TypstRenderer,
    private readonly providers: EmailProviderResolver,
  ) {}

  /** The first print is the receipt; every further one says "Kopie". Nothing is signed again. */
  async print(
    siteId: string,
    movementId: string,
    format: 'THERMAL' | 'A4',
  ): Promise<{ pdf: Buffer; fileName: string }> {
    const context = await this.load(siteId, movementId);
    const print = await this.reservePrint(context);
    try {
      const pdf = await this.render(context, format, print.copy);
      return { pdf, fileName: `Kassenbeleg-${context.movement.number}.pdf` };
    } catch (error) {
      // Nothing was printed, so the next try is not a copy.
      await this.prisma.cashReceiptEvent.deleteMany({
        where: { id: print.eventId, tenant_id: context.tenantId },
      });
      throw error;
    }
  }

  /** Stored under the site lock before rendering: two quick clicks cannot both be the original. */
  private async reservePrint(context: {
    movement: CashMovement;
    tenantId: string;
    userId: string;
  }): Promise<{ eventId: string; copy: boolean }> {
    const { movement, tenantId } = context;
    const userName = await this.actors.nameOf(tenantId, context.userId);
    return this.prisma.$transaction(async (tx) => {
      await lockSites(tx, tenantId, [movement.site_id]);
      const earlier = await tx.cashReceiptEvent.count({
        where: {
          tenant_id: tenantId,
          movement_id: movement.id,
          kind: CashReceiptEventKind.PRINTED,
        },
      });
      const event = await tx.cashReceiptEvent.create({
        data: {
          tenant_id: tenantId,
          site_id: movement.site_id,
          movement_id: movement.id,
          kind: CashReceiptEventKind.PRINTED,
          user_id: context.userId,
          user_name: userName,
        },
      });
      return { eventId: event.id, copy: earlier > 0 };
    });
  }

  async offer(
    siteId: string,
    movementId: string,
    dto: OfferRegisterReceiptDto,
  ): Promise<RegisterPaymentDto> {
    const context = await this.load(siteId, movementId);
    if (dto.kind === 'PRINTER_BROKEN') {
      await this.logPrinterFailure(context, dto.reason?.trim());
    } else if (dto.kind === 'NOT_TAKEN') {
      await this.assertPrinted(context);
    } else {
      if (!dto.consent) {
        throw refuse(
          'REGISTER_RECEIPT_CONSENT_REQUIRED',
          'The customer has to agree to an electronic receipt.',
        );
      }
      if (dto.kind === 'EMAIL') await this.email(context);
    }
    await this.record(context, CashReceiptEventKind[dto.kind]);
    return this.payments.view(context.tenantId, context.movement.id);
  }

  private async load(siteId: string, movementId: string) {
    const movement = await this.payments.movement(siteId, movementId);
    const { actor, register } = await this.registers.atRegister(
      siteId,
      movement.register_id,
    );
    // Cash movements without a customer have no receipt.
    if (!hasReceipt(movement.signing_state) || !movement.request_body) {
      throw refuse(
        'REGISTER_RECEIPT_NOT_AVAILABLE',
        'No receipt exists for this entry yet.',
      );
    }
    return {
      movement,
      register,
      tenantId: actor.tenantId,
      userId: actor.userId,
    };
  }

  private async render(
    context: {
      movement: CashMovement;
      register: { name: string; country: LegalEntityCountry };
      tenantId: string;
    },
    format: 'THERMAL' | 'A4',
    copy: boolean,
  ): Promise<Buffer> {
    const { movement, tenantId } = context;
    const snapshot = movement.request_body as ReceiptSnapshot;
    const endedAt = movement.ended_at ?? movement.started_at;
    const receipt = {
      number: movement.number,
      snapshot,
      endedAt,
      copy,
      format,
    };
    if (context.register.country === 'AT') {
      const signed = movement.response_body as AtSignedReceipt | null;
      return this.typst.render({
        tenantId,
        ...buildAtReceiptDocument(tenantId, {
          ...receipt,
          signed,
          qrCode: await qrPng(
            signed ? signed.qr_code_data : AT_SIGNATURE_FAILED_TEXT,
          ),
        }),
      });
    }
    const tse = movement.response_body as StoredTseTransaction | null;
    return this.typst.render({
      tenantId,
      ...buildRegisterReceiptDocument(tenantId, {
        ...receipt,
        registerName: context.register.name,
        tse,
        startedAt: movement.started_at,
        qrCode: await qrPng(tse?.qrCodeData),
      }),
    });
  }

  private async record(
    context: {
      movement: CashMovement;
      tenantId: string;
      userId: string;
    },
    kind: CashReceiptEventKind,
  ) {
    await this.prisma.cashReceiptEvent.create({
      data: {
        tenant_id: context.tenantId,
        site_id: context.movement.site_id,
        movement_id: context.movement.id,
        kind,
        user_id: context.userId,
        user_name: await this.actors.nameOf(context.tenantId, context.userId),
      },
    });
  }

  private async assertPrinted(context: {
    movement: CashMovement;
    tenantId: string;
  }) {
    const printed = await this.prisma.cashReceiptEvent.findFirst({
      where: {
        tenant_id: context.tenantId,
        movement_id: context.movement.id,
        kind: CashReceiptEventKind.PRINTED,
      },
      select: { id: true },
    });
    if (!printed) {
      throw refuse(
        'REGISTER_RECEIPT_NOT_AVAILABLE',
        'The receipt has not been printed.',
      );
    }
  }

  private async logPrinterFailure(
    context: { movement: CashMovement; tenantId: string },
    reason: string | undefined,
  ) {
    const now = new Date();
    await this.prisma.registerOutage.create({
      data: {
        tenant_id: context.tenantId,
        site_id: context.movement.site_id,
        register_id: context.movement.register_id,
        kind: RegisterOutageKind.PRINTER,
        started_at: now,
        ended_at: now,
        reason: reason || 'Printer not working',
      },
    });
  }

  /** To the billed customer's address only, with the A4 receipt attached. */
  private async email(context: {
    movement: CashMovement;
    register: { name: string; country: LegalEntityCountry };
    tenantId: string;
  }) {
    const line = await this.prisma.cashMovementLine.findFirst({
      where: {
        tenant_id: context.tenantId,
        movement_id: context.movement.id,
        invoice_id: { not: null },
      },
      select: {
        invoice: { select: { customer: { select: { email: true } } } },
      },
    });
    const to = line?.invoice?.customer.email;
    const config = readNotificationDeliveryConfig();
    const decision =
      to && isPlainEmailAddress(to)
        ? decideEmailDelivery({
            mode: config.mode,
            liveProvider: config.liveProvider,
            allowlist: config.allowlist,
            recipientEmail: to,
          })
        : null;
    if (
      !to ||
      !decision ||
      decision.action === 'suppress' ||
      !config.fromAddress
    ) {
      throw this.unavailable();
    }
    const snapshot = context.movement.request_body as ReceiptSnapshot;
    const attachment = await this.render(context, 'A4', false);
    SideEffectGuard.assertAllowed('EMAIL');
    try {
      await this.providers.resolve(decision.provider).send(
        {
          to,
          from: { email: config.fromAddress, name: snapshot.company.name },
          replyTo: null,
          subject: `Ihr Kassenbeleg ${context.movement.number} von ${snapshot.company.name}`,
          text: `Guten Tag,\n\nanbei erhalten Sie Ihren Kassenbeleg.\n\nFreundliche Grüße\n${snapshot.company.name}`,
          tags: ['register-receipt'],
          attachments: [
            {
              filename: `Kassenbeleg-${context.movement.number}.pdf`,
              contentType: 'application/pdf',
              content: attachment,
            },
          ],
        },
        {
          idempotencyKey: `register-receipt-${context.movement.id}`,
          signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        },
      );
    } catch (error) {
      this.logger.warn(
        `Register receipt e-mail failed: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
      throw this.unavailable();
    }
  }

  private unavailable() {
    return refuse(
      'REGISTER_RECEIPT_EMAIL_UNAVAILABLE',
      'The receipt cannot be sent by e-mail.',
    );
  }
}
