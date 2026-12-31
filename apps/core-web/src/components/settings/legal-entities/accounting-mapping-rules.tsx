import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { AccountingMappingRule, SourceCategoryDefinition } from '@/api/site-admin'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useIsMobile } from '@/hooks/use-mobile'
import { getSourceCategoryLabel } from '../source-category-label'
import { formatPercent } from '@/lib/format'
import { cn } from '@/lib/utils'
import { mappingInputIds } from '../accounting-mapping-anchor'
import { isSameCategory, mergeOptionalCategories, standaloneOptionalCategories } from '../accounting-mapping-suggestions'
import type { ProfileFieldErrors } from '../accounting-profile-field-validation'
import { ProfileInput } from '../accounting-profile-input'
import { focusIfLinked } from '../focus-if-linked'
import { findMappingRule } from './accounting-profile-state'

function RevenueAccountField({
  category,
  rule,
  optional = false,
  errors,
  onUpdateMappingField,
}: {
  errors: ProfileFieldErrors
  category: SourceCategoryDefinition
  /** Optional extra-rate rows may stay empty: no missing styling or text. */
  optional?: boolean
  rule: AccountingMappingRule | undefined
  onUpdateMappingField: (
    category: SourceCategoryDefinition,
    updates: Partial<AccountingMappingRule>,
  ) => void
}) {
  const { t } = useTranslation('settings')
  const value = rule?.revenueAccount ?? ''
  const isMissing = !optional && value.trim().length === 0
  const suggestion = category.suggestedRevenueAccount?.trim() ?? ''

  return (
    <div className="grid gap-1">
      <ProfileInput
        ref={focusIfLinked}
        errors={errors}
        id={mappingInputIds(category).revenue}
        value={value}
        maxLength={9}
        aria-label={t('legalEntities.profile.mappings.revenueAccount')}
        aria-invalid={isMissing}
        className={cn('min-h-11', isMissing && 'border-destructive italic')}
        placeholder={suggestion}
        onChange={(event) =>
          onUpdateMappingField(category, {
            revenueAccount: event.target.value,
          })
        }
      />
      {isMissing ? (
        <span className="text-xs text-destructive">
          {t('legalEntities.profile.mappings.rowMissing')}
          {suggestion ? ` · ${t('legalEntities.profile.mappings.suggestion', { account: suggestion })}` : ''}
        </span>
      ) : null}
    </div>
  )
}

function AccountingMappingRuleCard({
  category,
  rule,
  optional,
  errors,
  onUpdateMappingField,
}: {
  errors: ProfileFieldErrors
  category: SourceCategoryDefinition
  rule: AccountingMappingRule | undefined
  optional: boolean
  onUpdateMappingField: (
    category: SourceCategoryDefinition,
    updates: Partial<AccountingMappingRule>,
  ) => void
}) {
  const { t } = useTranslation('settings')
  const rowKey = `${category.key}:${category.taxMode}:${category.taxRate}`
  const inputIds = mappingInputIds(category)
  const treatment = rule?.taxTreatment ?? 'automatic'

  return (
    <li className="space-y-3 rounded-md border border-border p-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-medium text-sm">{getSourceCategoryLabel(category, t)}</span>
        <span className="shrink-0 text-xs text-muted-foreground">
          {category.taxMode === 'MARGIN_SCHEME'
            ? t('legalEntities.profile.mappings.margin')
            : formatPercent(Number(category.taxRate))}
        </span>
      </div>
      <div className="grid gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor={inputIds.revenue}>{t('legalEntities.profile.mappings.revenueAccount')}</Label>
          <RevenueAccountField
            errors={errors}
            category={category}
            rule={rule}
            optional={optional}
            onUpdateMappingField={onUpdateMappingField}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`mapping-treat-${rowKey}`}>{t('legalEntities.profile.mappings.treatment')}</Label>
          <Select
            value={treatment}
            onValueChange={(value) =>
              onUpdateMappingField(category, {
                taxTreatment: value as AccountingMappingRule['taxTreatment'],
                buKey: value === 'automatic' ? null : rule?.buKey ?? '',
              })
            }
          >
            <SelectTrigger id={`mapping-treat-${rowKey}`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="automatic">{t('legalEntities.profile.mappings.automatic')}</SelectItem>
              <SelectItem value="manual_bu">{t('legalEntities.profile.mappings.manualBu')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={inputIds.buKey}>{t('legalEntities.profile.mappings.buKey')}</Label>
          <ProfileInput
            errors={errors}
            id={inputIds.buKey}
            value={rule?.buKey ?? ''}
            maxLength={8}
            disabled={treatment !== 'manual_bu'}
            onChange={(event) =>
              onUpdateMappingField(category, { buKey: event.target.value })
            }
          />
        </div>
      </div>
    </li>
  )
}

type RulesListProps = {
  errors: ProfileFieldErrors
  categories: SourceCategoryDefinition[]
  optionalCategories: SourceCategoryDefinition[]
  mappingRules: AccountingMappingRule[]
  onUpdateMappingField: (
    category: SourceCategoryDefinition,
    updates: Partial<AccountingMappingRule>,
  ) => void
}

function AccountingMappingRulesList({
  categories,
  optionalCategories,
  mappingRules,
  errors,
  onUpdateMappingField,
}: RulesListProps) {
  const { t } = useTranslation('settings')
  const isMobile = useIsMobile()
  const isOptional = (category: SourceCategoryDefinition) =>
    optionalCategories.some((candidate) => isSameCategory(candidate, category))

  if (isMobile) {
    return (
      <ul className="space-y-3">
        {categories.map((category) => (
          <AccountingMappingRuleCard
            key={`${category.key}:${category.taxMode}:${category.taxRate}`}
            category={category}
            rule={findMappingRule(mappingRules, category)}
            optional={isOptional(category)}
            errors={errors}
            onUpdateMappingField={onUpdateMappingField}
          />
        ))}
      </ul>
    )
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('legalEntities.profile.mappings.category')}</TableHead>
          <TableHead>{t('legalEntities.profile.mappings.tax')}</TableHead>
          <TableHead>{t('legalEntities.profile.mappings.revenueAccount')}</TableHead>
          <TableHead>{t('legalEntities.profile.mappings.treatment')}</TableHead>
          <TableHead>{t('legalEntities.profile.mappings.buKey')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {categories.map((category) => {
          const rule = findMappingRule(mappingRules, category)
          return (
            <TableRow key={`${category.key}:${category.taxMode}:${category.taxRate}`}>
              <TableCell className="font-medium">{getSourceCategoryLabel(category, t)}</TableCell>
              <TableCell>
                {category.taxMode === 'MARGIN_SCHEME'
                  ? t('legalEntities.profile.mappings.margin')
                  : formatPercent(Number(category.taxRate))}
              </TableCell>
              <TableCell>
                <RevenueAccountField
                  category={category}
                  rule={rule}
                  optional={isOptional(category)}
                  errors={errors}
                  onUpdateMappingField={onUpdateMappingField}
                />
              </TableCell>
              <TableCell>
                <Select
                  value={rule?.taxTreatment ?? 'automatic'}
                  onValueChange={(value) =>
                    onUpdateMappingField(category, {
                      taxTreatment: value as AccountingMappingRule['taxTreatment'],
                      buKey: value === 'automatic' ? null : rule?.buKey ?? '',
                    })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="automatic">{t('legalEntities.profile.mappings.automatic')}</SelectItem>
                    <SelectItem value="manual_bu">{t('legalEntities.profile.mappings.manualBu')}</SelectItem>
                  </SelectContent>
                </Select>
              </TableCell>
              <TableCell>
                <ProfileInput
                  errors={errors}
                  id={mappingInputIds(category).buKey}
                  aria-label={t('legalEntities.profile.mappings.buKey')}
                  value={rule?.buKey ?? ''}
                  maxLength={8}
                  disabled={(rule?.taxTreatment ?? 'automatic') !== 'manual_bu'}
                  onChange={(event) =>
                    onUpdateMappingField(category, { buKey: event.target.value })
                  }
                />
              </TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}

/** The mapping rows of a profile; optional rows of their own follow in the group of special tax cases (AUT-4866). */
export function AccountingMappingRules({
  requiredCategories,
  optionalCategories,
  ...rows
}: Omit<RulesListProps, 'categories'> & { requiredCategories: SourceCategoryDefinition[] }) {
  const { t } = useTranslation('settings')
  const headingId = useId()
  const specialCases = standaloneOptionalCategories(requiredCategories, optionalCategories)
  return (
    <>
      <AccountingMappingRulesList
        {...rows}
        categories={mergeOptionalCategories(requiredCategories, optionalCategories)}
        optionalCategories={optionalCategories}
      />
      {specialCases.length > 0 ? (
        <section aria-labelledby={headingId} className="space-y-3 pt-3">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <h4 id={headingId} className="text-sm font-medium">
              {t('legalEntities.profile.mappings.specialTaxCases')}
            </h4>
            <span className="text-xs text-muted-foreground">{t('legalEntities.profile.mappings.optional')}</span>
          </div>
          <AccountingMappingRulesList {...rows} categories={specialCases} optionalCategories={specialCases} />
        </section>
      ) : null}
    </>
  )
}
