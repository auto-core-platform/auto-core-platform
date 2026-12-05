import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  SCANNER_MODULES,
  useUpdateScannerIntegration,
  type ScannerIntegration,
  type ScannerModuleId,
} from '@/api/scanner-integrations'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'

type ScannerModulesSectionProps = { integration: ScannerIntegration }

/** Module toggles. Every module is off until an admin turns it on. */
export function ScannerModulesSection({ integration }: ScannerModulesSectionProps) {
  const { t } = useTranslation('settings')
  const update = useUpdateScannerIntegration()
  const disabled = integration.status === 'REVOKED' || update.isPending

  const save = async (payload: { enabledModules?: ScannerModuleId[]; anonymousReads?: boolean }) => {
    try {
      await update.mutateAsync({ id: integration.id, payload })
    } catch (error) {
      toast.error(getErrorMessage(error, t('scanner.toast.updateFailed')))
    }
  }

  const toggleModule = (module: ScannerModuleId, checked: boolean) =>
    save({
      enabledModules: checked
        ? [...integration.enabledModules, module]
        : integration.enabledModules.filter((enabled) => enabled !== module),
    })

  return (
    <fieldset className='grid gap-1 sm:grid-cols-2'>
      <legend className='sr-only'>{t('scanner.sections.modules')}</legend>
      {SCANNER_MODULES.map((module) => {
        const id = `scanner-${integration.id}-${module}`
        return (
          <div key={module} className='flex min-h-11 items-center gap-3'>
            <Checkbox
              id={id}
              checked={integration.enabledModules.includes(module)}
              disabled={disabled}
              onCheckedChange={(checked) => void toggleModule(module, checked === true)}
            />
            <Label htmlFor={id} className='flex min-h-11 flex-1 items-center'>{t(`scanner.modules.${module}`)}</Label>
          </div>
        )
      })}
      <div className='flex min-h-11 items-center gap-3 sm:col-span-2'>
        <Checkbox
          id={`scanner-${integration.id}-anonymous`}
          checked={integration.anonymousReads}
          disabled={disabled}
          onCheckedChange={(checked) => void save({ anonymousReads: checked === true })}
        />
        <Label htmlFor={`scanner-${integration.id}-anonymous`} className='flex min-h-11 flex-1 items-center'>
          {t('scanner.anonymousReads')}
        </Label>
      </div>
    </fieldset>
  )
}
