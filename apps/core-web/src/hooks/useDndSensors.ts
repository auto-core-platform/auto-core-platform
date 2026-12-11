import {
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import type { KeyboardCoordinateGetter, KeyboardSensorOptions, TouchSensorOptions } from '@dnd-kit/core'

const MOUSE_SENSOR_OPTIONS = { activationConstraint: { distance: 5 } }

export const DND_GRIP_HANDLE_ATTR = 'data-dnd-grip-handle'

export function isGripHandleTouch({
  event,
}: {
  activeNode?: unknown
  event: Event
}): boolean {
  const target = event.target
  const element =
    target instanceof Element ? target : target instanceof Node ? target.parentElement : null
  return Boolean(element?.closest(`[${DND_GRIP_HANDLE_ATTR}]`))
}

const TOUCH_SENSOR_OPTIONS: TouchSensorOptions = {
  activationConstraint: { delay: 250, tolerance: 8 },
  bypassActivationConstraint: isGripHandleTouch,
}

const KEYBOARD_CANCEL_CODES = ['Escape']
const KEYBOARD_END_CODES = ['Space', 'Enter']

/** Default sensor options unless start keys or a coordinate getter are given. */
export function keyboardSensorOptions(
  startCodes?: string[],
  coordinateGetter?: KeyboardCoordinateGetter,
): KeyboardSensorOptions | undefined {
  if (!startCodes && !coordinateGetter) return undefined
  return {
    ...(coordinateGetter ? { coordinateGetter } : {}),
    ...(startCodes
      ? { keyboardCodes: { start: startCodes, cancel: KEYBOARD_CANCEL_CODES, end: KEYBOARD_END_CODES } }
      : {}),
  }
}

export interface UseDndSensorsOptions {
  enableKeyboard?: boolean
  /** Restrict the keys that pick a card up (e.g. Space only, so Enter keeps opening it). */
  keyboardStartCodes?: string[]
  keyboardCoordinateGetter?: KeyboardCoordinateGetter
}

export function useDndSensors({ enableKeyboard = true, keyboardStartCodes, keyboardCoordinateGetter }: UseDndSensorsOptions = {}) {
  const mouseSensor = useSensor(MouseSensor, MOUSE_SENSOR_OPTIONS)
  const touchSensor = useSensor(TouchSensor, TOUCH_SENSOR_OPTIONS)
  const keyboardSensor = useSensor(
    KeyboardSensor,
    keyboardSensorOptions(keyboardStartCodes, keyboardCoordinateGetter),
  )
  return useSensors(mouseSensor, touchSensor, enableKeyboard ? keyboardSensor : null)
}
