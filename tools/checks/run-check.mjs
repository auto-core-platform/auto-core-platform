#!/usr/bin/env node
/**
 * Runs one heavy check: waits until its memory fits on this computer, then measures time and peak memory.
 * Usage: npm run check -- <name> [arguments]
 */
import { spawn } from 'node:child_process'
import { appendFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { CHECKS, REPO_ROOT, buildCheckCommand } from './check-catalog.mjs'
import { isMain } from './is-main.mjs'
import { reserveMemory } from './memory-budget.mjs'
import { watchPeakMemory } from './process-memory.mjs'
import { isKnownPass, passKey, rememberPass } from './reuse-pass.mjs'

const METRICS_FILE = path.join(REPO_ROOT, '.checks', 'metrics.jsonl')
const PASSES_FILE = path.join(REPO_ROOT, '.checks', 'passes.json')

function usage() {
  const rows = Object.entries(CHECKS).map(([name, check]) => `  ${name.padEnd(16)}${check.description}`)
  return ['Usage: npm run check -- <name> [arguments]', '', ...rows].join('\n')
}

/** Resolves with the exit code. A check that a signal ended counts as failed. */
function waitForExit(child) {
  return new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('close', (code) => resolve(code ?? 1))
  })
}

function recordMetrics(metrics, file) {
  mkdirSync(path.dirname(file), { recursive: true })
  appendFileSync(file, `${JSON.stringify(metrics)}\n`)
}

/** CI runs one check at a time on its own runner, so nothing has to wait there. */
function reserveUnlessCi(command, { env, signal, directory }) {
  signal?.throwIfAborted()
  return env.CI ? () => {} : reserveMemory(command, { signal, directory })
}

/** Settings of a check for local runs. What the caller has set wins, and CI gets none of them. */
export const checkEnv = (command, env) => (env.CI ? env : { ...command.env, ...env })

/** Ctrl+C reaches the check directly. This process stays until the check has ended, so its memory stays reserved. */
function passSignals(child) {
  let interrupted = false
  const onInterrupt = () => {
    interrupted = true
  }
  const onTerminate = () => {
    interrupted = true
    child.kill('SIGTERM')
  }
  process.on('SIGINT', onInterrupt).on('SIGTERM', onTerminate)
  return () => {
    process.off('SIGINT', onInterrupt).off('SIGTERM', onTerminate)
    return interrupted
  }
}

/** Keeps the output of a check that runs next to others and prints it in one piece at the end. */
function collectOutput(child) {
  const chunks = []
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => chunks.push(chunk))
  return () => process.stdout.write(Buffer.concat(chunks))
}

async function measure(command, { env, buffered }) {
  const startedAt = Date.now()
  const stdio = buffered ? ['ignore', 'pipe', 'pipe'] : 'inherit'
  const child = spawn(process.execPath, command.args, { cwd: command.cwd, env: checkEnv(command, env), stdio })
  const printOutput = buffered ? collectOutput(child) : () => {}
  const stopSignals = passSignals(child)
  const stopWatching = watchPeakMemory(child.pid)
  let interrupted = false
  let peakMemoryMb = null
  const exitCode = await waitForExit(child).finally(() => {
    interrupted = stopSignals()
    peakMemoryMb = stopWatching()
    printOutput()
  })
  return { exitCode, interrupted, startedAt: new Date(startedAt).toISOString(), durationMs: Date.now() - startedAt, peakMemoryMb }
}

/** `directory` holds the memory reservations. Only tests set it, so that they do not wait for real checks. */
async function runMeasured(command, { env = process.env, metricsFile = METRICS_FILE, buffered = false, signal, directory } = {}) {
  const queuedAt = Date.now()
  const release = await reserveUnlessCi(command, { env, signal, directory })
  try {
    const waitedMs = Date.now() - queuedAt
    const metrics = { name: command.name, waitedMs, ...(await measure(command, { env, buffered })) }
    recordMetrics(metrics, metricsFile)
    return metrics
  } finally {
    release()
  }
}

/**
 * Runs the check, unless it is marked with `reusePass` and already passed for exactly this state. With arguments of the
 * caller it always runs: they can name files or commits that the state does not contain.
 */
export async function runCommand(command, options = {}) {
  const { passesFile = PASSES_FILE } = options
  const reusable = command.reusePass && !command.extraArgs?.length
  const key = reusable ? passKey(command, options) : null
  if (isKnownPass(command, key, passesFile)) return { name: command.name, exitCode: 0, reused: true }
  const metrics = await runMeasured(command, options)
  if (metrics.exitCode === 0) rememberPass(command, key, passesFile, options)
  return metrics
}

export function formatMetrics({ name, exitCode, durationMs, waitedMs, peakMemoryMb, reused }) {
  if (reused) return `[check] ${name}: already passed for this commit and base`
  const parts = [`${(durationMs / 1000).toFixed(1)} s`, `peak ${peakMemoryMb ?? '?'} MB`]
  if (waitedMs > 1000) parts.push(`waited ${Math.round(waitedMs / 1000)} s`)
  return `[check] ${name}: ${exitCode === 0 ? 'passed' : `failed (exit ${exitCode})`}, ${parts.join(', ')}`
}

async function main([name, ...extraArgs]) {
  if (!name || name === '--help') {
    console.log(usage())
    return name ? 0 : 2
  }
  const metrics = await runCommand(buildCheckCommand(name, extraArgs))
  console.error(formatMetrics(metrics))
  return metrics.exitCode
}

if (isMain(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      console.error(error.message)
      process.exit(2)
    },
  )
}
