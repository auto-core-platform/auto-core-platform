import { Download } from 'lucide-react'
import type { TFunction } from 'i18next'
import { can, type Access } from '@/access/access'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type WorkshopKpiExportRecord = { hasReport: boolean }
export type WorkshopKpiExportContext = { exportWork: () => void; exportStock: () => void }

type WorkshopKpiExportAction = EntityActionDefinition<WorkshopKpiExportRecord, WorkshopKpiExportContext>

/** The two CSV files of the KPI page; the page runs them, the palette opens the page with `?action=`. */
export function createWorkshopKpiExportActions(t: TFunction<'reports'>): { exportWork: WorkshopKpiExportAction; exportStock: WorkshopKpiExportAction } {
  const base = {
    kind: 'run',
    icon: Download,
    isAllowed: (access: Access | null | undefined) => can(access, 'report.workshop_kpi.read'),
    isEnabled: (record: WorkshopKpiExportRecord) => record.hasReport,
  } as const
  return {
    exportWork: { ...base, id: ids.workshopKpiExportWorkCsv, label: t('workshopKpi.exportWork'), run: (_record, { exportWork }) => exportWork() },
    exportStock: {
      ...base,
      // AUT-3137: stock values give the purchase price away.
      isAllowed: (access: Access | null | undefined) => base.isAllowed(access) && can(access, 'stock.cost.read'),
      id: ids.workshopKpiExportStockCsv, label: t('workshopKpi.exportStock'), run: (_record, { exportStock }) => exportStock(),
    },
  }
}
