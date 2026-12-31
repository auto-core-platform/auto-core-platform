/**
 * Lets heavy checks of all worktrees and agents on one computer share its memory: each run reserves its expected
 * peak in a folder of the system's temp directory, and a run that does not fit waits for its turn.
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const MB = 1024 * 1024
/** The rest stays free for the editor, the browser and the system. */
const SHARE_OF_TOTAL_MEMORY = 0.6
/** A crashed run can leave its files behind. A new process can get its id, so age ends a reservation as well. */
const MAX_RESERVATION_AGE_MS = 2 * 60 * 60 * 1000
/** The lock only covers a few file operations. */
const MAX_LOCK_AGE_MS = 10_000
const LOCK_TIMEOUT_MS = 60_000
/** A check needs about this long to reach its peak. */
const GROWTH_MS = 60_000
const POLL_MS = 1000
const REMINDER_MS = 60_000

export function memoryBudgetMb(env = process.env, totalBytes = os.totalmem()) {
  const configured = Number(env.ACP_CHECK_MEMORY_MB)
  return configured > 0 ? configured : Math.floor((totalBytes / MB) * SHARE_OF_TOTAL_MEMORY)
}

/** Memory that is free now and that no check which has just started is about to use. */
export function freeForNewRun(holders, freeMb, now = Date.now()) {
  const growing = holders.filter((holder) => now - holder.startedAt < GROWTH_MS)
  return growing.reduce((free, holder) => free - holder.memoryMb, freeMb)
}

/** A run that is alone always starts, also on a computer with less memory than it reserves. */
export function fitsBudget({ holders, memoryMb, budgetMb, freeMb }) {
  if (holders.length === 0) return true
  const reserved = holders.reduce((sum, holder) => sum + holder.memoryMb, 0)
  return reserved + memoryMb <= budgetMb && memoryMb <= freeForNewRun(holders, freeMb)
}

function isAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: the process exists but belongs to another user.
    return error.code === 'EPERM'
  }
}

function readReservation(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function isCurrent(reservation, now) {
  return reservation !== null && isAlive(reservation.pid) && now - reservation.since < MAX_RESERVATION_AGE_MS
}

/** Running and waiting checks, oldest first. Removes the files that crashed runs left behind. */
export function listRequests(directory, now = Date.now()) {
  const requests = []
  for (const entry of readdirSync(directory).filter((name) => name.endsWith('.json'))) {
    const file = path.join(directory, entry)
    const reservation = readReservation(file)
    if (isCurrent(reservation, now)) requests.push({ ...reservation, file })
    else rmSync(file, { force: true })
  }
  return requests.sort((a, b) => a.since - b.since || a.pid - b.pid)
}

function removeAbandonedLock(lock) {
  try {
    if (Date.now() - statSync(lock).mtimeMs > MAX_LOCK_AGE_MS) rmSync(lock, { recursive: true, force: true })
  } catch {
    // Already released.
  }
}

/** Runs `action` while no other process does. Returns undefined when another one holds the lock. */
function withLock(directory, action) {
  const lock = path.join(directory, 'lock')
  try {
    mkdirSync(lock)
  } catch (error) {
    // Windows answers EPERM while another process is just removing the folder.
    if (error.code !== 'EEXIST' && !(error.code === 'EPERM' && process.platform === 'win32')) throw error
    removeAbandonedLock(lock)
    return undefined
  }
  try {
    return action()
  } finally {
    rmSync(lock, { recursive: true, force: true })
  }
}

/** macOS counts reclaimable cache as used, so the number says nothing there and only the budget applies. */
function readFreeMb() {
  return process.platform === 'darwin' ? Number.POSITIVE_INFINITY : os.freemem() / MB
}

function describe(requests) {
  return requests.map((request) => `${request.name} (process ${request.pid}, ${request.memoryMb} MB)`).join(', ')
}

/** Starts the request when it is the oldest waiting one and fits. Otherwise returns what it waits for. */
function tryStart(directory, ticket, file, budgetMb) {
  return withLock(directory, () => {
    const others = listRequests(directory).filter((request) => request.file !== file)
    const holders = others.filter((request) => request.startedAt)
    const isNext = !others.some((request) => !request.startedAt && request.since < ticket.since)
    if (!isNext || !fitsBudget({ holders, memoryMb: ticket.memoryMb, budgetMb, freeMb: readFreeMb() })) {
      return { waitsFor: others }
    }
    writeFileSync(file, JSON.stringify({ ...ticket, startedAt: Date.now() }))
    return { started: true }
  })
}

function createReporter(name, directory, log) {
  let nextReminder = 0
  let lastAnswer = Date.now()
  return (attempt) => {
    if (attempt) lastAnswer = Date.now()
    else if (Date.now() - lastAnswer > LOCK_TIMEOUT_MS) throw new Error(`Cannot lock ${directory}. Delete the folder and try again.`)
    if (!attempt || Date.now() < nextReminder) return
    log(`${name} waits for memory. Before it: ${describe(attempt.waitsFor)}`)
    nextReminder = Date.now() + REMINDER_MS
  }
}

/** Waits until the memory fits, in the order of arrival. Returns the function that gives the memory back. */
export async function reserveMemory({ name, memoryMb }, options = {}) {
  const directory = options.directory ?? path.join(os.tmpdir(), 'acp-heavy-checks')
  const budgetMb = options.budgetMb ?? memoryBudgetMb()
  const report = createReporter(name, directory, options.log ?? console.error)
  const ticket = { name, pid: process.pid, memoryMb, since: Date.now() }
  const file = path.join(directory, `${randomUUID()}.json`)
  const release = () => rmSync(file, { force: true })
  mkdirSync(directory, { recursive: true })
  writeFileSync(file, JSON.stringify(ticket))
  try {
    for (;;) {
      options.signal?.throwIfAborted()
      const attempt = tryStart(directory, ticket, file, budgetMb)
      if (attempt?.started) return release
      report(attempt)
      await sleep(options.pollMs ?? POLL_MS, undefined, { signal: options.signal })
    }
  } catch (error) {
    release()
    throw error
  }
}
