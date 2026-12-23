import { useTranslation } from 'react-i18next'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

export type DraftOrder = { id: string; order_number: string }

const NEW_ORDER = 'new'

/** Offers the vendor's open drafts as target (AUT-2781); renders nothing when there is none. */
export function ShortageDraftPicker({ drafts, value, onChange, id }: { drafts: DraftOrder[]; value: string; onChange: (id: string) => void; id: string }) {
  const { t } = useTranslation('finance')
  if (drafts.length === 0) return null
  return (
    <div className="grid gap-1 max-sm:w-full">
      <Label htmlFor={id}>{t('shortages.draftLabel')}</Label>
      <Select value={value || NEW_ORDER} onValueChange={(next) => onChange(next === NEW_ORDER ? '' : next)}>
        <SelectTrigger id={id} className="w-full sm:w-64 max-sm:min-h-11">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NEW_ORDER}>{t('shortages.draftNew')}</SelectItem>
          {drafts.map((draft) => (
            <SelectItem key={draft.id} value={draft.id}>
              {t('shortages.draftAppend', { orderNumber: draft.order_number })}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
