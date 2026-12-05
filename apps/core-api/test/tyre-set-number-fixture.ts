let counter = 0;

/** Unique TS-style number for direct `tyreSet.create` fixtures (service-created sets use the tenant sequence). */
export function testTyreSetNumber(): string {
  counter += 1;
  return `TS-F${String(counter).padStart(5, '0')}`;
}
