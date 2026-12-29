import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'

import { useAccess } from '@/access/use-access'
import { can } from '@/access/access'
import { useSignatureOptions, type SignatureInput, type SignatureOptions } from '@/api/estimate-signature'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { TabletRadioRow, preselectedTablet } from '@/components/workshop/EstimateSignatureDialogs'

type Mode = SignatureInput['channel']

/** Why the autosign channel cannot be used right now; `undefined` when it can. */
export function autosignBlockedReason(
  mode: Mode,
  options: SignatureOptions,
  tabletId: string | null,
  t: TFunction<'workshop'>,
  remoteBlocked = false,
): string | undefined {
  if (mode !== 'TABLET' && remoteBlocked) return t('estimateSignature.reasons.remoteOnly')
  if (options.connection === 'PAUSED') return t('estimateSignature.reasons.paused')
  if (mode === 'TABLET') {
    if (options.tablets.every((tablet) => !tablet.active)) return t('estimateSignature.reasons.noTablet')
    return tabletId ? undefined : t('estimateSignature.tablet.noneChosen')
  }
  if (mode === 'LINK_EMAIL' && !options.customerHasEmail) return t('estimateSignature.reasons.noEmail')
  return undefined
}

/** The autosign options of the version being sent; only for a member who may request signatures. */
export function useEstimateAutosignOptions(versionId: string, enabled: boolean) {
  const access = useAccess()
  const query = useSignatureOptions(versionId, enabled && can(access, 'workshop.estimate.signature.request'))
  const options = query.data && query.data.connection !== 'NONE' ? query.data : null
  const [chosen, setChosen] = useState<string | null | undefined>(undefined)
  const tabletId = chosen === undefined ? preselectedTablet(options) : chosen
  return { options, tabletId, setTabletId: setChosen }
}

/** The tablet list of the dialog: the site default is preselected, an inactive tablet cannot be chosen. */
export function AutosignTabletList({
  options,
  value,
  disabled,
  onChange,
}: {
  options: SignatureOptions
  value: string | null
  disabled: boolean
  onChange: (id: string) => void
}) {
  const { t } = useTranslation('workshop')
  if (options.tablets.length === 0) return null
  return (
    <fieldset className='space-y-1' data-testid='send-tablet-list'>
      <legend className='mb-1 text-sm font-medium'>{t('estimateSignature.send.tabletLegend')}</legend>
      {options.tablets.map((tablet) => (
        <TabletRadioRow
          key={tablet.id}
          tablet={tablet}
          name='send-signature-tablet'
          checked={value === tablet.id}
          disabled={disabled}
          onChange={() => onChange(tablet.id)}
        />
      ))}
    </fieldset>
  )
}

/** One autosign send button with its reason line directly under it (once per button, only while it is disabled). */
export function AutosignSendButton({
  mode,
  label,
  options,
  tabletId,
  busy,
  remoteBlocked,
  onSend,
}: {
  mode: Mode
  label: string
  options: SignatureOptions
  tabletId: string | null
  busy: boolean
  /** No signing link for a customer who was never in the shop (AUT-3885). */
  remoteBlocked?: boolean
  onSend: (signature: SignatureInput) => void
}) {
  const { t } = useTranslation('workshop')
  const reason = autosignBlockedReason(mode, options, tabletId, t, remoteBlocked)
  const reasonId = `send-autosign-reason-${mode}`
  return (
    <div className='flex min-w-0 max-w-full flex-col gap-1'>
      <Button
        variant='outline'
        className='min-h-11 max-sm:h-auto max-sm:whitespace-normal'
        disabled={busy || reason !== undefined}
        aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
        onClick={() => onSend(mode === 'TABLET' && tabletId ? { channel: mode, clientId: tabletId } : { channel: mode })}
      >
        {label}
      </Button>
      <DisabledReason id={reasonId} reason={reason} />
    </div>
  )
}

type AutosignState = ReturnType<typeof useEstimateAutosignOptions>

/** The tablet choice in the body of the send dialog; nothing without an autosign connection. */
export function AutosignTabletChoice({ autosign, disabled }: { autosign: AutosignState; disabled: boolean }) {
  if (!autosign.options) return null
  return <AutosignTabletList options={autosign.options} value={autosign.tabletId} disabled={disabled} onChange={autosign.setTabletId} />
}

const AUTOSIGN_MODES = ['TABLET', 'LINK_EMAIL', 'LINK_HANDOUT'] as const

/** The three autosign send buttons of the dialog footer. */
export function AutosignSendButtons({
  autosign,
  busy,
  remoteBlocked,
  onSend,
}: {
  autosign: AutosignState
  busy: boolean
  remoteBlocked?: boolean
  onSend: (signature: SignatureInput) => void
}) {
  const { t } = useTranslation('workshop')
  const { options, tabletId } = autosign
  if (!options) return null
  return (
    <>
      {AUTOSIGN_MODES.map((mode) => (
    <AutosignSendButton
      key={mode}
      mode={mode}
      label={t(`estimateSend.autosign.${mode}`)}
      options={options}
      tabletId={tabletId}
      busy={busy}
      remoteBlocked={remoteBlocked}
      onSend={onSend}
    />
      ))}
    </>
  )
}
