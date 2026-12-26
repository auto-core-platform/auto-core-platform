import { useTranslation } from 'react-i18next'

import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

/** Whether the file's UVP includes VAT; gross is the default. */
export function RrpBasisSelect({
  id,
  isNet,
  onChange,
}: {
  id: string
  isNet: boolean
  onChange: (isNet: boolean) => void
}) {
  const { t } = useTranslation('settings')
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Label htmlFor={id} className="font-normal">
        {t('dataImport.mapping.options.rrpBasis')}
      </Label>
      <Select value={isNet ? 'net' : 'gross'} onValueChange={(value) => onChange(value === 'net')}>
        <SelectTrigger id={id} className="min-h-11 w-44">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="gross">{t('dataImport.mapping.options.rrpGross')}</SelectItem>
          <SelectItem value="net">{t('dataImport.mapping.options.rrpNet')}</SelectItem>
        </SelectContent>
      </Select>
    </div>
  )
}
