/** Runs groups of checks in order and stops after the first group with a failure. */
import { formatMetrics, runCommand } from './run-check.mjs'

/** Checks of one group run next to each other as far as their memory fits, so their output is printed in one piece. */
async function runGroup(commands, options) {
  const buffered = commands.length > 1
  console.error(`[check] running: ${commands.map((command) => command.label ?? command.name).join(', ')}`)
  const results = await Promise.all(commands.map((command) => runCommand(command, { ...options, buffered })))
  for (const result of results) console.error(formatMetrics(result))
  return results
}

/** Resolves with true when every check passed. Ctrl+C also ends the checks that still wait for memory. */
export async function runSteps(groups, options = {}) {
  const controller = new AbortController()
  const abort = () => controller.abort(new Error('Interrupted.'))
  process.once('SIGINT', abort).once('SIGTERM', abort)
  try {
    return await runInOrder(groups, { ...options, signal: controller.signal })
  } finally {
    process.off('SIGINT', abort).off('SIGTERM', abort)
  }
}

async function runInOrder(groups, options) {
  const pending = groups.filter((group) => group.length > 0)
  while (pending.length > 0) {
    const results = await runGroup(pending.shift(), options)
    if (results.some((result) => result.exitCode !== 0)) {
      const skipped = pending.flat().map((command) => command.name)
      if (skipped.length > 0) console.error(`[check] not started after the failure: ${[...new Set(skipped)].join(', ')}`)
      return false
    }
  }
  return true
}
