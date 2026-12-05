import type { ErrorEvent } from '@sentry/react'

// Scripts injected by browser features, extensions or WebViews show up as `<anonymous>` or extension frames.
const NON_APP_FILENAME = /^(?:<[^>]*>|(?:chrome|moz|safari-web|safari)-extension:)/

function isAppFrame(filename: string | undefined): boolean {
  return typeof filename === 'string' && filename !== '' && !NON_APP_FILENAME.test(filename)
}

// True when the event carries stack frames and none of them comes from an app bundle. Events without any
// stack frames are not judged here.
export function hasOnlyNonAppFrames(event: ErrorEvent): boolean {
  const frames = (event.exception?.values ?? []).flatMap((exception) => exception.stacktrace?.frames ?? [])
  return frames.length > 0 && !frames.some((frame) => isAppFrame(frame.filename))
}
