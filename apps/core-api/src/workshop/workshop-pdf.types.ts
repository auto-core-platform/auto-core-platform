import type {
  Prisma,
  WorkshopOrderPriority,
  WorkshopOrderPurpose,
} from '@prisma/client';
import type { WorkshopCheckInEvidenceSnapshot } from './workshop-check-in-evidence-snapshot.js';
import type { WorkshopCheckInPdfEmbeddedMedia } from './workshop-pdf-check-in.assets.js';

export type WorkshopCheckInForPdf = {
  id: string;
  content_sha256: string;
  pdf_sha256: string | null;
  snapshot: WorkshopCheckInEvidenceSnapshot;
  embedded: WorkshopCheckInPdfEmbeddedMedia;
  /** Time zone of the site, for the signature time. */
  time_zone?: string;
};

/**
 * Typed shape of a WorkshopOrder with relations, as loaded for PDF rendering.
 * Mirrors the Prisma `include` used in WorkshopPdfService.generateNow().
 */
export type WorkshopOrderForPdf = {
  id: string;
  order_number: string;
  status: string;
  purpose: WorkshopOrderPurpose;
  odometer: number | null;
  fuel_level: number | null;
  reported_issue: string | null;
  workshop_note: string | null;
  key_tag?: string | null;
  priority?: WorkshopOrderPriority | null;
  scheduled_start_at?: Date | null;
  scheduled_end_at?: Date | null;
  pickup_promised_at?: Date | null;
  mechanic?: { name: string } | null;
  /** Set only when the company prints the service advisor (AUT-4906). */
  service_advisor_name?: string | null;
  bay?: { name: string } | null;
  /** Time zone of the site, for appointment and pickup times. */
  time_zone?: string;
  customer: {
    type: string;
    first_name: string;
    last_name: string;
    company_name: string | null;
    phone: string | null;
    email: string | null;
    address_zip: string | null;
    address_city: string | null;
    preferred_language: 'de' | 'en' | null;
  } | null;
  vehicle: {
    make: string;
    model: string;
    year: number;
    vin: string | null;
    plate: string | null;
  };
  tasks: Array<{
    title: string;
    customer_declined_at?: Date | null;
    mechanic_notes: string | null;
    /** Own assignment of the task; it goes before the one of the order. */
    mechanic?: { name: string } | null;
    bay?: { name: string } | null;
    line_items: Array<{
      type: string;
      item_no: string | null;
      description: string;
      quantity: Prisma.Decimal | string | number;
    }>;
  }>;
  check_in?: WorkshopCheckInForPdf | null;
};
