import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { NoConsentReasonField } from './NoConsentReasonField'
import { PickerlContactHistory } from './PickerlContactHistory'
import { PickerlFollowUpFields } from './PickerlFollowUpFields'
import { useFollowUpDraft } from './pickerl-follow-up'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { CustomerContactHintBadges, type CustomerContactHint } from '@/components/customers/CustomerContactHintBadges'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { getErrorMessage } from '@/lib/error-utils'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { usePickerlContacts, useRecordPickerlContact, type RecordPickerlContactInput } from '@/api/vehicles'

type Channel = RecordPickerlContactInput['channel']
type Outcome = NonNullable<RecordPickerlContactInput['outcome']>
type NoConsentReason = NonNullable<RecordPickerlContactInput['no_consent_reason']>

const OUTCOME_NONE = 'NONE'
const CONTACT_BAN_REASON_ID = 'pickerl-contact-ban-reason'
const PHONE_CONSENT_TEXT_VERSION = 'pickerl-phone-v1'

function requiresConsentReason(channel: Channel, hasConsent: boolean): boolean {
  return channel === 'PHONE' && !hasConsent
}

/** What the form asks for and whether it may be saved; a contact ban (`banReason`) rules out all of it. */
function contactGate(p: {
  banReason: string | null
  channel: Channel
  phoneConsentAllowed: boolean
  grantConsent: boolean
  noConsentReason: NoConsentReason | ''
  isPending: boolean
}) {
  const allowed = !p.banReason
  const needsConsentReason = allowed && requiresConsentReason(p.channel, p.phoneConsentAllowed || p.grantConsent)
  return {
    needsConsentReason,
    offerGrant: allowed && !p.phoneConsentAllowed,
    canSubmit: allowed && !p.isPending && (!needsConsentReason || Boolean(p.noConsentReason)),
  }
}

function grantConsentFields(
  grant: boolean,
  wording: string,
  language: string,
): Pick<
  RecordPickerlContactInput,
  'grant_phone_consent' | 'phone_consent_text_version' | 'phone_consent_text_snapshot' | 'phone_consent_text_language'
> {
  if (!grant) return {}
  return {
    grant_phone_consent: true,
    phone_consent_text_version: PHONE_CONSENT_TEXT_VERSION,
    phone_consent_text_snapshot: wording,
    phone_consent_text_language: language.slice(0, 2),
  }
}

function GrantConsentField({
  visible,
  checked,
  onCheckedChange,
}: {
  visible: boolean
  checked: boolean
  onCheckedChange: (checked: boolean) => void
}) {
  const { t } = useTranslation('vehicles')
  const canRecordConsent = can(useAccess(), 'customer.consent.record')
  if (!visible || !canRecordConsent) return null
  return (
    <div className="flex items-start gap-3 rounded-md border border-border p-3">
      <Checkbox
        id="pickerl-contact-grant-consent"
        checked={checked}
        onCheckedChange={(value) => onCheckedChange(value === true)}
      />
      <div className="flex items-center gap-1 leading-none">
        <Label htmlFor="pickerl-contact-grant-consent" className="cursor-pointer">
          {t('pickerlDue.contactDialog.grantConsent')}
        </Label>
        <InfoHint label={t('pickerlDue.contactDialog.grantConsentInfoLabel')}>
          {t('pickerlDue.contactDialog.grantConsentWording')}
        </InfoHint>
      </div>
    </div>
  )
}

type RecordPickerlContactDialogProps = {
  vehicleId: string
  plate: string
  phoneConsentAllowed: boolean
  customerHint?: CustomerContactHint | null
  open: boolean
  /** A successful save closes the dialog and passes the chosen result along; cancelling passes none. */
  onOpenChange: (open: boolean, savedOutcome?: Outcome | typeof OUTCOME_NONE) => void
}

function RevokeConsentField({
  visible,
  checked,
  onCheckedChange,
}: {
  visible: boolean
  checked: boolean
  onCheckedChange: (value: boolean) => void
}) {
  const { t } = useTranslation('vehicles')
  if (!visible) {
    return null
  }
  return (
    <div className="flex items-start gap-3 rounded-md border border-border p-3">
      <Checkbox
        id="pickerl-contact-revoke-consent"
        checked={checked}
        onCheckedChange={(value) => onCheckedChange(value === true)}
      />
      <div className="space-y-1 leading-none">
        <Label htmlFor="pickerl-contact-revoke-consent" className="cursor-pointer">
          {t('pickerlDue.contactDialog.revokeConsent')}
        </Label>
        <p className="text-xs text-muted-foreground">
          {t('pickerlDue.contactDialog.revokeConsentHint')}
        </p>
      </div>
    </div>
  )
}

function contactChoiceFields(p: {
  outcome: Outcome | typeof OUTCOME_NONE
  needsConsentReason: boolean
  noConsentReason: NoConsentReason | ''
  revokeConsent: boolean
}) {
  return {
    outcome: p.outcome === OUTCOME_NONE ? undefined : p.outcome,
    no_consent_reason: p.needsConsentReason && p.noConsentReason ? p.noConsentReason : undefined,
    revoke_phone_consent: p.revokeConsent || undefined,
  }
}

function SaveButton({ pending, disabled, banReason }: { pending: boolean; disabled: boolean; banReason: string | null }) {
  const { t } = useTranslation('common')
  return (
    <div className="flex flex-col gap-1 sm:items-end">
      <Button
        type="submit"
        className="max-sm:min-h-11"
        disabled={disabled}
        aria-describedby={disabledReasonDescribedBy(CONTACT_BAN_REASON_ID, banReason)}
      >
        {pending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
        {pending ? t('documentSave.saving') : t('actions.save')}
      </Button>
      <DisabledReason id={CONTACT_BAN_REASON_ID} reason={banReason} />
    </div>
  )
}

export function RecordPickerlContactDialog({
  vehicleId,
  plate,
  phoneConsentAllowed,
  customerHint,
  open,
  onOpenChange,
}: RecordPickerlContactDialogProps) {
  const { t, i18n } = useTranslation(['vehicles', 'common'])
  const [channel, setChannel] = useState<Channel>('PHONE')
  const [outcome, setOutcome] = useState<Outcome | typeof OUTCOME_NONE>(OUTCOME_NONE)
  const [noConsentReason, setNoConsentReason] = useState<NoConsentReason | ''>('')
  const [revokeConsent, setRevokeConsent] = useState(false)
  const [grantConsent, setGrantConsent] = useState(false)
  const history = usePickerlContacts(vehicleId)
  const followUp = useFollowUpDraft(history.data)

  const recordMutation = useRecordPickerlContact()
  const banReason = customerHint?.do_not_contact ? t('vehicles:pickerlDue.contactDialog.contactBanned') : null
  const { needsConsentReason, offerGrant, canSubmit } = contactGate({
    banReason,
    channel,
    phoneConsentAllowed,
    grantConsent,
    noConsentReason,
    isPending: recordMutation.isPending,
  })

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canSubmit) return
    try {
      await recordMutation.mutateAsync({
        vehicleId,
        channel,
        ...contactChoiceFields({ outcome, needsConsentReason, noConsentReason, revokeConsent }),
        ...followUp.fields,
        ...grantConsentFields(
          grantConsent,
          t('vehicles:pickerlDue.contactDialog.grantConsentWording'),
          i18n.language,
        ),
      })
      toast.success(t('vehicles:pickerlDue.contactDialog.saveSuccess'))
      onOpenChange(false, outcome)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('vehicles:pickerlDue.contactDialog.saveError')))
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[440px]" aria-describedby={undefined}>
        {/* The form is the only child, so header and footer stay put and only the fields and the history scroll. */}
        <form onSubmit={(e) => void handleSubmit(e)}>
          <DialogHeader>
            <DialogTitle>{t('vehicles:pickerlDue.contactDialog.title')} · {plate}</DialogTitle>
          </DialogHeader>

          <div className="space-y-4">
            <CustomerContactHintBadges hint={customerHint} />
            <div className="space-y-2">
              <Label htmlFor="pickerl-contact-channel">
                {t('vehicles:pickerlDue.contactDialog.channel')}
              </Label>
              <Select value={channel} onValueChange={(v) => setChannel(v as Channel)}>
                <SelectTrigger id="pickerl-contact-channel" className="max-sm:min-h-11">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="PHONE">{t('vehicles:pickerlDue.contactDialog.channels.PHONE')}</SelectItem>
                  <SelectItem value="EMAIL">{t('vehicles:pickerlDue.contactDialog.channels.EMAIL')}</SelectItem>
                  <SelectItem value="SMS">{t('vehicles:pickerlDue.contactDialog.channels.SMS')}</SelectItem>
                  <SelectItem value="IN_PERSON">{t('vehicles:pickerlDue.contactDialog.channels.IN_PERSON')}</SelectItem>
                  <SelectItem value="POST">{t('vehicles:pickerlDue.contactDialog.channels.POST')}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="pickerl-contact-outcome">
                {t('vehicles:pickerlDue.contactDialog.outcome')}
              </Label>
              <Select
                value={outcome}
                onValueChange={(v) => setOutcome(v as Outcome | typeof OUTCOME_NONE)}
              >
                <SelectTrigger id="pickerl-contact-outcome" className="max-sm:min-h-11">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={OUTCOME_NONE}>
                    {t('vehicles:pickerlDue.contactDialog.outcomeNone')}
                  </SelectItem>
                  <SelectItem value="REACHED">
                    {t('vehicles:pickerlDue.contactDialog.outcomes.REACHED')}
                  </SelectItem>
                  <SelectItem value="NO_ANSWER">
                    {t('vehicles:pickerlDue.contactDialog.outcomes.NO_ANSWER')}
                  </SelectItem>
                  <SelectItem value="APPOINTMENT_BOOKED">
                    {t('vehicles:pickerlDue.contactDialog.outcomes.APPOINTMENT_BOOKED')}
                  </SelectItem>
                  <SelectItem value="DECLINED">
                    {t('vehicles:pickerlDue.contactDialog.outcomes.DECLINED')}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <PickerlFollowUpFields draft={followUp} />

            {needsConsentReason && (
              <NoConsentReasonField value={noConsentReason} onChange={setNoConsentReason} />
            )}

            <GrantConsentField
              visible={offerGrant}
              checked={grantConsent}
              onCheckedChange={setGrantConsent}
            />

            <RevokeConsentField
              visible={phoneConsentAllowed}
              checked={revokeConsent}
              onCheckedChange={setRevokeConsent}
            />

            <PickerlContactHistory history={history} />

          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              className="max-sm:min-h-11"
              onClick={() => onOpenChange(false)}
            >
              {t('common:actions.cancel')}
            </Button>
            <SaveButton pending={recordMutation.isPending} disabled={!canSubmit} banReason={banReason} />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
