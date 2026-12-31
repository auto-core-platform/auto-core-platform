/**
 * Lets heavy checks of all worktrees and agents on one computer share its memory: each run reserves its expected
 * peak in a folder of the system's temp directory, and a run that does not fit waits.
 */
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
const POLL_MS = 1000
const REMINDER_MS = 60_000

export function memoryBudgetMb(env = process.env, totalBytes = os.totalmem()) {
  const configured = Number(env.ACP_CHECK_MEMORY_MB)
  return configured > 0 ? configured : Math.floor((totalBytes / MB) * SHARE_OF_TOTAL_MEMORY)
}

/** A run that is alone always starts, also on a computer with less memory than it reserves. */
export function fitsBudget({ holders, memoryMb, budgetMb, freeMb }) {
  if (holders.length === 0) return true
  const reserved = holders.reduce((sum, holder) => sum + holder.memoryMb, 0)
  return reserved + memoryMb <= budgetMb && memoryMb <= freeMb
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

/** Reservations of running checks. Removes the files that crashed runs left behind. */
export function listHolders(directory, now = Date.now()) {
  const holders = []
  for (const entry of readdirSync(directory).filter((name) => name.endsWith('.json'))) {
    const file = path.join(directory, entry)
    const reservation = readReservation(file)
    if (isCurrent(reservation, now)) holders.push(reservation)
    else rmSync(file, { force: true })
  }
  return holders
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
    if (error.code !== 'EEXIST' && error.code !== 'EPERM') throw error
    removeAbandonedLock(lock)
    return undefined
  }
  try {
    return action()
  } finally {
    rmSync(lock, { recursive: true, force: true })
  }
}

function describeHolders(holders) {
  return holders.map((holder) => `${holder.name} (process ${holder.pid}, ${holder.memoryMb} MB)`).join(', ')
}

function tryReserve(directory, request) {
  return withLock(directory, () => {
    const holders = listHolders(directory)
    if (!fitsBudget({ ...request, holders, freeMb: os.freemem() / MB })) return { holders }
    const file = path.join(directory, `${process.pid}-${Date.now()}.json`)
    writeFileSync(file, JSON.stringify({ name: request.name, pid: process.pid, memoryMb: request.memoryMb, since: Date.now() }))
    return { file }
  })
}

/** Waits until the memory fits, then returns the function that gives it back. */
export async function reserveMemory({ name, memoryMb }, options = {}) {
  const directory = options.directory ?? path.join(os.tmpdir(), 'acp-heavy-checks')
  const budgetMb = options.budgetMb ?? memoryBudgetMb()
  const log = options.log ?? console.error
  mkdirSync(directory, { recursive: true })
  let nextReminder = 0
  for (;;) {
    const attempt = tryReserve(directory, { name, memoryMb, budgetMb })
    if (attempt?.file) return () => rmSync(attempt.file, { force: true })
    if (attempt && Date.now() >= nextReminder) {
      log(`${name} waits for memory. Running: ${describeHolders(attempt.holders)}`)
      nextReminder = Date.now() + REMINDER_MS
    }
    await sleep(options.pollMs ?? POLL_MS)
  }
}
