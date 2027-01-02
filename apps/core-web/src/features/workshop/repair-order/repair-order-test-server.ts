import type { RepairOrderDraft, RepairOrderState } from '@/api/workshop-repair-order'

export const draft = (over: Partial<RepairOrderDraft> = {}): RepairOrderDraft => ({
  contentSha256: 'a'.repeat(64),
  customer: {
    name: 'Alex Muster',
    address_street: 'Testweg 1',
    address_zip: '1010',
    address_city: 'Wien',
    phone: null,
    email: null,
    preferred_language: 'de',
  },
  payer: null,
  vehicle: { make: 'VW', model: 'Golf', plate: 'W-TEST 1', vin: 'VINSYNTH', mileage: 88000 },
  reportedIssue: 'Geräusch vorne',
  tasks: [{ id: 'task-1', title: 'Bremsen prüfen' }],
  linesTotalGrossCents: null,
  approvalLimitCents: null,
  wishedDateDefault: null,
  terms: null,
  ...over,
})

export const repairOrderState = (over: Partial<RepairOrderState> = {}): RepairOrderState => ({
  requirement: 'REMIND',
  isInternal: false,
  needed: true,
  blocksWorkStart: false,
  signed: false,
  approvedEstimate: false,
  waiver: null,
  documents: [],
  unsignedTaskIds: [],
  draft: draft(),
  ...over,
})
