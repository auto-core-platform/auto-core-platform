import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { type CashRegisterRecord, useSiteCashRegisters } from '@/api/cash-registers'
import { useAdminSites } from '@/api/site-admin'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { CashLimitsCard } from '@/components/settings/cash-limits'
import { CashRegisterUsersDialog } from '@/components/settings/cash-register-users-dialog'
import { CreateCashRegisterDialog } from '@/components/settings/create-cash-register-dialog'
import { SettingsTabLoadingState } from '@/components/settings/settings-tab-shared'
import { Badge } from '@/components/ui/badge'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'

function RegisterRow({ siteId, register, canManage }: { siteId: string; register: CashRegisterRecord; canManage: boolean }) {
  const { t } = useTranslation('settings')
  return (
    <li className="space-y-2 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto break-words font-medium">{register.name}</h3>
        <Badge variant="secondary">{t(`cashRegisters.state.${register.state}`)}</Badge>
        <Badge variant="outline">{t(`cashRegisters.env.${register.env}`)}</Badge>
      </div>
      <p className="text-xs text-muted-foreground">
        {t('cashRegisters.serial')} <span className="break-all font-mono">{register.serialNumber}</span>
      </p>
      {canManage ? <CashRegisterUsersDialog siteId={siteId} registerId={register.id} registerName={register.name} /> : null}
    </li>
  )
}

function SiteRegisters({ siteId, siteName }: { siteId: string; siteName: string }) {
  const { t } = useTranslation('settings')
  const { data, isLoading, error } = useSiteCashRegisters(siteId)
  const canManage = can(useAccess(), 'cash_register.manage')

  if (isLoading) return <SettingsTabLoadingState className="min-h-[120px]" />
  if (!data) {
    return <p role="alert" className="text-sm text-destructive">{getErrorMessage(error, t('cashRegisters.loadFailed'))}</p>
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <h2 className="font-medium">{t('cashRegisters.title')}</h2>
          <InfoHint label={t('cashRegisters.hintLabel')}>{t('cashRegisters.info')}</InfoHint>
        </div>
        {data.blocker === null ? <CreateCashRegisterDialog siteId={siteId} siteName={siteName} /> : null}
      </div>
      {data.blocker === 'COUNTRY' ? (
        <p className="text-sm text-muted-foreground">{t('cashRegisters.blockedCountry')}</p>
      ) : null}
      {data.blocker === 'MODE' ? (
        <p className="text-sm text-muted-foreground">
          {t('cashRegisters.blockedMode')}{' '}
          <Link to="/settings/legal-entities" className="inline-flex min-h-11 items-center underline">
            {t('cashRegisters.openLegalEntities')}
          </Link>
        </p>
      ) : null}
      {data.registers.length > 0 ? (
        <ul className="space-y-2">
          {data.registers.map((register) => (
            <RegisterRow key={register.id} siteId={siteId} register={register} canManage={canManage} />
          ))}
        </ul>
      ) : (
        <Empty>
          <EmptyDescription>{t('cashRegisters.empty')}</EmptyDescription>
        </Empty>
      )}
      <CashLimitsCard siteId={siteId} limits={data.limits} canManage={canManage} />
    </div>
  )
}

/** Cash registers of one site (AUT-4488). German sites come first: only they can create one so far. */
export function CashRegistersSettingsTab() {
  const { t } = useTranslation('settings')
  const { data: sites, isLoading } = useAdminSites(false)
  const [selectedId, setSelectedId] = React.useState<string>()

  if (isLoading) return <SettingsTabLoadingState className="min-h-[200px]" />

  const selected =
    sites?.find((site) => site.id === selectedId) ??
    sites?.find((site) => site.legal_entity?.country_iso === 'DE') ??
    sites?.[0]
  if (!selected) {
    return (
      <Empty>
        <EmptyDescription>{t('cashRegisters.noSites')}</EmptyDescription>
      </Empty>
    )
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-2 sm:max-w-xs">
        <Label htmlFor="cash-register-site">{t('cashRegisters.site')}</Label>
        <Select value={selected.id} onValueChange={setSelectedId}>
          <SelectTrigger id="cash-register-site" className="max-sm:min-h-11">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {sites!.map((site) => (
              <SelectItem key={site.id} value={site.id}>{site.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <SiteRegisters key={selected.id} siteId={selected.id} siteName={selected.name} />
    </div>
  )
}
