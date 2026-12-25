const NO_BLOCK = {
  active: false,
  origin: null,
  set_at: null,
  set_by_name: null,
  removed_at: null,
  removed_by_name: null,
  removal_reason: null,
  consent_event_id: null,
}

export const customerDefaults: Readonly<Record<string, unknown>> = {
  // Every customer page loads its advertising block (AUT-4333).
  '/api/customers/:id/advertising-block': { mail_stop: NO_BLOCK, privacy_objection: NO_BLOCK },

  // Every customer page asks whether a company uses e-invoicing; none does, so the card stays away (AUT-4292).
  '/api/customers/:id/e-invoice-recipient': { available: false, sellers: [], recipients: [] },

  // The customer dialog asks for duplicates before every create with a phone number or UID (AUT-2822).
  '/api/customers/duplicate-check': { data: [] },
}
