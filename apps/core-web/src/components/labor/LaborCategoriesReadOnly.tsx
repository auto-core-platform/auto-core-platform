import { useTranslation } from "react-i18next"

import { useLaborCategories } from "@/api/labor"
import { SettingsTabLoadingState } from "@/components/settings/settings-tab-shared"
import { Empty, EmptyDescription } from "@/components/ui/empty"
import { formatCurrency } from "@/lib/format"

/** Category tree for members without labor.category.manage: names and rates only, no edit, drag or add. */
export function LaborCategoriesReadOnly() {
  const { t } = useTranslation(["settings"])
  const { data, isLoading } = useLaborCategories()
  const roots = data?.data ?? []
  const rows = roots.flatMap(root => [
    { category: root, level: 0 },
    ...(root.children ?? []).map(child => ({ category: child, level: 1 })),
  ])

  return (
    <div className="space-y-4">
      <h3 className="text-lg font-medium">{t("labor.categories.title")}</h3>
      {isLoading ? (
        <SettingsTabLoadingState label={t("labor.categories.loading")} />
      ) : rows.length === 0 ? (
        <Empty>
          <EmptyDescription>{t("labor.categories.emptyReadOnly")}</EmptyDescription>
        </Empty>
      ) : (
        <ul className="divide-y rounded-md border" data-testid="labor-categories-read-only">
          {rows.map(({ category, level }) => (
            <li key={category.id} className="flex flex-wrap items-center gap-2 p-3" style={{ paddingLeft: `${0.75 + level * 1.5}rem` }}>
              <span className="min-w-0 flex-1 break-words text-sm font-medium">{category.name}</span>
              <span className="text-sm text-muted-foreground">
                {category.default_hourly_rate != null ? formatCurrency(Number(category.default_hourly_rate)) : t("labor.categories.notSet")}
              </span>
              {!category.is_active ? <span className="text-xs text-muted-foreground">{t("labor.categories.inactive")}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
