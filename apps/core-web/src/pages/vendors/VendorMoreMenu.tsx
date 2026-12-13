import { useMemo } from 'react'
import { MoreHorizontal, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { executeEntityAction } from '@/features/actions/entity-action'
import { createVendorListActions } from '@/features/actions/purchasing-vendor-actions'

/** "…" menu of the vendor detail: delete, reachable without a right click (AUT-1850). Blocked with its reason when documents link to the vendor. */
export function VendorMoreMenu({
  vendorId,
  vendorName,
  linkedRecordsCount,
  onDelete,
}: {
  vendorId: string
  vendorName: string
  linkedRecordsCount: number
  onDelete: (vendorId: string) => void | Promise<void>
}) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const { remove } = useMemo(() => createVendorListActions(t), [t])
  if (!remove.isAllowed(access)) return null
  const record = { id: vendorId, name: vendorName, linked_records_count: linkedRecordsCount }
  const canDelete = remove.isEnabled(record)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant='outline'
          size='icon'
          className='size-9 max-sm:size-11'
          aria-label={t('vendors.detail.moreActions')}
          data-testid='vendor-more-menu'
        >
          <MoreHorizontal aria-hidden='true' />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align='end' className='max-w-72'>
        <DropdownMenuItem
          data-action-id={remove.id}
          disabled={!canDelete}
          className='min-h-11 text-destructive focus:text-destructive'
          onSelect={() => executeEntityAction(remove, record, { onDelete })}
        >
          <Trash2 aria-hidden='true' />
          {remove.label}
        </DropdownMenuItem>
        {!canDelete && (
          <DropdownMenuLabel data-testid='vendor-delete-blocked-reason' className='whitespace-normal font-normal text-muted-foreground'>
            {t('vendors.detail.deleteBlockedReason', { count: linkedRecordsCount })}
          </DropdownMenuLabel>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
