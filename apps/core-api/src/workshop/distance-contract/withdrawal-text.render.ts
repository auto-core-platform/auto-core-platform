import { createHash } from 'node:crypto';
import type { InvoiceSnapshotV2Seller } from '../../invoices/invoice-snapshot-v2.js';
import type {
  WithdrawalTexts,
  WithdrawalTextSource,
} from './withdrawal-text.source.js';

/** The texts with the workshop's data filled in, as the customer sees them and as the evidence keeps them. */
export type RenderedWithdrawalTexts = {
  version: string;
  sha256: string;
  de: WithdrawalTexts;
  en: WithdrawalTexts | null;
};

type Slots = Record<string, string>;

const SLOT = /\{\{(\w+)\}\}/g;

/** Null when the seller lacks an address or an e-mail: the customer must be able to reach the workshop. */
function slotsOf(seller: InvoiceSnapshotV2Seller): Slots | null {
  const required = [
    seller.name,
    seller.address_street,
    seller.address_zip,
    seller.address_city,
    seller.email,
  ];
  if (required.some((value) => !value?.trim())) {
    return null;
  }
  const street = [seller.address_street, seller.address_line2]
    .filter((part) => part?.trim())
    .join(', ');
  return {
    traderName: seller.name,
    traderAddress: `${street}, ${seller.address_zip} ${seller.address_city}`,
    traderEmail: seller.email ?? '',
    traderPhone: seller.phone?.trim() ?? '',
  };
}

/** Null when a section is empty or a slot has no value: an incomplete instruction is never shown. */
function fill(texts: WithdrawalTexts, slots: Slots): WithdrawalTexts | null {
  let complete = true;
  const one = (text: string): string => {
    const filled = text.replace(SLOT, (_match, name: string) => {
      const value = slots[name];
      complete &&= !!value;
      return value ?? '';
    });
    complete &&= !!filled.trim();
    return filled;
  };
  const section = (paragraphs: readonly string[]): string[] => {
    complete &&= paragraphs.length > 0;
    return paragraphs.map(one);
  };
  const filled = {
    information: section(texts.information),
    instruction: section(texts.instruction),
    modelForm: section(texts.modelForm),
    earlyStartConsent: one(texts.earlyStartConsent),
  };
  return complete ? filled : null;
}

export function renderWithdrawalTexts(
  source: WithdrawalTextSource,
  seller: InvoiceSnapshotV2Seller,
): RenderedWithdrawalTexts | null {
  const bundle = source.find(seller.country_iso);
  const slots = slotsOf(seller);
  if (!bundle || !slots) {
    return null;
  }
  const de = fill(bundle.de, slots);
  const en = bundle.en ? fill(bundle.en, slots) : null;
  if (!de || (bundle.en && !en)) {
    return null;
  }
  const content = { version: bundle.version, de, en };
  return {
    ...content,
    sha256: createHash('sha256')
      .update(JSON.stringify(content), 'utf8')
      .digest('hex'),
  };
}
