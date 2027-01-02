import { Injectable } from '@nestjs/common';
import { AT_WITHDRAWAL_TEXTS } from './withdrawal-text.at.js';
import { DE_WITHDRAWAL_TEXTS } from './withdrawal-text.de.js';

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
 * private customers stay blocked as since AUT-3885. The production source answers only for countries that are
 * switched on; contracts concluded while a country was on keep their withdrawal right after it is switched off.
 */
export abstract class WithdrawalTextSource {
  abstract find(country: WithdrawalCountry): WithdrawalTextBundle | null;
}

const BUNDLES: Record<WithdrawalCountry, WithdrawalTextBundle> = {
  AT: AT_WITHDRAWAL_TEXTS,
  DE: DE_WITHDRAWAL_TEXTS,
};

/** Comma-separated countries, e.g. `AT,DE`. Unset means off everywhere: no lawyer has approved the texts yet. */
export const DISTANCE_CONTRACT_COUNTRIES_FLAG = 'DISTANCE_CONTRACT_COUNTRIES';

function isSwitchedOn(country: WithdrawalCountry): boolean {
  return (process.env[DISTANCE_CONTRACT_COUNTRIES_FLAG] ?? '')
    .split(',')
    .some((entry) => entry.trim().toUpperCase() === country);
}

@Injectable()
export class CodeWithdrawalTextSource extends WithdrawalTextSource {
  find(country: WithdrawalCountry): WithdrawalTextBundle | null {
    return isSwitchedOn(country) ? BUNDLES[country] : null;
  }
}
