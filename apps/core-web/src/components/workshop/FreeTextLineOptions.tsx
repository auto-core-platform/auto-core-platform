import { useTranslation } from 'react-i18next'
import { CommandGroup, CommandItem } from '@/components/ui/command'
import type { WorkshopLineItemType } from '@/api/types'

export const FREE_TEXT_LINE_TYPES: WorkshopLineItemType[] = ['LABOR', 'PART', 'FEE']

interface FreeTextLineOptionsProps {
  text: string
  onSelect: (type: WorkshopLineItemType) => void
}

/** Adds the typed search text as a line without catalogue or stock reference. */
export function FreeTextLineOptions({ text, onSelect }: FreeTextLineOptionsProps) {
  const { t } = useTranslation('workshop')
  return (
    <CommandGroup heading={t('taskLineEditor.freeTextGroup')} data-testid='free-text-line-options'>
      {FREE_TEXT_LINE_TYPES.map((type) => (
        <CommandItem
          key={type}
          value={`free-text-${type}`}
          className='min-h-11'
          onSelect={() => onSelect(type)}
        >
          <span className='min-w-0 truncate text-xs'>
            {t(`taskLineEditor.addFreeText.${type}`, { text })}
          </span>
        </CommandItem>
      ))}
    </CommandGroup>
  )
}
