import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { isPortFree } from '../worktree/worktree-lib.mjs'
import { commandLineRunsScript } from './ui-audit-lib.mjs'

export const toolRoot = path.dirname(fileURLToPath(import.meta.url))
export const repoRoot = path.resolve(toolRoot, '..', '..')
export const apiRoot = path.join(repoRoot, 'apps', 'core-api')
export const webRoot = path.join(repoRoot, 'apps', 'core-web')
/** Gitignored (see tools/ui-audit/.gitignore): secrets, token, PIDs, logs. */
export const stateDir = path.join(toolRoot, '.state')
export const pidFile = path.join(stateDir, 'pids.json')

export function ensureStateDir() {
  fs.mkdirSync(stateDir, { recursive: true })
}

/**
 * @param {string} name
 * @param {unknown} value
 */
export function writeStateJson(name, value) {
  ensureStateDir()
  fs.writeFileSync(path.join(stateDir, name), `${JSON.stringify(value, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  })
}

/**
 * @param {string} name
 */
export function readStateJson(name) {
  try {
    return JSON.parse(fs.readFileSync(path.join(stateDir, name), 'utf8'))
  } catch {
    return null
  }
}

/**
 * Runs npm without a shell: `npm run` exports npm_execpath (npm-cli.js), which works the
 * same on Windows, macOS and Linux. Outside npm, fall back to the npm on PATH.
 * @param {string[]} args
 * @param {{ cwd: string, env?: Record<string, string>, stdio?: import('node:child_process').StdioOptions }} options
 */
export function runNpm(args, options) {
  const npmCli = process.env.npm_execpath
  const useNode = npmCli && /\.c?js$/.test(npmCli)
  const command = useNode ? process.execPath : 'npm'
  const fullArgs = useNode ? [npmCli, ...args] : args
  return spawnSync(command, fullArgs, {
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
    stdio: options.stdio ?? 'inherit',
    // npm is npm.cmd on Windows; args here are fixed tokens without spaces.
    shell: !useNode && process.platform === 'win32',
  })
}

/**
 * Kills a process and its children.
 * @param {number} pid
 */
export function killProcessTree(pid) {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
    return
  }
  try {
    process.kill(-pid, 'SIGTERM')
  } catch {
    try {
      process.kill(pid, 'SIGTERM')
    } catch {
      // already gone
    }
  }
}

/**
 * True when something accepts connections on 127.0.0.1:port. A bind probe alone misses
 * servers that listen on `::` on Windows.
 * @param {number} port
 */
export function isPortListening(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port })
    const done = (result) => {
      socket.destroy()
      resolve(result)
    }
    socket.setTimeout(1000, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })
}

/**
 * @param {number} port
 */
export async function isPortAvailable(port) {
  return !(await isPortListening(port)) && (await isPortFree(port))
}

/**
 * @param {number} port
 * @param {number} timeoutMs
 */
export async function waitForPortFree(port, timeoutMs = 10_000) {
  const started = Date.now()
  for (;;) {
    if (await isPortAvailable(port)) return true
    if (Date.now() - started >= timeoutMs) return false
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
}

/**
 * Command line of a running process, or null when it is gone or cannot be read.
 * @param {number} pid
 */
export function readProcessCommandLine(pid) {
  const result =
    process.platform === 'win32'
      ? spawnSync(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`,
          ],
          { encoding: 'utf8', windowsHide: true },
        )
      : spawnSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' })
  const commandLine = result.status === 0 ? result.stdout.trim() : ''
  return commandLine || null
}

/**
 * Stops the processes recorded by the last `ui-audit:up`. A PID is only killed while it still
 * runs the recorded script: after a reboot or crash the OS may have reused it.
 * @returns {Promise<{ stopped: number[], skipped: number[], busyPorts: number[] }>}
 */
export async function stopRecordedProcesses() {
  const state = readStateJson('pids.json')
  if (!state) return { stopped: [], skipped: [], busyPorts: [] }
  const recorded = [
    { pid: state.webPid, script: state.webScript },
    { pid: state.apiPid, script: state.apiScript },
  ].filter(({ pid }) => Number.isInteger(pid))
  const stopped = []
  const skipped = []
  for (const { pid, script } of recorded) {
    if (commandLineRunsScript(readProcessCommandLine(pid), script, process.platform)) {
      killProcessTree(pid)
      stopped.push(pid)
    } else {
      skipped.push(pid)
    }
  }
  const busyPorts = []
  for (const port of [state.apiPort, state.webPort].filter(Number.isInteger)) {
    if (!(await waitForPortFree(port, stopped.length > 0 ? 10_000 : 0))) busyPorts.push(port)
  }
  fs.rmSync(pidFile, { force: true })
  return { stopped, skipped, busyPorts }
}
