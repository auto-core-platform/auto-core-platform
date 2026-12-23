/** AUT-4368: the reason of a 0 % line is printed with the line on the invoice. */
export function descriptionWithTaxReason(
  description: string,
  taxReason: string | null | undefined,
): string {
  return taxReason ? `${description} (0 %: ${taxReason})` : description;
}
