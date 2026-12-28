import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle } from 'lucide-react'

import type { WorkshopEstimateVersionSummary } from '@/api/workshop-estimates'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { sentChangeText } from '@/features/workshop/sent-estimate-change'

/** AUT-3878: warns that the sent version is outdated. Renders nothing while the order still matches it. */
export function EstimateSentChangeAlert({
  version,
  children,
}: {
  version: WorkshopEstimateVersionSummary | null
  children?: ReactNode
}) {
  const { t } = useTranslation('workshop')
  const text = version ? sentChangeText(t, version) : null
  if (!text) return null
  return (
    <Alert className='border-warning text-warning [&>svg]:text-warning' data-testid='estimate-sent-change'>
      <AlertTriangle className='h-4 w-4' />
      <AlertDescription>
        <p className='font-medium'>{text}</p>
        {children}
      </AlertDescription>
    </Alert>
  )
}
