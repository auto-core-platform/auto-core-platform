import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { type CashRegisterRecord, useSiteCashRegisters } from '@/api/cash-registers'
import { useAdminSites } from '@/api/site-admin'
import { useMySites } from '@/api/sites'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { CashLimitsCard } from '@/components/settings/cash-limits'
import { CashRegisterUsersDialog } from '@/components/settings/cash-register-users-dialog'
import { AustrianRegisterActions } from '@/components/settings/cash-registers/austrian-register-actions'
import { FinanzOnlineUserDialog } from '@/components/settings/cash-registers/finanzonline-user-dialog'
import { GermanRegisterActions } from '@/components/settings/cash-registers/german-register-actions'
import { GermanExportDialog } from '@/components/settings/cash-registers/german-export-dialog'
import { GermanExportWarnings } from '@/components/settings/cash-registers/german-export-warnings'
import { TaxReportReminder, TseTaxReportDialog } from '@/components/settings/cash-registers/tse-tax-report-dialog'
import { CreateCashRegisterDialog } from '@/components/settings/create-cash-register-dialog'
import { SettingsTabLoadingState } from '@/components/settings/settings-tab-shared'
import { Badge } from '@/components/ui/badge'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'

function RegisterRow({ siteId, register, canManage, children }: { siteId: string; register: CashRegisterRecord; canManage: boolean; children?: React.ReactNode }) {
  const { t } = useTranslation('settings')
  return (
    <li className="space-y-2 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto break-words font-medium">{register.name}</h3>
        <Badge variant="secondary">{t(`cashRegisters.state.${register.state}`)}</Badge>
        <Badge variant="outline">{t(`cashRegisters.env.${register.env}`)}</Badge>
      </div>
      {register.serialNumber ? (
        <p className="text-xs text-muted-foreground">
          {t('cashRegisters.serial')} <span className="break-all font-mono">{register.serialNumber}</span>
        </p>
      ) : null}
      {canManage ? <CashRegisterUsersDialog siteId={siteId} registerId={register.id} registerName={register.name} /> : null}
      {children}
    </li>
  )
}

/** Austria: the provider needs the FinanzOnline register user before a register can be set up. */
function FinanzOnlineStatus({ siteId, verifiedAt, canManage }: { siteId: string; verifiedAt: string | null; canManage: boolean }) {
  const { t } = useTranslation('settings')
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card p-4">
      <p className="text-sm">
        {verifiedAt
          ? t('cashRegisters.finanzOnline.verified', { date: formatDateTime(verifiedAt) })
          : t('cashRegisters.finanzOnline.missing')}
      </p>
      {canManage ? <FinanzOnlineUserDialog siteId={siteId} /> : null}
    </div>
  )
}

/** Why no register can be added for this site. */
function BlockerHint({ blocker, austrian, canManage }: { blocker: 'COUNTRY' | 'MODE' | null; austrian: boolean; canManage: boolean }) {
  const { t } = useTranslation('settings')
  if (blocker === null) return null
  if (blocker === 'COUNTRY') return <p className="text-sm text-muted-foreground">{t('cashRegisters.blockedCountry')}</p>
  return (
    <p className="text-sm text-muted-foreground">
      {t(austrian ? 'cashRegisters.blockedModeAustria' : 'cashRegisters.blockedMode')}{' '}
      {canManage ? (
        <Link to="/settings/legal-entities" className="inline-flex min-h-11 items-center underline">
          {t('cashRegisters.openLegalEntities')}
        </Link>
      ) : null}
    </p>
  )
}

/** What is started for the whole site: the export also by accounting, the rest by owner and admin. */
function SiteActions({ siteId, siteName, country, blocked, canManage }: { siteId: string; siteName: string; country: string; blocked: boolean; canManage: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {country === 'DE' ? <GermanExportDialog siteId={siteId} /> : null}
      {canManage && country === 'DE' ? <TseTaxReportDialog siteId={siteId} /> : null}
      {canManage && !blocked ? <CreateCashRegisterDialog siteId={siteId} siteName={siteName} /> : null}
    </div>
  )
}

/** Germany: what is overdue or about to be, above the registers. */
function GermanSiteNotices({ siteId, canManage }: { siteId: string; canManage: boolean }) {
  return (
    <>
      <GermanExportWarnings siteId={siteId} />
      {canManage ? <TaxReportReminder siteId={siteId} /> : null}
    </>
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

  const austrian = data.country === 'AT'

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <h2 className="font-medium">{t('cashRegisters.title')}</h2>
          <InfoHint label={t('cashRegisters.hintLabel')}>{t(austrian ? 'cashRegisters.infoAustria' : 'cashRegisters.info')}</InfoHint>
        </div>
        <SiteActions siteId={siteId} siteName={siteName} country={data.country} blocked={data.blocker !== null} canManage={canManage} />
      </div>
      <BlockerHint blocker={data.blocker} austrian={austrian} canManage={canManage} />
      {data.country === 'DE' ? <GermanSiteNotices siteId={siteId} canManage={canManage} /> : null}
      {austrian && data.blocker === null ? (
        <FinanzOnlineStatus siteId={siteId} verifiedAt={data.finanzOnlineVerifiedAt} canManage={canManage} />
      ) : null}
      {data.registers.length > 0 ? (
        <ul className="space-y-2">
          {data.registers.map((register) => (
            <RegisterRow key={register.id} siteId={siteId} register={register} canManage={canManage}>
              {register.country === 'AT' ? (
                <AustrianRegisterActions
                  siteId={siteId}
                  register={register}
                  userVerified={Boolean(data.finanzOnlineVerifiedAt)}
                />
              ) : (
                <GermanRegisterActions siteId={siteId} register={register} />
              )}
            </RegisterRow>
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

type SiteChoice = { id: string; name: string; legal_entity?: { country_iso?: string | null } | null }

/** Only the sites the user belongs to: the API refuses the registers of any other. The admin list adds the country. */
function useRegisterSites(): { sites: SiteChoice[] | undefined; isLoading: boolean } {
  const knowsCountry = can(useAccess(), 'site.update')
  const all = useAdminSites(false, { enabled: knowsCountry })
  const own = useMySites()
  const sites = own.data?.map((site) => all.data?.find((entry) => entry.id === site.id) ?? site)
  return { sites, isLoading: own.isPending || all.isLoading }
}

/** Cash registers of one site (AUT-4488, Austria: AUT-4498). German sites come first. */
export function CashRegistersSettingsTab() {
  const { t } = useTranslation('settings')
  const { sites, isLoading } = useRegisterSites()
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
