import { UnprocessableEntityException } from '@nestjs/common';

/** Country code and check digits, then up to 30 characters, optionally written in groups. */
const IBAN_CANDIDATE = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}/gi;

/** ISO 13616 check digits, so ordinary text such as a part number is not refused. */
function isIban(candidate: string): boolean {
  const compact = candidate.replaceAll(' ', '').toUpperCase();
  const rearranged = `${compact.slice(4)}${compact.slice(0, 4)}`;
  let remainder = 0;
  for (const char of rearranged) {
    const value = parseInt(char, 36);
    remainder = (remainder * (value > 9 ? 100 : 10) + value) % 97;
  }
  return remainder === 1;
}

/** The candidate may run into the next word, so every shorter cut at a word end is checked too. */
function startsWithIban(candidate: string): boolean {
  const words = candidate.split(' ');
  return words.some((_, index) => {
    const cut = words.slice(0, index + 1).join('');
    return cut.length >= 15 && isIban(cut);
  });
}

export function containsIban(text: string): boolean {
  return (text.match(IBAN_CANDIDATE) ?? []).some(startsWithIban);
}

/** The contract and the database hold no bank account number, also not in free text. */
export function assertNoAccountNumber(
  values: Array<string | null | undefined>,
): void {
  if (values.some((value) => value && containsIban(value))) {
    throw new UnprocessableEntityException({
      code: 'PURCHASE_CONTRACT_ACCOUNT_NUMBER',
      message: 'Do not enter a bank account number.',
    });
  }
}
