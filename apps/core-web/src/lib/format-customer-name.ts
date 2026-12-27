/** Customer name fields as the REST DTOs (snake_case) and the board DTOs (camelCase) deliver them. */
export type CustomerNameParts = {
  type?: string | null
  company_name?: string | null
  companyName?: string | null
  first_name?: string | null
  firstName?: string | null
  last_name?: string | null
  lastName?: string | null
}

/** Contact person of a business customer: null for private customers, '' when the company names none. */
export function companyContactPerson(customer: CustomerNameParts | null | undefined): string | null {
  if (customer?.type !== 'COMPANY') return null
  const first = customer.first_name ?? customer.firstName ?? ''
  const last = customer.last_name ?? customer.lastName ?? ''
  return `${first} ${last}`.trim()
}

/** One customer name everywhere: company name for business customers, otherwise "Vorname Nachname". '' when unknown. */
export function formatCustomerName(customer: CustomerNameParts | null | undefined): string {
  if (!customer) return ''
  const company = customer.company_name ?? customer.companyName
  if (customer.type === 'COMPANY' && company) return company
  const first = customer.first_name ?? customer.firstName ?? ''
  const last = customer.last_name ?? customer.lastName ?? ''
  // A company without a contact person has empty names (AUT-2994): never show a blank where the company name is known.
  return `${first} ${last}`.trim() || (company ?? '')
}
