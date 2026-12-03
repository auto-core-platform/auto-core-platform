import { fetchWithAuth } from '@/api/client'
import { LandingDemoAuthSessionError } from '@/auth/landing-demo-auth-session-error'
import { getErrorMessage } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'

export async function warmLandingDemoAuthSession(): Promise<void> {
  const response = await fetchWithAuth('/api/auth/me')

  if (!response.ok) {
    const payload = (await response.json().catch(() => undefined)) as
      | { code?: string }
      | undefined
    throw new LandingDemoAuthSessionError(
      getErrorMessage(
        { status: response.status, data: payload },
        i18n.t('common:apiErrors.auth.sessionFetchFailed'),
      ),
      payload?.code,
    )
  }
}
