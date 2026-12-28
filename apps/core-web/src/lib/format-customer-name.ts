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

const companyOf = (customer: CustomerNameParts) => customer.company_name ?? customer.companyName

function personName(customer: CustomerNameParts): string {
  const first = customer.first_name ?? customer.firstName ?? ''
  const last = customer.last_name ?? customer.lastName ?? ''
  return `${first} ${last}`.trim()
}

/** One customer name everywhere: company name for business customers, otherwise "Vorname Nachname". '' when unknown. */
export function formatCustomerName(customer: CustomerNameParts | null | undefined): string {
  if (!customer) return ''
  const company = companyOf(customer)
  if (customer.type === 'COMPANY' && company) return company
  // A company without a contact person has empty names (AUT-2994): never show a blank where the company name is known.
  return personName(customer) || (company ?? '')
}

/** The contact person to show besides a company name; '' for private customers and when there is none. */
export function customerContactName(customer: CustomerNameParts | null | undefined): string {
  if (!customer) return ''
  const company = companyOf(customer)
  if (customer.type !== 'COMPANY' || !company) return ''
  const person = personName(customer)
  return person === company ? '' : person
}

/** "Firma (Ansprechperson)": where staff have to check that they picked the right company. */
export function formatCustomerNameWithContact(customer: CustomerNameParts | null | undefined): string {
  const contact = customerContactName(customer)
  const name = formatCustomerName(customer)
  return contact ? `${name} (${contact})` : name
}

/** Like `customerContactName`, but null for private customers, so a company without a contact person ('') can be named. */
export function companyContactPerson(customer: CustomerNameParts | null | undefined): string | null {
  if (!customer || customer.type !== 'COMPANY' || !companyOf(customer)) return null
  return customerContactName(customer)
}
