import { useTranslation } from "react-i18next"
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table"
import { Badge } from "@/components/ui/badge"
import type { RevenueGroup } from "@/api/types"
import { useIsMobile } from "@/hooks/use-mobile"
import { isInvalidTaxRate } from "@/components/revenue-group-tax-rate"
import { RevenueGroupRowActions, SetDefaultRevenueGroupButton } from "@/components/RevenueGroupRowActions"
import { Link } from "react-router-dom"
import { Check } from "lucide-react"
import { formatTaxRatePercent } from "@/lib/format"
import {
    accountingProfilePath,
    type RevenueGroupAssignment,
} from "@/components/settings/revenue-group-assignment"

interface RevenueGroupTableProps {
    groups: RevenueGroup[]
    /** Per-group assignment state; omitted when the user cannot read accounting profiles. */
    assignments?: ReadonlyMap<RevenueGroup['id'], RevenueGroupAssignment> | null
    /** Whether the user may change the mapping; without it the gaps show without a link. */
    canEditMapping?: boolean
}

function AssignmentCell({ assignment, canEditMapping }: { assignment: RevenueGroupAssignment | undefined; canEditMapping: boolean }) {
    const { t } = useTranslation('settings')
    if (!assignment) return null
    const { missing, deviating } = assignment
    if (missing.length === 0 && deviating.length === 0) {
        return (
            <span className="inline-flex items-center gap-1 text-sm text-success">
                <Check className="h-4 w-4" aria-hidden="true" />
                <span className="sr-only">{t('revenueGroups.table.assigned')}</span>
            </span>
        )
    }
    return (
        <ul className="space-y-1 text-sm">
            {missing.map((entity) => (
                <MappingProblem key={entity.id} entity={entity} canEditMapping={canEditMapping} text={t('revenueGroups.table.missingAt', { entity: entity.name })} />
            ))}
            {deviating.map(({ entity, account }) => (
                <MappingProblem key={entity.id} entity={entity} canEditMapping={canEditMapping} text={t('revenueGroups.table.deviatingAt', { entity: entity.name, account })} />
            ))}
        </ul>
    )
}

function MappingProblem({ entity, text, canEditMapping }: { entity: { id: string; name: string }; text: string; canEditMapping: boolean }) {
    const { t } = useTranslation('settings')
    return (
        <li className="flex flex-wrap items-center gap-x-2">
            <span className="text-destructive">{text}</span>
            {canEditMapping ? (
                <Link
                    to={accountingProfilePath(entity.id)}
                    aria-label={t('revenueGroups.table.openMappingAria', { entity: entity.name })}
                    className="inline-flex min-h-11 items-center text-primary underline underline-offset-4 sm:min-h-0"
                >
                    {t('revenueGroups.table.openMapping')}
                </Link>
            ) : null}
        </li>
    )
}

function InactiveBadge({ group }: { group: RevenueGroup }) {
    const { t } = useTranslation('settings')
    if (group.is_active) return null
    return <Badge variant="outline" className="ml-2">{t('revenueGroups.table.inactiveBadge')}</Badge>
}

function TaxRate({ rate }: { rate: number | string }) {
    const { t, i18n } = useTranslation('settings')
    const formatted = formatTaxRatePercent(rate, i18n.language)
    if (!isInvalidTaxRate(rate)) return <>{formatted}</>
    return (
        <span className="text-destructive">
            {formatted} <Badge variant="destructive">{t('revenueGroups.table.invalidRate')}</Badge>
        </span>
    )
}

export function RevenueGroupTable({ groups, assignments, canEditMapping = false }: RevenueGroupTableProps) {
    const { t } = useTranslation('settings')
    const isMobile = useIsMobile()

    if (isMobile) {
        // Four columns do not fit a phone: one row per group, the table stays for larger screens.
        return (
            <ul className="divide-y rounded-md border">
                {groups.map((group) => (
                    <li key={group.id} className={`flex items-start justify-between gap-3 p-3 ${group.is_active ? '' : 'opacity-70'}`}>
                        <div className="min-w-0 space-y-1">
                            <p className="break-words font-medium">{group.name}<InactiveBadge group={group} /></p>
                            <div className="text-sm text-muted-foreground">
                                {t('revenueGroups.table.taxRate')}: <TaxRate rate={group.tax_rate} />
                            </div>
                            <p className="text-sm text-muted-foreground">
                                {t('revenueGroups.table.accountNumber')}:{' '}
                                <code className="rounded bg-muted px-1 py-0.5 text-xs">{group.account_number}</code>
                            </p>
                            {assignments ? <AssignmentCell assignment={assignments.get(group.id)} canEditMapping={canEditMapping} /> : null}
                            {group.is_default ? null : <SetDefaultRevenueGroupButton group={group} />}
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                            {group.is_default ? (
                                <Badge variant="secondary" className="bg-success/15 text-success hover:bg-success/15">
                                    {t('revenueGroups.table.defaultBadge')}
                                </Badge>
                            ) : null}
                            <RevenueGroupRowActions group={group} />
                        </div>
                    </li>
                ))}
            </ul>
        )
    }

    return (
        <div className="border rounded-md">
            <Table>
                <TableHeader>
                    <TableRow>
                        <TableHead>{t('revenueGroups.table.name')}</TableHead>
                        <TableHead>{t('revenueGroups.table.taxRate')}</TableHead>
                        <TableHead>{t('revenueGroups.table.accountNumber')}</TableHead>
                        {assignments ? <TableHead>{t('revenueGroups.table.assignment')}</TableHead> : null}
                        <TableHead className="text-right">{t('revenueGroups.table.default')}</TableHead>
                        <TableHead className="w-0"><span className="sr-only">{t('revenueGroups.table.actions')}</span></TableHead>
                    </TableRow>
                </TableHeader>
                <TableBody>
                    {groups.map((group) => (
                        <TableRow key={group.id} className={group.is_active ? undefined : 'text-muted-foreground'}>
                            <TableCell className="font-medium">{group.name}<InactiveBadge group={group} /></TableCell>
                            <TableCell><TaxRate rate={group.tax_rate} /></TableCell>
                            <TableCell>
                                <code className="bg-muted px-1 py-0.5 rounded text-xs">
                                    {group.account_number}
                                </code>
                            </TableCell>
                            {assignments ? (
                                <TableCell><AssignmentCell assignment={assignments.get(group.id)} canEditMapping={canEditMapping} /></TableCell>
                            ) : null}
                            <TableCell className="text-right">
                                {group.is_default ? (
                                    <Badge variant="secondary" className="bg-success/15 text-success hover:bg-success/15">
                                        {t('revenueGroups.table.defaultBadge')}
                                    </Badge>
                                ) : (
                                    <SetDefaultRevenueGroupButton group={group} fallback={<span className="text-muted-foreground">-</span>} />
                                )}
                            </TableCell>
                            <TableCell className="text-right"><RevenueGroupRowActions group={group} /></TableCell>
                        </TableRow>
                    ))}
                </TableBody>
            </Table>
        </div>
    )
}
