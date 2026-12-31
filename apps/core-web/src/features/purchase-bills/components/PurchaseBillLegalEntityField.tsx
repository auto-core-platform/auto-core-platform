import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useLegalEntities } from '@/api/site-admin'
import { useAuthSession } from '@/api/auth-session'
import { useMySites } from '@/api/sites'
import { useAssignPurchaseInvoiceLegalEntity } from '@/api/usePurchaseInvoices'
import { i18n } from '@/lib/i18n'
import { getErrorMessage } from '@/lib/error-utils'
import { pickLegalEntity, setLegalEntityChoice, useLegalEntityChoice } from '../legal-entity-choice'

function LegalEntitySelect({
  value,
  onChange,
  disabled,
  minEntities = 2,
  referenceEntityId,
}: {
  value: string
  onChange: (legalEntityId: string) => void
  disabled?: boolean
  /** The bill's VAT rates follow this entity's country (AUT-2883): only entities of that country are offered. */
  referenceEntityId: string
  /** A bill without entity needs the select with a single active entity too: the server may have left it open. */
  minEntities?: number
}) {
  const { t } = useTranslation('finance')
  const { data: legalEntities = [] } = useLegalEntities()
  const country = legalEntities.find((entity) => entity.id === referenceEntityId)?.country_iso
  const active = legalEntities.filter((entity) => entity.is_active !== false && (!country || entity.country_iso === country))
  if (active.length < minEntities) return null
  return (
    <div className="space-y-2 max-w-md">
      <Label htmlFor="purchase-bill-legal-entity">{t('purchaseBills.form.legalEntity')}</Label>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id="purchase-bill-legal-entity" className="max-md:min-h-11">
          <SelectValue placeholder={t(value ? 'purchaseBills.form.legalEntityNone' : 'purchaseBills.form.legalEntityChoose')} />
        </SelectTrigger>
        <SelectContent>
          {active.map((entity) => (
            <SelectItem key={entity.id} value={entity.id}>
              {entity.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

function useActiveSiteEntityId(): string {
  const activeSiteId = useAuthSession().data?.activeSiteId
  const { data: sites = [] } = useMySites()
  return sites.find((site) => site.id === activeSiteId)?.legalEntityId ?? ''
}

/** Legal entity of a new bill (AUT-2882): preset from the active site, shown only with several entities. */
export function PurchaseBillLegalEntityField() {
  const choice = useLegalEntityChoice()
  const siteEntityId = useActiveSiteEntityId()
  useEffect(() => {
    if (!choice && siteEntityId) setLegalEntityChoice(siteEntityId)
  }, [choice, siteEntityId])
  return (
    <LegalEntitySelect value={choice} onChange={(next) => pickLegalEntity(next, siteEntityId)} referenceEntityId={siteEntityId} />
  )
}

/** Legal entity of a saved bill, also after posting: saves at once (AUT-2882). */
export function PurchaseBillLegalEntityAssign({
  invoiceId,
  legalEntityId,
  locked = false,
}: {
  invoiceId: string
  legalEntityId: string | null
  /** The e-invoice names the company; only a bill without one may still get it (AUT-4302). */
  locked?: boolean
}) {
  const { t } = useTranslation('finance')
  const assign = useAssignPurchaseInvoiceLegalEntity()
  const siteEntityId = useActiveSiteEntityId()
  return (
    <LegalEntitySelect
      value={legalEntityId ?? ''}
      minEntities={legalEntityId ? 2 : 1}
      referenceEntityId={legalEntityId ?? siteEntityId}
      disabled={assign.isPending || (locked && legalEntityId !== null)}
      onChange={(next) =>
        assign.mutate(
          { id: invoiceId, legalEntityId: next },
          {
            onSuccess: () => toast.success(t('purchaseBills.form.legalEntitySaved')),
            onError: (error) => toast.error(getErrorMessage(error, i18n.t('common:apiErrors.purchaseInvoices.assignLegalEntityFailed'))),
          },
        )
      }
    />
  )
}
