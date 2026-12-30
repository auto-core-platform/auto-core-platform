/** Columns {@link customerNameWithContact} reads. */
export type CustomerNameSource = {
  type?: string | null;
  first_name: string;
  last_name: string;
  company_name: string | null;
};

/**
 * A business customer as "Firma (Ansprechperson)", without a contact person as "Firma"; everyone else by the
 * person name (AUT-3687, AUT-4177). Never empty while a company name is known.
 */
export function customerNameWithContact(customer: CustomerNameSource): string {
  const person = `${customer.first_name} ${customer.last_name}`.trim();
  const company = customer.company_name?.trim() ?? '';
  if (customer.type !== 'COMPANY' || !company) {
    return person || company;
  }
  return person && person !== company ? `${company} (${person})` : company;
}
