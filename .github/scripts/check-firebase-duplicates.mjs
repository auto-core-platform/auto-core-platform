import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * AUT-714: a second copy of a core `@firebase/*` package makes Auth register on one
 * `@firebase/app` and `getAuth` run on the other ("Component auth has not been registered yet").
 * Returns `{ ok, duplicates }` where duplicates maps package name -> sorted versions (>1 only).
 */
export function findFirebaseDuplicates(lock) {
  const versions = new Map()
  for (const [key, entry] of Object.entries(lock.packages ?? {})) {
    const index = key.lastIndexOf('node_modules/')
    if (index < 0) continue
    const name = key.slice(index + 'node_modules/'.length)
    if (!name.startsWith('@firebase/') || !entry.version) continue
    if (!versions.has(name)) versions.set(name, new Set())
    versions.get(name).add(entry.version)
  }
  const duplicates = {}
  for (const [name, set] of [...versions].sort(([a], [b]) => a.localeCompare(b))) {
    if (set.size > 1) duplicates[name] = [...set].sort()
  }
  return { ok: Object.keys(duplicates).length === 0, duplicates }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const lockPath = process.argv[2] ?? path.resolve('package-lock.json')
  const { ok, duplicates } = findFirebaseDuplicates(JSON.parse(readFileSync(lockPath, 'utf8')))
  if (!ok) {
    for (const [name, list] of Object.entries(duplicates)) console.error(`Duplicate ${name}: ${list.join(', ')}`)
    console.error('Regenerate the lock with npm (override/dedupe) so every @firebase/* package has one version.')
    process.exit(1)
  }
  console.log('Single version of every @firebase/* package in the lock.')
}
