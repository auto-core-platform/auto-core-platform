import { createTaskOpenRequest } from './task-open-request'

const picker = createTaskOpenRequest('acp:open-package-picker')

/** Asks the picker of one task to open (Cmd+K "add package"). */
export const requestPackagePicker = picker.request
export const consumePendingPackagePicker = picker.consume
export const onPackagePickerRequest = picker.subscribe
