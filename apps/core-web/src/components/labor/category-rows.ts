import type { LaborCategoriesResponse } from '@/api/labor'

export interface CategoryRow {
  id: string
  name: string
  description: string | null
  sort_order: number | null
  parent_id: string | null
  default_hourly_rate: number | null
  default_internal_cost_rate: number | null
  is_active: boolean
  children: CategoryRow[]
}

/** A top-level or child category; only the child type requires `parent_id`, which is read loosely below. */
type ApiCategory = Omit<LaborCategoriesResponse['data'][number]['children'][number], 'parent_id'> & { parent_id?: unknown }

/** The API types its nullable fields loosely; absent values become null. */
function toCategoryRow(category: ApiCategory, children: CategoryRow[]): CategoryRow {
  return {
    id: category.id,
    name: category.name,
    description: (category.description as unknown as string | null) ?? null,
    sort_order: (category.sort_order as unknown as number | null) ?? null,
    parent_id: (category.parent_id as string | null) ?? null,
    default_hourly_rate: (category.default_hourly_rate as unknown as number | null) ?? null,
    default_internal_cost_rate: category.default_internal_cost_rate ?? null,
    is_active: category.is_active,
    children,
  }
}

export function toCategoryRows(response: LaborCategoriesResponse | undefined): CategoryRow[] {
  return (response?.data ?? []).map((category) =>
    toCategoryRow(
      category,
      (category.children ?? []).map((child) => toCategoryRow(child, [])),
    ),
  )
}
