#!/usr/bin/env node
/** AUT-1233: stop the processes started by `npm run ui-audit:up`. */
import { stopRecordedProcesses } from './ui-audit-process.mjs'

const { stopped, skipped, busyPorts } = await stopRecordedProcesses()
if (skipped.length > 0) {
  console.log(
    `[ui-audit] Left PIDs ${skipped.join(', ')} alone: they no longer run ui-audit (already stopped or reused).`,
  )
}
if (stopped.length === 0) {
  console.log('[ui-audit] Nothing to stop (no running ui-audit processes recorded).')
} else {
  console.log(`[ui-audit] Stopped process trees ${stopped.join(', ')}.`)
}
if (busyPorts.length > 0) {
  console.error(`[ui-audit] ERROR: ports still in use: ${busyPorts.join(', ')}`)
  process.exit(1)
}
