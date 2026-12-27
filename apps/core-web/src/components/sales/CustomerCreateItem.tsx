import { Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { CommandItem } from '@/components/ui/command'

export const CREATE_CUSTOMER_VALUE = 'create-customer'

/** Whether the picker may offer the quick create. */
export function useCanCreateCustomer(offered: boolean): boolean {
  const access = useAccess()
  return offered && can(access, 'customer.create')
}

export function CustomerCreateItem({ name, onSelect }: { name: string; onSelect: () => void }) {
  const { t } = useTranslation('customers')
  return (
    <CommandItem value={CREATE_CUSTOMER_VALUE} onSelect={onSelect} className="min-h-11" data-action-id="customer.create">
      <Plus aria-hidden="true" className="mr-2 h-4 w-4 shrink-0" />
      <span className="min-w-0 break-words">{t('search.create', { name })}</span>
    </CommandItem>
  )
}
