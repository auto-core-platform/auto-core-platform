import { useAuthSession } from '@/api/auth-session'

/** AUT-4404: country of the active company; empty without an active site, then the API picks it. */
export function useCompanyCountry(): string {
  return useAuthSession().data?.companyCountryIso ?? ''
}
