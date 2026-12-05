#!/usr/bin/env node
/** AUT-1233: stop the processes started by `npm run ui-audit:up`. */
import { stopRecordedProcesses } from './ui-audit-process.mjs'

const { stopped, busyPorts } = await stopRecordedProcesses()
if (stopped.length === 0) {
  console.log('[ui-audit] Nothing to stop (no running ui-audit processes recorded).')
} else {
  console.log(`[ui-audit] Stopped process trees ${stopped.join(', ')}.`)
}
if (busyPorts.length > 0) {
  console.error(`[ui-audit] ERROR: ports still in use: ${busyPorts.join(', ')}`)
  process.exit(1)
}
