import type {
  TyreConstruction,
  TyreMeasurementSource,
  TyreSeason,
  TyreVehicleWeightClass,
  TyreWeightClassSource,
  TyreWheelPosition,
  TyreWinterMarking,
} from '@prisma/client';
import type { DisplayLanguage } from '../../common/i18n/display-language.js';
import type { TyreEvaluation } from '../../tyre-measurement/tyre-evaluation.js';
import type {
  WorkshopEstimateSnapshot,
  WorkshopEstimateTyreReportSnapshot,
} from '../workshop-estimate-snapshot.js';
import {
  approvedSnapshot,
  estimateTaskChoices,
} from '../workshop-estimate-selection.js';
import {
  netUnitPrice,
  hidesLineDiscount,
} from '../workshop-estimate-lines.helpers.js';

export type PublicTyreWheelView = {
  position: TyreWheelPosition;
  tread_inner_mm: number | null;
  tread_middle_mm: number;
  tread_outer_mm: number | null;
  brand: string | null;
  model: string | null;
  size: string | null;
  dot: string | null;
  season: TyreSeason;
  construction: TyreConstruction;
  winter_marking: TyreWinterMarking;
  evaluation: TyreEvaluation;
  has_photo: boolean;
};

export type PublicTyreReportView = {
  measured_at: string;
  country: string;
  weight_class: TyreVehicleWeightClass;
  weight_class_source: TyreWeightClassSource;
  source: TyreMeasurementSource;
  worst_status: TyreEvaluation['status'];
  wheels: PublicTyreWheelView[];
};

/**
 * What the public approval page shows. It is an allowlist over the frozen snapshot: the seller's bank details,
 * the customer's email and phone, the branding and the internal ids are never copied into the response
 * (ADR-0025 §7: the response projection is the estimate document fields only).
 */
export type PublicEstimateView = {
  document: {
    /** AUT-3884: the customer's preferred language, frozen at send. The page starts in it. */
    language: DisplayLanguage;
    estimate_number: string;
    version: number;
    issued_at: string;
    valid_from: string;
    valid_until: string;
    validity_days: number;
    free_of_charge: boolean;
    price_display: WorkshopEstimateSnapshot['document']['price_display'];
  };
  seller: {
    name: string;
    address_street: string | null;
    address_zip: string | null;
    address_city: string | null;
    country_iso: string;
    vat_id: string | null;
    tax_number: string | null;
    /** AUT-3882: shown after the approval, to call the workshop. */
    phone: string | null;
  };
  customer: {
    type: string;
    company_name: string | null;
    first_name: string;
    last_name: string;
    address_street: string | null;
    address_zip: string | null;
    address_city: string | null;
    address_country: string | null;
    vat_id: string | null;
  };
  vehicle: {
    make: string;
    model: string;
    plate: string | null;
    vin: string | null;
    year: number | null;
  };
  order: {
    order_number: string;
    odometer: number | null;
  };
  /** AUT-3886: the tasks of the estimate; optional ones can be declined one by one. */
  tasks: Array<{ key: string; title: string; mandatory: boolean }>;
  lines: Array<{
    /** AUT-3886: the task the line belongs to; absent on the surcharge line. */
    task_key?: string;
    type: string;
    item_no: string;
    description: string;
    quantity: string;
    unit_price: string;
    /** AUT-4354: absent without a discount and for customers who do not get it shown. */
    discount_percent?: string;
    /** AUT-3889: the discount as an amount in the display basis of the estimate. */
    discount_amount?: string;
    /** AUT-4352: absent unless the line is a fixed price. */
    is_fixed_price?: boolean;
    /** AUT-4775: absent unless the line is given away. */
    is_free_of_charge?: boolean;
    tax_rate: string;
    net: string;
    tax: string;
    gross: string;
  }>;
  totals: WorkshopEstimateSnapshot['totals'];
  legal: WorkshopEstimateSnapshot['legal'];
  /** English translation of `legal`; null for versions sent before it existed. */
  legal_en: WorkshopEstimateSnapshot['legal'] | null;
  tyre_report: PublicTyreReportView | null;
};

function projectTyreReport(
  report: WorkshopEstimateTyreReportSnapshot | null | undefined,
): PublicTyreReportView | null {
  if (!report) {
    return null;
  }
  return {
    measured_at: report.measured_at,
    country: report.country,
    weight_class: report.weight_class,
    weight_class_source: report.weight_class_source,
    source: report.source,
    worst_status: report.worst_status,
    wheels: report.wheels.map((wheel) => ({
      position: wheel.position,
      tread_inner_mm: wheel.tread_inner_mm,
      tread_middle_mm: wheel.tread_middle_mm,
      tread_outer_mm: wheel.tread_outer_mm,
      brand: wheel.brand,
      model: wheel.model,
      size: wheel.size,
      dot: wheel.dot,
      season: wheel.season,
      construction: wheel.construction,
      winter_marking: wheel.winter_marking,
      evaluation: wheel.evaluation,
      has_photo: Boolean(wheel.photo),
    })),
  };
}

function publicLinePrice(
  line: WorkshopEstimateSnapshot['lines'][number],
  hidePartsDiscount: boolean | undefined,
  grossDisplay: boolean,
) {
  if (hidesLineDiscount(line, hidePartsDiscount)) {
    return { unit_price: netUnitPrice(line) };
  }
  const amount = grossDisplay ? line.discount_gross : line.discount_net;
  return {
    unit_price: line.unit_price,
    ...(line.discount_percent
      ? { discount_percent: line.discount_percent }
      : {}),
    ...(amount ? { discount_amount: amount } : {}),
  };
}

function taskKeyOf(
  snapshot: WorkshopEstimateSnapshot,
  taskId: string | undefined,
) {
  const choice = estimateTaskChoices(snapshot).find(
    (task) => task.task_id === taskId,
  );
  return choice ? { task_key: choice.key } : {};
}

export function projectPublicEstimate(
  snapshot: WorkshopEstimateSnapshot,
): PublicEstimateView {
  const {
    document,
    seller,
    customer,
    vehicle,
    order,
    lines,
    totals,
    legal,
    tyre_report,
  } = snapshot;
  return {
    document: {
      language: snapshot.document_locale === 'en' ? 'en' : 'de',
      estimate_number: document.estimate_number,
      version: document.version,
      issued_at: document.issued_at,
      valid_from: document.valid_from,
      valid_until: document.valid_until,
      validity_days: document.validity_days,
      free_of_charge: document.free_of_charge,
      price_display: document.price_display,
    },
    seller: {
      name: seller.name,
      address_street: seller.address_street ?? null,
      address_zip: seller.address_zip ?? null,
      address_city: seller.address_city ?? null,
      country_iso: seller.country_iso,
      vat_id: seller.vat_id ?? null,
      tax_number: seller.tax_number ?? null,
      phone: seller.phone ?? null,
    },
    customer: {
      type: customer.type,
      company_name: customer.company_name ?? null,
      first_name: customer.first_name,
      last_name: customer.last_name,
      address_street: customer.address_street ?? null,
      address_zip: customer.address_zip ?? null,
      address_city: customer.address_city ?? null,
      address_country: customer.address_country ?? null,
      vat_id: customer.vat_id ?? null,
    },
    vehicle: {
      make: vehicle.make,
      model: vehicle.model,
      plate: vehicle.plate,
      vin: vehicle.vin,
      year: vehicle.year,
    },
    order: {
      order_number: order.order_number,
      odometer: order.odometer,
    },
    tasks: estimateTaskChoices(snapshot).map(({ key, title, mandatory }) => ({
      key,
      title,
      mandatory,
    })),
    lines: lines.map((line) => ({
      ...taskKeyOf(snapshot, line.task_id),
      type: line.type,
      item_no: line.item_no,
      description: line.description,
      quantity: line.quantity,
      ...publicLinePrice(
        line,
        snapshot.hide_parts_discount,
        document.price_display === 'GROSS',
      ),
      ...(line.is_fixed_price ? { is_fixed_price: true } : {}),
      ...(line.is_free_of_charge ? { is_free_of_charge: true } : {}),
      tax_rate: line.tax_rate,
      net: line.net,
      tax: line.tax,
      gross: line.gross,
    })),
    totals,
    legal,
    legal_en: snapshot.legal_en ?? null,
    tyre_report: projectTyreReport(tyre_report),
  };
}

/**
 * AUT-3886: the estimate as the customer sees it with tasks declined. The task lines stay, so the page can show
 * what was left out; the surcharge line and the totals are those of the remaining tasks.
 */
export function projectPublicSelection(
  snapshot: WorkshopEstimateSnapshot,
  declinedTaskIds: readonly string[],
): Pick<PublicEstimateView, 'lines' | 'totals'> {
  const sent = projectPublicEstimate(snapshot);
  if (declinedTaskIds.length === 0) {
    return { lines: sent.lines, totals: sent.totals };
  }
  const selected = projectPublicEstimate(
    approvedSnapshot(snapshot, declinedTaskIds),
  );
  return {
    lines: [
      ...sent.lines.filter((line) => line.task_key),
      ...selected.lines.filter((line) => !line.task_key),
    ],
    totals: selected.totals,
  };
}
