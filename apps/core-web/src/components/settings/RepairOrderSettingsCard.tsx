import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useUpdateLegalEntity, type LegalEntityRecord } from '@/api/site-admin'
import { useApproveRepairOrderTerms, useRepairOrderTerms, type RepairOrderTerms } from '@/api/workshop-repair-order'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDate } from '@/lib/format'
import { SettingsSubsectionHeading } from './SettingsSectionHeading'

const REQUIREMENTS = ['OFF', 'REMIND', 'REQUIRED'] as const

type Props = { entity: LegalEntityRecord; onSaved: (entity: LegalEntityRecord) => void }

function RequirementChoice({ entity, onSaved }: Props) {
  const { t } = useTranslation('settings')
  const update = useUpdateLegalEntity()
  const mayChange = can(useAccess(), 'legal_entity.update')

  const save = async (repairOrderRequirement: (typeof REQUIREMENTS)[number]) => {
    try {
      onSaved(await update.mutateAsync({ id: entity.id, repairOrderRequirement }))
      toast.success(t('legalEntities.repairOrder.saved'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('legalEntities.repairOrder.saveFailed')))
    }
  }

  return (
    <fieldset disabled={!mayChange || update.isPending}>
      <legend className="text-sm font-medium">{t('legalEntities.repairOrder.requirement')}</legend>
      {REQUIREMENTS.map((value) => (
        <label key={value} className="flex min-h-11 items-center gap-3 text-sm">
          <input
            type="radio"
            name={`repair-order-requirement-${entity.id}`}
            className="size-5 shrink-0"
            checked={entity.repair_order_requirement === value}
            onChange={() => void save(value)}
          />
          {t(`legalEntities.repairOrder.requirements.${value}`)}
        </label>
      ))}
    </fieldset>
  )
}

function TermsText({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Textarea id={id} rows={10} maxLength={20000} value={value} onChange={(event) => onChange(event.target.value)} />
    </div>
  )
}

function TermsEditor({ entityId, current }: { entityId: string; current: RepairOrderTerms | null }) {
  const { t } = useTranslation('settings')
  const approve = useApproveRepairOrderTerms(entityId)
  const mayApprove = can(useAccess(), 'legal_entity.update')
  const [bodyDe, setBodyDe] = useState(current?.bodyDe ?? '')
  const [bodyEn, setBodyEn] = useState(current?.bodyEn ?? '')

  async function submit(event: FormEvent) {
    event.preventDefault()
    try {
      await approve.mutateAsync({ bodyDe, bodyEn })
      toast.success(t('legalEntities.repairOrder.termsSaved'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('legalEntities.repairOrder.saveFailed')))
    }
  }

  return (
    <form className="space-y-4" onSubmit={submit} noValidate>
      <p className="text-sm text-muted-foreground">
        {current
          ? t('legalEntities.repairOrder.approved', { version: current.version, date: formatDate(current.approvedAt) })
          : t('legalEntities.repairOrder.none')}
      </p>
      <fieldset className="space-y-4" disabled={!mayApprove}>
        <TermsText id="repair-order-terms-de" label={t('legalEntities.repairOrder.bodyDe')} value={bodyDe} onChange={setBodyDe} />
        <TermsText id="repair-order-terms-en" label={t('legalEntities.repairOrder.bodyEn')} value={bodyEn} onChange={setBodyEn} />
      </fieldset>
      {mayApprove ? (
        <Button type="submit" className="min-h-11" disabled={approve.isPending}>
          {t('legalEntities.repairOrder.approve')}
        </Button>
      ) : null}
    </form>
  )
}

/** AUT-4909: whether a signed repair order is asked for, and the company's own terms printed on it. */
export function RepairOrderSettingsCard({ entity, onSaved }: Props) {
  const { t } = useTranslation('settings')
  const terms = useRepairOrderTerms(entity.id)

  return (
    <section
      className="space-y-4 rounded-lg border bg-card p-4 shadow-sm sm:p-6"
      aria-labelledby="repair-order-settings-heading"
    >
      <div className="flex items-center gap-2">
        <SettingsSubsectionHeading id="repair-order-settings-heading" title={t('legalEntities.repairOrder.title')} />
        <InfoHint label={t('legalEntities.repairOrder.infoLabel')}>{t('legalEntities.repairOrder.info')}</InfoHint>
      </div>
      <p className="text-sm">{t('legalEntities.repairOrder.noLegalText')}</p>
      <RequirementChoice entity={entity} onSaved={onSaved} />
      {terms.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {t('legalEntities.repairOrder.loadFailed')}
        </p>
      ) : terms.data ? (
        <TermsEditor key={entity.id} entityId={entity.id} current={terms.data.current} />
      ) : null}
    </section>
  )
}
