import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** Secondary contact card fields (AUT-2837): behind "Mehr" below lg, always shown on desktop. Stays mounted. */
export function ContactCardMoreSection({ id, expanded, children }: { id: string; expanded: boolean; children: ReactNode }) {
  return (
    <div id={id} className={cn('space-y-4', !expanded && 'max-lg:hidden')}>
      {children}
    </div>
  )
}

export function ContactCardMoreToggle({ controls, expanded, onToggle }: { controls: string[]; expanded: boolean; onToggle: () => void }) {
  const { t } = useTranslation('customers')
  return (
    <Button
      type='button'
      variant='outline'
      className='min-h-11 w-full lg:hidden'
      data-action-exempt='ui-state'
      aria-expanded={expanded}
      aria-controls={controls.join(' ')}
      onClick={onToggle}
    >
      {t(expanded ? 'detail.contactLess' : 'detail.contactMore')}
      <ChevronDown className={cn('ml-2 h-4 w-4', expanded && 'rotate-180')} aria-hidden />
    </Button>
  )
}
