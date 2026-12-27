/** Apart from customer-consent.ts so that customers.ts can use it without pulling that module into the startup bundle. */
export const consentPreferencesKey = (customerId: string) => ['customer-consent', 'preferences', customerId] as const
