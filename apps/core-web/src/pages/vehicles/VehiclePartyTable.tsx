import type { Access } from '@/access/access'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createVehiclePartyEndAction } from '@/features/actions/customer-vehicle-page-actions'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { VehiclePartyResponse } from '@/api/vehicles'
import { useIsMobile } from '@/hooks/use-mobile'
import { formatIsoDateOnly } from '@/lib/format'
import { canEndVehicleParty, formatPartyCustomerName, formatVehiclePartyRole } from './vehicle-party-model'

type VehiclePartyTableProps = {
  parties: VehiclePartyResponse[]
  emptyText?: string
  /** Passed only when the caller may end parties; ended rows never get the action. */
  onEnd?: (partyId: string) => void
  endingPartyId?: string
  access: Access
}

export function VehiclePartyTable({ parties, emptyText, onEnd, endingPartyId, access }: VehiclePartyTableProps) {
  const { t } = useTranslation('vehicles')
  const isMobile = useIsMobile()
  const showActions = Boolean(onEnd)

  if (isMobile) {
    if (parties.length === 0) {
      return emptyText ? <p className='text-sm text-muted-foreground'>{emptyText}</p> : null
    }
    return (
      <ul className='divide-y rounded-md border'>
        {parties.map((party) => (
          <li
            key={party.id}
            className={`flex items-start justify-between gap-3 p-3 ${party.is_active ? '' : 'text-muted-foreground'}`}
          >
            <div className='min-w-0 space-y-1'>
              <p className='text-xs text-muted-foreground'>{formatVehiclePartyRole(party.role)}</p>
              <Link
                className='block break-words font-medium hover:underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center'
                to={`/customers/${party.customer.id}`}
              >
                {formatPartyCustomerName(party.customer)}
              </Link>
              <p className='text-sm text-muted-foreground'>
                {t('parties.validRange', {
                  from: formatIsoDateOnly(party.valid_from),
                  to: party.valid_to ? formatIsoDateOnly(party.valid_to) : t('parties.validOpen'),
                })}
              </p>
            </div>
            {showActions && onEnd && canEndVehicleParty(party) ? (
              <div className='shrink-0'>
                <RegistryActionButton
                  size='sm'
                  variant='outline'
                  disabled={endingPartyId === party.id}
                  action={createVehiclePartyEndAction(t)}
                  record={party}
                  runContext={{ onEnd }}
                  access={access}
                />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    )
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('parties.columns.role')}</TableHead>
          <TableHead>{t('parties.columns.customer')}</TableHead>
          <TableHead>{t('parties.columns.validity')}</TableHead>
          {showActions ? <TableHead className='text-right' /> : null}
        </TableRow>
      </TableHeader>
      <TableBody>
        {parties.length === 0 && emptyText ? (
          <TableRow>
            <TableCell colSpan={showActions ? 4 : 3} className='text-muted-foreground'>
              {emptyText}
            </TableCell>
          </TableRow>
        ) : null}
        {parties.map((party) => (
          <TableRow key={party.id} className={party.is_active ? undefined : 'text-muted-foreground'}>
            <TableCell>{formatVehiclePartyRole(party.role)}</TableCell>
            <TableCell>
              <Link
                className='font-medium hover:underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center'
                to={`/customers/${party.customer.id}`}
              >
                {formatPartyCustomerName(party.customer)}
              </Link>
            </TableCell>
            <TableCell>
              {t('parties.validRange', {
                from: formatIsoDateOnly(party.valid_from),
                to: party.valid_to ? formatIsoDateOnly(party.valid_to) : t('parties.validOpen'),
              })}
            </TableCell>
            {showActions ? (
              <TableCell className='text-right'>
                {onEnd && canEndVehicleParty(party) ? (
                  <RegistryActionButton
                    size='sm'
                    variant='outline'
                    disabled={endingPartyId === party.id}
                    action={createVehiclePartyEndAction(t)}
                    record={party}
                    runContext={{ onEnd }}
                    access={access}
                  />
                ) : null}
              </TableCell>
            ) : null}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
