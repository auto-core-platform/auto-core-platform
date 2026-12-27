/** One row of the old payer list (AUT-4697), shared by the page specs. */
const person = (id: string, first_name: string, last_name: string) => ({ id, type: 'PRIVATE', first_name, last_name, company_name: null })

export const OLD_PAYER_ROW = {
  party_id: 'party-old-1',
  vehicle_id: 'veh-old-1',
  make: 'Audi',
  model: 'A4 Avant',
  plate: 'W-7741UA',
  role: 'BILL_TO',
  payer: person('cust-old', 'Elisabeth', 'Wagner'),
  payer_since: '2021-03-01',
  owner: person('cust-new', 'Anna', 'Alpin'),
  owner_since: '2024-06-15',
}
