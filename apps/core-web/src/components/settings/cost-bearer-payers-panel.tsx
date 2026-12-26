import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  useCostBearerPayers,
  useDeleteCostBearerPayer,
  useUpsertCostBearerPayer,
  type UpsertCostBearerPayerPayload,
} from '@/api/useCostBearerPayers'
import { usePartsPriceGroups } from '@/api/parts-pricing'
import { useBrands } from '@/api/brands'
import { useLegalEntities } from '@/api/site-admin'
import { BrandCombobox } from '@/components/BrandCombobox'
import { BillToCustomerPicker } from '@/components/customers/BillToCustomerPicker'
import { SettingsSectionHeading } from '@/components/settings/SettingsSectionHeading'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'

type PayerBearer = UpsertCostBearerPayerPayload['cost_bearer']
const PAYER_BEARERS: PayerBearer[] = ['WARRANTY', 'GOODWILL']

type PayerDraft = {
  bearer: PayerBearer
  brandId: number | undefined
  /** NO_COMPANY = every company (AUT-4587). */
  companyId: string
  payer: { id: string; name: string } | null
  partsGroupId: string
}

const NO_GROUP = 'none'
const NO_COMPANY = 'all'

function PayerAddForm() {
  const { t } = useTranslation(['settings', 'enums'])
  const upsert = useUpsertCostBearerPayer()
  const [draft, setDraft] = useState<PayerDraft>({
    bearer: 'WARRANTY',
    brandId: undefined,
    companyId: NO_COMPANY,
    payer: null,
    partsGroupId: NO_GROUP,
  })
  const { data: companies = [] } = useLegalEntities()
  const { data: partsGroups = [] } = usePartsPriceGroups()

  const save = async () => {
    if (!draft.payer) return
    try {
      await upsert.mutateAsync({
        cost_bearer: draft.bearer,
        brand_id: draft.brandId ?? null,
        legal_entity_id: draft.companyId === NO_COMPANY ? null : draft.companyId,
        payer_customer_id: draft.payer.id,
        ...(draft.partsGroupId === NO_GROUP ? {} : { parts_price_group_id: draft.partsGroupId }),
      })
      toast.success(t('settings:finance.splitInvoicing.payers.saved'))
      setDraft((prev) => ({ ...prev, brandId: undefined, companyId: NO_COMPANY, payer: null, partsGroupId: NO_GROUP }))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('settings:finance.splitInvoicing.payers.saveFailed')))
    }
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="grid gap-2">
        <Label htmlFor="payer-bearer">{t('settings:finance.splitInvoicing.payers.bearer')}</Label>
        <Select value={draft.bearer} onValueChange={(v) => setDraft((prev) => ({ ...prev, bearer: v as PayerBearer }))}>
          <SelectTrigger id="payer-bearer" className="min-h-11 sm:min-h-9">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PAYER_BEARERS.map((bearer) => (
              <SelectItem key={bearer} value={bearer}>
                {t(`enums:costBearer.${bearer}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-2">
        <Label>{t('settings:finance.splitInvoicing.payers.brand')}</Label>
        <BrandCombobox
          value={draft.brandId}
          onChange={(brandId) => setDraft((prev) => ({ ...prev, brandId }))}
          placeholder={t('settings:finance.splitInvoicing.payers.allBrands')}
        />
        {draft.brandId !== undefined ? (
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 justify-start sm:min-h-9"
            onClick={() => setDraft((prev) => ({ ...prev, brandId: undefined }))}
          >
            {t('settings:finance.splitInvoicing.payers.allBrands')}
          </Button>
        ) : null}
      </div>
      {companies.length > 1 ? (
        <div className="grid gap-2 sm:col-span-2">
          <Label htmlFor="payer-company">{t('settings:finance.splitInvoicing.payers.company')}</Label>
          <Select value={draft.companyId} onValueChange={(companyId) => setDraft((prev) => ({ ...prev, companyId }))}>
            <SelectTrigger id="payer-company" className="min-h-11 sm:min-h-9">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_COMPANY}>{t('settings:finance.splitInvoicing.payers.allCompanies')}</SelectItem>
              {companies.map((company) => (
                <SelectItem key={company.id} value={company.id}>
                  {company.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      <div className="grid gap-2 sm:col-span-2">
        <Label>{t('settings:finance.splitInvoicing.payers.payer')}</Label>
        <BillToCustomerPicker
          value={draft.payer}
          onChange={(payer) => setDraft((prev) => ({ ...prev, payer }))}
          testId="cost-bearer-payer-picker"
          labels={{
            none: t('settings:finance.splitInvoicing.payers.payerNone'),
            search: t('settings:finance.splitInvoicing.payers.payerSearch'),
            loading: t('settings:finance.splitInvoicing.payers.payerLoading'),
            empty: t('settings:finance.splitInvoicing.payers.payerEmpty'),
            clear: t('settings:finance.splitInvoicing.payers.payerClear'),
            ariaLabel: t('settings:finance.splitInvoicing.payers.payerAria'),
          }}
        />
      </div>
      {partsGroups.length > 0 ? (
        <div className="grid gap-2 sm:col-span-2">
          <Label htmlFor="payer-parts-group">{t('settings:finance.splitInvoicing.payers.partsGroup')}</Label>
          <Select value={draft.partsGroupId} onValueChange={(partsGroupId) => setDraft((prev) => ({ ...prev, partsGroupId }))}>
            <SelectTrigger id="payer-parts-group" className="min-h-11 sm:min-h-9">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_GROUP}>{t('settings:finance.splitInvoicing.payers.partsGroupKeep')}</SelectItem>
              {partsGroups.map((group) => (
                <SelectItem key={group.id} value={group.id}>{`${group.code} · ${group.name}`}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      <div className="sm:col-span-2">
        <Button type="button" className="min-h-11 sm:min-h-9" disabled={!draft.payer || upsert.isPending} onClick={() => void save()}>
          {t('settings:finance.splitInvoicing.payers.add')}
        </Button>
      </div>
    </div>
  )
}

function PayerList() {
  const { t } = useTranslation(['settings', 'enums'])
  const { data: payers = [], isLoading } = useCostBearerPayers(true)
  // Deactivated brands keep their payer rules, so the name lookup must include them.
  const { data: brands } = useBrands({ includeInactive: true })
  const remove = useDeleteCostBearerPayer()
  const { data: partsGroups = [] } = usePartsPriceGroups()
  const { data: companies = [] } = useLegalEntities()
  const companyName = (companyId: string | null) => {
    const name = companies.find((company) => company.id === companyId)?.name
    return name ? ` · ${name}` : ''
  }
  const partsGroupCode = (groupId: string | null | undefined) => {
    const code = partsGroups.find((group) => group.id === groupId)?.code
    return code ? ` · ${code}` : ''
  }

  const brandName = (brandId: number | null) =>
    brandId === null
      ? t('settings:finance.splitInvoicing.payers.allBrands')
      : (brands?.find((brand) => brand.id === brandId)?.name ?? String(brandId))

  const removePayer = async (id: string) => {
    try {
      await remove.mutateAsync(id)
      toast.success(t('settings:finance.splitInvoicing.payers.removed'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('settings:finance.splitInvoicing.payers.removeFailed')))
    }
  }

  if (!isLoading && payers.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('settings:finance.splitInvoicing.payers.empty')}</p>
  }

  return (
    <ul className="divide-y rounded-md border" data-testid="cost-bearer-payer-list">
      {payers.map((payer) => (
        <li key={payer.id} className="flex items-center justify-between gap-2 p-3 text-sm">
          <span className="min-w-0 truncate">
            {t(`enums:costBearer.${payer.cost_bearer}`)} · {brandName(payer.brand_id)}
            {companyName(payer.legal_entity_id)} · {payer.payer_name ?? payer.payer_customer_id}
            {partsGroupCode(payer.parts_price_group_id)}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="min-h-11 min-w-11 shrink-0 sm:min-h-9 sm:min-w-9"
            aria-label={t('settings:finance.splitInvoicing.payers.remove')}
            disabled={remove.isPending}
            onClick={() => void removePayer(payer.id)}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </li>
      ))}
    </ul>
  )
}

/** AUT-640: who is billed for warranty and goodwill lines, per make or for all makes. */
export function CostBearerPayersPanel() {
  const { t } = useTranslation('settings')
  return (
    <div className="space-y-4" data-testid="cost-bearer-payers-panel">
      <div className="flex items-center gap-1">
        <SettingsSectionHeading title={t('finance.splitInvoicing.payers.title')} />
        <InfoHint label={t('finance.splitInvoicing.payers.title')}>{t('finance.splitInvoicing.payers.info')}</InfoHint>
      </div>
      <PayerList />
      <PayerAddForm />
    </div>
  )
}
