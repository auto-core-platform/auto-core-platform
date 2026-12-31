/** Samples how much memory a process and all processes below it use. */
import { execFile, spawn } from 'node:child_process'

const SAMPLE_MS = 500
const WINDOWS_SAMPLE_MS = 1000
const BLOCK_END = '--'

/** Lines of "<pid> <parent pid> <memory>". */
export function parseProcessRows(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/).map(Number))
    .filter((row) => row.length === 3 && row.every(Number.isFinite))
    .map(([pid, parent, memory]) => ({ pid, parent, memory }))
}

/** Memory of `rootPid` and everything below it. Shared pages count once per process, so workers read slightly high. */
export function sumProcessTree(rows, rootPid) {
  const childrenOf = Map.groupBy(rows, (row) => row.parent)
  const seen = new Set()
  const queue = rows.filter((row) => row.pid === rootPid)
  let total = 0
  while (queue.length > 0) {
    const row = queue.pop()
    if (seen.has(row.pid)) continue
    seen.add(row.pid)
    total += row.memory
    queue.push(...(childrenOf.get(row.pid) ?? []))
  }
  return total
}

function samplePosix(onRows) {
  const sample = () =>
    execFile('ps', ['-axo', 'pid=,ppid=,rss='], { maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => {
      if (!error) onRows(parseProcessRows(stdout))
    })
  sample()
  const timer = setInterval(sample, SAMPLE_MS)
  return () => clearInterval(timer)
}

/** One PowerShell for the whole run: starting it takes longer than a sample. It ends with this process. */
function sampleWindows(onRows) {
  const script = [
    `while (Get-Process -Id ${process.pid} -ErrorAction SilentlyContinue) {`,
    'Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,WorkingSetSize |',
    "ForEach-Object { '{0} {1} {2}' -f $_.ProcessId, $_.ParentProcessId, [math]::Round($_.WorkingSetSize / 1KB) };",
    `'${BLOCK_END}'; Start-Sleep -Milliseconds ${WINDOWS_SAMPLE_MS} }`,
  ].join(' ')
  const shell = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
  })
  shell.on('error', () => {})
  let buffer = ''
  shell.stdout.setEncoding('utf8').on('data', (chunk) => {
    const blocks = (buffer + chunk).split(BLOCK_END)
    buffer = blocks.pop()
    for (const block of blocks) onRows(parseProcessRows(block))
  })
  return () => shell.kill()
}

/** Starts sampling. The returned function stops it and gives the peak in MB, or null without a sample. */
export function watchPeakMemory(rootPid, { platform = process.platform, onSample = () => {} } = {}) {
  let peakKb = 0
  const start = platform === 'win32' ? sampleWindows : samplePosix
  const stop = start((rows) => {
    peakKb = Math.max(peakKb, sumProcessTree(rows, rootPid))
    if (peakKb > 0) onSample()
  })
  return () => {
    stop()
    return peakKb > 0 ? Math.round(peakKb / 1024) : null
  }
}
