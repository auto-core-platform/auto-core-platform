import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { can } from '@/access/access'
import { Button } from '@/components/ui/button'
import { useActionAccess } from '@/features/actions/use-action-access'
import { getSettingsSectionPath } from '@/pages/settings-page-tabs'

/** Way from the supervision page to the rules, for the roles that may change them. */
export function AgentRulesLink() {
  const { t } = useTranslation('agent')
  const access = useActionAccess()
  if (!can(access, 'agent.policy.read')) return null
  return (
    <Button variant="outline" className="max-sm:min-h-11" asChild>
      <Link to={getSettingsSectionPath('assistant')}>{t('header.rulesLink')}</Link>
    </Button>
  )
}
