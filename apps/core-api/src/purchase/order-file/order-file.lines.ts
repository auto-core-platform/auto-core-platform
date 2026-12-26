/** AUT-4579: pure rules of the per-supplier-and-brand order flow. */
export type OrderChannel = 'EMAIL' | 'FILE' | 'PORTAL';

export interface OrderType {
  name: string;
  code: string;
  /** Another file format for orders of this type. */
  formatId?: string | null;
}

export interface SettingRef {
  id: string;
  brand_id: number | null;
  method: OrderChannel;
}

export interface OrderLineRef {
  id: string;
  lineNumber: number;
  brandId: number | null;
  brandName: string | null;
  partNumber: string;
  quantity: string;
}

export interface SettingGroup<S extends SettingRef, L extends OrderLineRef> {
  setting: S;
  lines: L[];
}

/** The setting of the brand wins over the supplier's default; lines without either are `unassigned`. */
export function groupLines<S extends SettingRef, L extends OrderLineRef>(
  lines: readonly L[],
  settings: readonly S[],
): { groups: SettingGroup<S, L>[]; unassigned: L[] } {
  const fallback = settings.find((setting) => setting.brand_id === null);
  const groups = new Map<string, SettingGroup<S, L>>();
  const unassigned: L[] = [];
  for (const line of lines) {
    const setting =
      settings.find(
        (entry) => entry.brand_id !== null && entry.brand_id === line.brandId,
      ) ?? fallback;
    if (!setting) {
      unassigned.push(line);
      continue;
    }
    const group = groups.get(setting.id) ?? { setting, lines: [] };
    group.lines.push(line);
    groups.set(setting.id, group);
  }
  return { groups: [...groups.values()], unassigned };
}

/** Whether the order is confirmed file by file instead of by the classic send / mark as sent. */
export function isPerFileOrder(
  grouped: { groups: { setting: SettingRef }[]; unassigned: unknown[] },
  settings: readonly SettingRef[],
): boolean {
  if (grouped.groups.some((group) => group.setting.method !== 'EMAIL')) {
    return true;
  }
  return (
    grouped.unassigned.length > 0 &&
    settings.some((setting) => setting.method !== 'EMAIL')
  );
}

export interface LineSnapshot {
  orderType: string | null;
  /** Missing means allowed. */
  backOrder?: boolean;
  lines: { id: string; partNumber: string; quantity: string }[];
}

export function snapshotOf(
  lines: readonly OrderLineRef[],
  orderType: string | null,
  backOrder = true,
): LineSnapshot {
  return {
    orderType,
    ...(backOrder ? {} : { backOrder }),
    lines: lines
      .map(({ id, partNumber, quantity }) => ({ id, partNumber, quantity }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  };
}

export function sameSnapshot(a: LineSnapshot, b: LineSnapshot): boolean {
  // JSON from the database may reorder object keys, so the values are compared field by field.
  const key = (snapshot: LineSnapshot) =>
    JSON.stringify([
      snapshot.orderType,
      snapshot.backOrder ?? true,
      snapshot.lines.map((l) => [l.id, l.partNumber, l.quantity]),
    ]);
  return key(a) === key(b);
}

export interface Upload {
  setting_id: string;
  snapshot: LineSnapshot;
  confirmedAt: Date;
  portalOrderNumber: string | null;
}

/** What the supplier has of one line: the newest confirmation that named it, under whatever setting. */
function atSupplier(uploads: readonly Upload[]) {
  const lines = new Map<string, { value: string; upload: Upload }>();
  const oldestFirst = [...uploads].sort(
    (a, b) => a.confirmedAt.getTime() - b.confirmedAt.getTime(),
  );
  for (const upload of oldestFirst) {
    for (const line of upload.snapshot.lines) {
      lines.set(line.id, { value: lineValue(line, upload.snapshot), upload });
    }
  }
  return lines;
}

const lineValue = (
  line: LineSnapshot['lines'][number],
  order: Pick<LineSnapshot, 'orderType' | 'backOrder'>,
) =>
  JSON.stringify([
    line.partNumber,
    line.quantity,
    order.orderType,
    order.backOrder ?? true,
  ]);

/** How the current lines of one setting compare with what was confirmed, line by line. */
export function uploadStateOf(
  settingId: string,
  current: LineSnapshot,
  uploads: readonly Upload[],
  orderLineIds: ReadonlySet<string>,
) {
  const known = atSupplier(uploads);
  const covered = current.lines.flatMap((line) => {
    const entry = known.get(line.id);
    return entry ? [{ line, ...entry }] : [];
  });
  const differs = covered.some(
    ({ line, value }) => lineValue(line, current) !== value,
  );
  const removed = uploads.some(
    (upload) =>
      upload.setting_id === settingId &&
      upload.snapshot.lines.some((line) => !orderLineIds.has(line.id)),
  );
  const complete = covered.length === current.lines.length;
  const newest = covered
    .map((entry) => entry.upload)
    .sort((a, b) => b.confirmedAt.getTime() - a.confirmedAt.getTime())[0];
  return {
    uploadedAt: complete ? (newest?.confirmedAt ?? null) : null,
    portalOrderNumber: newest?.portalOrderNumber ?? null,
    changed: differs || removed || (covered.length > 0 && !complete),
    /** Some of these lines were already ordered. */
    ordered: covered.length > 0,
    confirmed: complete && !differs,
  };
}

/** Lines changed after something was uploaded: the supplier does not have this state. */
export function isNotAtSupplier(
  lines: readonly LineSnapshot['lines'][number][],
  order: Pick<LineSnapshot, 'orderType' | 'backOrder'>,
  uploads: readonly Upload[],
  sent: boolean,
): boolean {
  if (uploads.length === 0) return false;
  const known = atSupplier(uploads);
  const current = new Set(lines.map((line) => line.id));
  const removed = [...known.keys()].some((id) => !current.has(id));
  return (
    removed ||
    lines.some((line) => {
      const entry = known.get(line.id);
      return entry ? entry.value !== lineValue(line, order) : sent;
    })
  );
}

/** Every line has a setting and the supplier has every line as it is now. */
export function isFullyConfirmed(
  lines: readonly LineSnapshot['lines'][number][],
  order: Pick<LineSnapshot, 'orderType' | 'backOrder'>,
  uploads: readonly Upload[],
  unassigned: number,
): boolean {
  const known = atSupplier(uploads);
  return (
    unassigned === 0 &&
    lines.length > 0 &&
    lines.every((line) => known.get(line.id)?.value === lineValue(line, order))
  );
}

/** An order sent without any confirmation went out the classic way and is at the supplier. */
export function wasSentClassically(status: string, uploads: number): boolean {
  return status !== 'DRAFT' && status !== 'CANCELLED' && uploads === 0;
}
