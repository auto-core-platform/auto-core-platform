import { SCANNER_MODULES, type ScannerIntegration } from '@/api/scanner-integrations'

export type ScannerSetupStepId = 'credentials' | 'modules' | 'installations' | 'users' | 'connected'

export type ScannerSetupStep = { id: ScannerSetupStepId; done: boolean }

export type ScannerSetup = {
  steps: ScannerSetupStep[]
  enabledModules: number
  totalModules: number
  /** Every step done: the scanner has called in and can work. */
  ready: boolean
  /** An active integration without any module can do nothing, so the card warns. */
  noModules: boolean
}

/** Setup progress of one integration, derived only from what the list endpoint already returns. */
export function scannerSetup(integration: ScannerIntegration): ScannerSetup {
  const enabledModules = integration.enabledModules.length
  const steps: ScannerSetupStep[] = [
    { id: 'credentials', done: true },
    { id: 'modules', done: enabledModules > 0 },
    { id: 'installations', done: integration.installations.length > 0 },
    { id: 'users', done: integration.userLinks.length > 0 },
    { id: 'connected', done: integration.lastUsedAt !== null },
  ]
  return {
    steps,
    enabledModules,
    totalModules: SCANNER_MODULES.length,
    ready: steps.every((step) => step.done),
    noModules: integration.status === 'ACTIVE' && enabledModules === 0,
  }
}

/** Groups a long key into blocks (default 8) so it can be read off and typed in without losing the place. */
export function groupKey(key: string, size = 8): string {
  const parts: string[] = []
  for (let index = 0; index < key.length; index += size) parts.push(key.slice(index, index + size))
  return parts.join(' ')
}
