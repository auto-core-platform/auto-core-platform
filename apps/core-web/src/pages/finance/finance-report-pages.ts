// One lazy chunk for both finance lists (AUT-3330). A separate chunk for the recapitulative statement splits modules
// of the startup bundle into two more files, which the startup budget does not allow.
export { default as CashBookPage } from './CashBookPage'
export { default as PaymentJournalPage } from './PaymentJournalPage'
export { default as RecapitulativeStatementPage } from './RecapitulativeStatementPage'
