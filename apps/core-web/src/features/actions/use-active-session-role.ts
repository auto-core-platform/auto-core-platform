import { useAuthSession } from '@/api/auth-session'

/** The active tenant role of the session (`/api/auth/me`), the role the page registry actions are gated on. */
export function useActiveSessionRole(): string | undefined {
  return useAuthSession()?.data?.activeRole
}
