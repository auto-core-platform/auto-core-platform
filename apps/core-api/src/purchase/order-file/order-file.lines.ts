/** AUT-4579: pure rules of the per-supplier-and-brand order flow. */
export type OrderChannel = 'EMAIL' | 'FILE' | 'PORTAL';

export interface OrderType {
  name: string;
  code: string;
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
  lines: { id: string; partNumber: string; quantity: string }[];
}

export function snapshotOf(
  lines: readonly OrderLineRef[],
  orderType: string | null,
): LineSnapshot {
  return {
    orderType,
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
      snapshot.lines.map((l) => [l.id, l.partNumber, l.quantity]),
    ]);
  return key(a) === key(b);
}

/** Lines or settings changed after something was uploaded: the supplier does not have this state. */
export function isNotAtSupplier(
  groups: { settingId: string; snapshot: LineSnapshot }[],
  uploads: { setting_id: string; snapshot: LineSnapshot }[],
  sent: boolean,
): boolean {
  if (uploads.length === 0) return false;
  const changed = uploads.some((upload) => {
    const group = groups.find((entry) => entry.settingId === upload.setting_id);
    return !group || !sameSnapshot(group.snapshot, upload.snapshot);
  });
  const uncovered =
    sent &&
    groups.some(
      (group) => !uploads.some((u) => u.setting_id === group.settingId),
    );
  return changed || uncovered;
}

/** Every line has a setting and every setting's current lines are confirmed. */
export function isFullyConfirmed(
  groups: { settingId: string; snapshot: LineSnapshot }[],
  uploads: { setting_id: string; snapshot: LineSnapshot }[],
  unassigned: number,
): boolean {
  return (
    unassigned === 0 &&
    groups.length > 0 &&
    groups.every((group) =>
      uploads.some(
        (upload) =>
          upload.setting_id === group.settingId &&
          sameSnapshot(group.snapshot, upload.snapshot),
      ),
    )
  );
}
