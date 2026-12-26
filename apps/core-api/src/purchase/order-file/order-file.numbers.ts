/** AUT-4579: the file counter and the manufacturer's short order number of an order file. */

/** Numbers of one order file that stay the same on every download. */
export interface FileNumbers {
  fileCounter: number;
  shortNumber: number | null;
}

export interface ShortRange {
  short_number_from: number | null;
  short_number_to: number | null;
  last_short_number: number | null;
  /** The highest number of the range already in a stored file of this supplier and brand. */
  used_short_number: number | null;
}

/**
 * The next free short number; `null` without a range or once it is used up. A changed range continues after the
 * numbers already sent that it contains, so none is sent twice.
 */
export function nextShortNumber(range: ShortRange): number | null {
  const { short_number_from: from, short_number_to: to } = range;
  if (from === null || to === null) return null;
  const sent = [range.last_short_number, range.used_short_number].filter(
    (value): value is number => value !== null && value >= from && value <= to,
  );
  const next = sent.length ? Math.max(...sent) + 1 : from;
  return next <= to ? next : null;
}

type NumberedFile = {
  setting_id: string;
  file_counter: number;
  short_number: number | null;
};

/** What the files of this order already carry for a setting; `files` come newest first. */
export function storedNumbers(
  files: readonly NumberedFile[],
  settingId: string,
): FileNumbers | undefined {
  const own = files.filter((file) => file.setting_id === settingId);
  if (own.length === 0) return undefined;
  return {
    fileCounter: own[0].file_counter,
    shortNumber:
      own.find((file) => file.short_number !== null)?.short_number ?? null,
  };
}

/** A downloaded order keeps its numbers; what it does not have yet is shown as the next one. */
export function numbersFor(
  files: readonly NumberedFile[],
  setting: ShortRange & { id: string; last_file_counter: number },
): FileNumbers {
  const stored = storedNumbers(files, setting.id);
  return {
    fileCounter: stored?.fileCounter ?? setting.last_file_counter + 1,
    shortNumber: stored?.shortNumber ?? nextShortNumber(setting),
  };
}
