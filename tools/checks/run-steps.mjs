/** Runs groups of checks in order and stops after the first group with a failure. */
import { formatMetrics, runCommand } from './run-check.mjs'

/** Checks of one group run next to each other as far as their memory fits, so their output is printed in one piece. */
async function runGroup(commands) {
  const buffered = commands.length > 1
  const results = await Promise.all(commands.map((command) => runCommand(command, { buffered })))
  for (const result of results) console.error(formatMetrics(result))
  return results
}

/** Resolves with true when every check passed. */
export async function runSteps(groups) {
  const pending = groups.filter((group) => group.length > 0)
  while (pending.length > 0) {
    const results = await runGroup(pending.shift())
    if (results.some((result) => result.exitCode !== 0)) {
      const skipped = pending.flat().map((command) => command.name)
      if (skipped.length > 0) console.error(`[check] not started after the failure: ${[...new Set(skipped)].join(', ')}`)
      return false
    }
  }
  return true
}
