import { Injectable } from '@nestjs/common';
import { AT_WITHDRAWAL_TEXTS } from './withdrawal-text.at.js';

export type WithdrawalCountry = 'AT' | 'DE';

/** The texts of one language. Every paragraph is copied from the official annex, never written here. */
export type WithdrawalTexts = {
  /** Mandatory pre-contract information (§ 4 FAGG, Art. 246a EGBGB). */
  information: readonly string[];
  /** The official withdrawal instruction. */
  instruction: readonly string[];
  /** The official model withdrawal form. */
  modelForm: readonly string[];
  /** The voluntary request to start before the period ends. */
  earlyStartConsent: string;
};

export type WithdrawalTextBundle = {
  /** A new wording ships under a new version. */
  version: string;
  de: WithdrawalTexts;
  en?: WithdrawalTexts;
};

/**
 * Where the texts of a distance contract come from (AUT-4239). Without a bundle for a country, remote orders of
 * private customers stay blocked as since AUT-3885.
 */
export abstract class WithdrawalTextSource {
  abstract find(country: WithdrawalCountry): WithdrawalTextBundle | null;
}

// DE is missing until the official wording of the EGBGB annex is pasted in verbatim.
const BUNDLES: Partial<Record<WithdrawalCountry, WithdrawalTextBundle>> = {
  AT: AT_WITHDRAWAL_TEXTS,
};

@Injectable()
export class CodeWithdrawalTextSource extends WithdrawalTextSource {
  find(country: WithdrawalCountry): WithdrawalTextBundle | null {
    return BUNDLES[country] ?? null;
  }
}
