import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useAccess } from '@/access/use-access'
import type { CommunicationPreferencesResponse, ConsentTexts } from '@/api/customer-consent'
import { ConsentErrorState } from '@/components/customers/ConsentErrorState'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { canManagePrivacyTemplates } from '@/features/actions/action-role-predicates'
import { translateEnumWithGenericFallback } from '@/lib/i18n'
import { MARKETING_PURPOSES } from './customer-consent-parts'
import { blockedChannels, GRANT_CHANNELS, pairKey, type ConsentText, type GrantContact } from './consent-grant-model'
import { useConsentGrant } from './use-consent-grant'

type ConsentGrantDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  customerId: string
  contact: GrantContact
  preferences: CommunicationPreferencesResponse | undefined
  onGranted?: () => void
}

const channelLabel = (channel: string) => translateEnumWithGenericFallback('consentChannel', channel)
const purposeLabel = (purpose: string) => translateEnumWithGenericFallback('consentPurpose', purpose)

function GrantGrid({
  texts,
  contact,
  selected,
  onToggle,
}: {
  texts: readonly ConsentText[]
  contact: GrantContact
  selected: ReadonlySet<string>
  onToggle: (key: string) => void
}) {
  const { t } = useTranslation('customers')
  useTranslation('enums')
  const withText = new Set(texts.map((text) => pairKey(text.purpose, text.channel)))
  const blocked = blockedChannels(contact)
  const closed = new Set<string>([...blocked.email, ...blocked.phone])

  return (
    <table className='w-full table-fixed border-collapse text-sm' data-testid='consent-grant-grid'>
      <thead>
        <tr className='border-b border-border text-xs text-muted-foreground'>
          <th scope='col' className='w-2/5 py-2 pr-2 text-left font-medium'>
            {t('consent.purpose')}
          </th>
          {GRANT_CHANNELS.map((channel) => (
            <th key={channel} scope='col' className='break-words px-1 py-2 text-center font-medium'>
              {channelLabel(channel)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {Array.from(MARKETING_PURPOSES).map((purpose) => (
          <tr key={purpose} className='border-b border-border last:border-0'>
            <th scope='row' className='break-words hyphens-auto pr-2 text-left font-medium'>
              {purposeLabel(purpose)}
            </th>
            {GRANT_CHANNELS.map((channel) => {
              const key = pairKey(purpose, channel)
              const disabled = closed.has(channel) || !withText.has(key)
              return (
                <td key={channel} className='text-center'>
                  <Label htmlFor={`grant-${key}`} className='flex min-h-11 min-w-11 items-center justify-center'>
                    <Checkbox
                      id={`grant-${key}`}
                      aria-label={`${purposeLabel(purpose)} · ${channelLabel(channel)}`}
                      checked={!disabled && selected.has(key)}
                      disabled={disabled}
                      onCheckedChange={() => onToggle(key)}
                    />
                  </Label>
                </td>
              )
            })}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** Why cells are locked: the missing address or number, and pairs the template has no wording for. */
function LockedNotes({ texts, contact }: { texts: readonly ConsentText[]; contact: GrantContact }) {
  const { t } = useTranslation('customers')
  useTranslation('enums')
  const blocked = blockedChannels(contact)
  const names = (channels: readonly string[]) => channels.map(channelLabel).join(', ')
  const incomplete = texts.length < MARKETING_PURPOSES.size * GRANT_CHANNELS.length

  return (
    <div className='space-y-1 text-xs text-muted-foreground' data-testid='consent-grant-locked'>
      {blocked.email.length > 0 ? <p>{t('consent.lockedNoEmail', { channels: names(blocked.email) })}</p> : null}
      {blocked.phone.length > 0 ? <p>{t('consent.lockedNoPhone', { channels: names(blocked.phone) })}</p> : null}
      {incomplete ? <p>{t('consent.lockedNoText')}</p> : null}
    </div>
  )
}

function SelectedTexts({ chosen, version }: { chosen: readonly ConsentText[]; version: string | null }) {
  const { t } = useTranslation('customers')
  useTranslation('enums')
  if (chosen.length === 0) return null

  return (
    <section className='space-y-2 rounded-md border border-border p-3' data-testid='consent-grant-texts'>
      <h3 className='text-sm font-medium'>{t('consent.textWithVersion', { version })}</h3>
      {chosen.map((text) => (
        <div key={pairKey(text.purpose, text.channel)}>
          <p className='text-xs text-muted-foreground'>
            {purposeLabel(text.purpose)} · {channelLabel(text.channel)}
          </p>
          <p className='break-words text-sm'>{text.text}</p>
        </div>
      ))}
    </section>
  )
}

/** No published template: says so and, for those who may, leads to the settings page that publishes one. */
function MissingTemplate() {
  const { t } = useTranslation('customers')
  const access = useAccess()

  return (
    <div className='space-y-1 text-sm' data-testid='consent-grant-no-template'>
      <p>{t('consent.noTemplate')}</p>
      {canManagePrivacyTemplates(access) ? (
        <Link to='/settings/autosign' className='inline-flex min-h-11 items-center font-medium text-primary underline'>
          {t('consent.openTemplateSettings')}
        </Link>
      ) : null}
    </div>
  )
}

function useConfirmReason(data: ConsentTexts | undefined, chosenCount: number): string | null {
  const { t } = useTranslation('customers')
  if (!data) return t('consent.textsNotLoaded')
  if (!data.templateVersionId) return t('consent.noTemplateShort')
  return chosenCount === 0 ? t('consent.grantNoneSelected') : null
}

export function ConsentGrantDialog({ open, onOpenChange, customerId, contact, preferences, onGranted }: ConsentGrantDialogProps) {
  const { t } = useTranslation('customers')
  const grant = useConsentGrant({ customerId, contact, preferences, open, onDone: () => onOpenChange(false), onGranted })
  const { data, isError, error, refetch } = grant.texts
  const reason = useConfirmReason(data, grant.chosen.length)

  const body = () => {
    if (isError) return <ConsentErrorState error={error} onRetry={() => void refetch()} />
    if (!data) return <Skeleton className='h-32 w-full' />
    if (!data.templateVersionId) return <MissingTemplate />
    return (
      <div className='space-y-3'>
        <GrantGrid texts={data.texts} contact={contact} selected={grant.selected} onToggle={grant.toggle} />
        <LockedNotes texts={data.texts} contact={contact} />
        <SelectedTexts chosen={grant.chosen} version={data.textVersion} />
      </div>
    )
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : grant.close())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('consent.grantDialogTitle')}</DialogTitle>
        </DialogHeader>
        <div className='dialog-body min-h-0 flex-1 overflow-y-auto'>{body()}</div>
        <DialogFooter className='items-end sm:items-end'>
          <Button type='button' variant='outline' onClick={grant.close}>
            {t('consent.cancel')}
          </Button>
          <div className='flex flex-col items-end gap-1'>
            <Button
              type='button'
              disabled={grant.pending || reason !== null}
              aria-describedby={disabledReasonDescribedBy('consent-grant-confirm-reason', reason)}
              onClick={() => void grant.submit()}
            >
              {t('consent.confirmGrant')}
            </Button>
            <DisabledReason id='consent-grant-confirm-reason' reason={reason} />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
