#!/usr/bin/env node
/** AUT-1233: stop the processes started by `npm run ui-audit:up`. */
import { describeDownResult } from './ui-audit-lib.mjs'
import { stopRecordedProcesses } from './ui-audit-process.mjs'

const { exitCode, messages } = describeDownResult(await stopRecordedProcesses())
for (const { level, text } of messages) {
  if (level === 'error') console.error(`[ui-audit] ERROR: ${text}`)
  else console.log(`[ui-audit] ${text}`)
}
process.exitCode = exitCode
