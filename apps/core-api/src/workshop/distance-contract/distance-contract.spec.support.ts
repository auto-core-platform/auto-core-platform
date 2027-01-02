import type { InvoiceSnapshotV2Seller } from '../../invoices/invoice-snapshot-v2.js';
import {
  WithdrawalTextSource,
  type WithdrawalCountry,
  type WithdrawalTextBundle,
  type WithdrawalTexts,
} from './withdrawal-text.source.js';

// Deliberately fake wording: the official texts are not part of the repository yet.
export const FAKE_DE_TEXTS: WithdrawalTexts = {
  information: ['FAKE information paragraph by {{traderName}}'],
  instruction: ['FAKE instruction paragraph {{traderAddress}} {{traderEmail}}'],
  modelForm: ['FAKE model form paragraph for {{traderName}}'],
  earlyStartConsent: 'FAKE early start request to {{traderName}}',
};

export const FAKE_EN_TEXTS: WithdrawalTexts = {
  information: ['FAKE english information paragraph {{traderName}}'],
  instruction: ['FAKE english instruction paragraph {{traderEmail}}'],
  modelForm: ['FAKE english model form paragraph'],
  earlyStartConsent: 'FAKE english early start request',
};

export const FAKE_BUNDLE: WithdrawalTextBundle = {
  version: 'fake-v1',
  de: FAKE_DE_TEXTS,
  en: FAKE_EN_TEXTS,
};

export class FakeWithdrawalTextSource extends WithdrawalTextSource {
  constructor(private readonly bundle: WithdrawalTextBundle = FAKE_BUNDLE) {
    super();
  }

  find(_country: WithdrawalCountry): WithdrawalTextBundle | null {
    return this.bundle;
  }
}

export function fakeSeller(
  overrides: Partial<InvoiceSnapshotV2Seller> = {},
): InvoiceSnapshotV2Seller {
  return {
    name: 'Werkstatt Muster GmbH',
    address_street: 'Werkstattgasse 1',
    address_line2: null,
    address_zip: '8010',
    address_city: 'Graz',
    country_iso: 'AT',
    email: 'werkstatt@example.at',
    phone: '+43 316 000000',
    ...overrides,
  } as InvoiceSnapshotV2Seller;
}
