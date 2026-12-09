import * as React from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, CheckCircle2, Circle, Search, X } from 'lucide-react'

import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyContent, EmptyDescription } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import {
  getSettingsSectionPath,
  SETTINGS_GROUPS,
  SETTINGS_SECTION_META,
  type SettingsTab,
} from '@/pages/settings-page-tabs'
import type { TFunction } from 'i18next'
import type { SetupStatus, SetupStepId, TileHint } from './settings-setup-status'
import { useSettingsSetupStatus } from './useSettingsSetupStatus'

function SetupProgress({ steps }: { steps: SetupStatus['steps'] }) {
  const { t } = useTranslation('settings')
  if (steps.length === 0) return null
  const done = steps.filter((step) => step.done).length
  return (
    <Card data-testid="settings-setup-progress">
      <CardHeader className="pb-3">
        <CardTitle as="h2" className="text-base font-semibold">
          {t('overview.setup.title', { done, total: steps.length })}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-wrap gap-x-6 gap-y-2">
          {steps.map((step) => {
            const StepIcon = step.done ? CheckCircle2 : Circle
            return (
              <li
                key={step.id}
                data-testid={`settings-setup-step-${step.id}`}
                data-done={step.done ? 'true' : 'false'}
                className="flex items-center gap-2 text-sm"
              >
                <StepIcon
                  aria-hidden="true"
                  className={step.done ? 'h-4 w-4 text-success' : 'h-4 w-4 text-muted-foreground'}
                />
                <span>{stepLabel(t, step.id)}</span>
                <span className="sr-only">
                  {step.done ? t('overview.setup.done') : t('overview.setup.open')}
                </span>
              </li>
            )
          })}
        </ul>
      </CardContent>
    </Card>
  )
}

function hintLabel(t: TFunction<'settings'>, hint: TileHint): string {
  switch (hint.kind) {
    case 'legalEntitiesIncomplete':
      return t('overview.hints.legalEntitiesIncomplete', { count: hint.count })
    case 'sitesWithoutMembers':
      return t('overview.hints.sitesWithoutMembers', { count: hint.count })
    case 'accountingInactive':
      return t('overview.hints.accountingInactive', { count: hint.count })
  }
}

function stepLabel(t: TFunction<'settings'>, id: SetupStepId): string {
  switch (id) {
    case 'legalEntity':
      return t('overview.setup.steps.legalEntity')
    case 'site':
      return t('overview.setup.steps.site')
    case 'team':
      return t('overview.setup.steps.team')
    case 'accounting':
      return t('overview.setup.steps.accounting')
  }
}

function TileHintLink({ hint }: { hint: TileHint }) {
  const { t } = useTranslation('settings')
  return (
    <Link
      to={hint.href}
      data-testid={`settings-hint-${hint.kind}`}
      className="flex min-h-11 items-center gap-2 rounded-md px-3 text-xs font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-warning" />
      {hintLabel(t, hint)}
    </Link>
  )
}

type SettingsOverviewProps = {
  visibleTabs: readonly SettingsTab[]
}

export function SettingsOverview({ visibleTabs }: SettingsOverviewProps) {
  const { t } = useTranslation('settings')
  const [query, setQuery] = React.useState('')
  const visibleSet = React.useMemo(() => new Set(visibleTabs), [visibleTabs])
  const normalizedQuery = query.trim().toLowerCase()
  const setup = useSettingsSetupStatus(visibleTabs)

  const filteredGroups = React.useMemo(() => {
    return SETTINGS_GROUPS.map((group) => {
      const items = group.tabs
        .filter((tab) => visibleSet.has(tab))
        .map((tab) => {
          const meta = SETTINGS_SECTION_META[tab]
          return {
            id: tab,
            icon: meta.icon,
            label: t(meta.labelKey),
            description: t(meta.descriptionKey),
            keywords: t(meta.keywordsKey),
          }
        })
        .filter((item) => {
          if (!normalizedQuery) return true
          return (
            item.label.toLowerCase().includes(normalizedQuery) ||
            item.description.toLowerCase().includes(normalizedQuery) ||
            item.keywords.toLowerCase().includes(normalizedQuery)
          )
        })
      return {
        id: group.id,
        title: t(group.labelKey),
        items,
      }
    }).filter((group) => group.items.length > 0)
  }, [normalizedQuery, t, visibleSet])

  return (
    <div className="space-y-6">
      <PageHeader
        className="mb-0"
        title={t('page.title')}
        actions={
          <div className="relative w-full sm:w-72">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('overview.searchPlaceholder')}
              aria-label={t('overview.searchLabel')}
              className="min-h-11 pl-9 pr-9 sm:min-h-9"
            />
            {query ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t('overview.clearSearch')}
                onClick={() => setQuery('')}
                className="absolute right-1 top-1/2 h-7 w-7 -translate-y-1/2"
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            ) : null}
          </div>
        }
      />

      {normalizedQuery ? null : <SetupProgress steps={setup.steps} />}

      {filteredGroups.length === 0 ? (
        <Empty className="rounded-lg border border-border bg-card">
          <EmptyDescription>{t('overview.empty')}</EmptyDescription>
          <EmptyContent>
            <Button type="button" variant="outline" onClick={() => setQuery('')}>
              {t('overview.clearSearch')}
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <div className="space-y-6">
          {filteredGroups.map((group) => (
            <Card key={group.id} data-testid={`settings-group-${group.id}`}>
              <CardHeader className="pb-3">
                <CardTitle as="h2" className="text-base font-semibold">
                  {group.title}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {group.items.map((item) => {
                    const Icon = item.icon
                    const hint = item.id === 'legal-entities' || item.id === 'sites' || item.id === 'finance'
                      ? setup.hints[item.id]
                      : undefined
                    return (
                      <div key={item.id} className="rounded-lg border border-border bg-card transition-colors hover:bg-muted/50">
                        <Link
                          to={getSettingsSectionPath(item.id)}
                          className="flex min-h-11 items-start gap-3 rounded-lg p-3 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                        >
                          <Icon aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-medium text-foreground">{item.label}</div>
                            <div className="text-xs text-muted-foreground">{item.description}</div>
                          </div>
                        </Link>
                        {hint ? <TileHintLink hint={hint} /> : null}
                      </div>
                    )
                  })}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
