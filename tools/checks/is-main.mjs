import { realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

/** True for the file that Node was started with, also when the checkout is reached through a link. */
export function isMain(moduleUrl, startedFile = process.argv[1]) {
  return Boolean(startedFile) && pathToFileURL(realpathSync(startedFile)).href === moduleUrl
}
