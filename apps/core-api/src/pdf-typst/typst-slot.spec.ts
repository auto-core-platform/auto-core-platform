import { describe, expect, it, vi } from 'vitest';
import { PDF_RENDER_BUSY_CODE, withTypstSlot } from './typst-slot.js';

function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
}

describe('withTypstSlot', () => {
  it('runs one compile at a time, in arrival order', async () => {
    const first = gate();
    const order: string[] = [];

    const a = withTypstSlot(async () => {
      order.push('a starts');
      await first.opened;
      order.push('a ends');
    });
    const b = withTypstSlot(async () => {
      order.push('b starts');
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(order).toEqual(['a starts']);

    first.open();
    await Promise.all([a, b]);
    expect(order).toEqual(['a starts', 'a ends', 'b starts']);
  });

  it('answers 503 after the bounded wait and lets later callers run', async () => {
    const first = gate();
    const late = vi.fn(async () => 'late');
    const holder = withTypstSlot(() => first.opened);

    await expect(withTypstSlot(late, 5)).rejects.toMatchObject({
      status: 503,
      response: { code: PDF_RENDER_BUSY_CODE },
    });
    const next = withTypstSlot(async () => 'next');
    first.open();

    await holder;
    await expect(next).resolves.toBe('next');
    expect(late).not.toHaveBeenCalled();
  });

  it('frees the slot after a failed compile', async () => {
    await expect(
      withTypstSlot(() => Promise.reject(new Error('boom'))),
    ).rejects.toThrow('boom');

    await expect(withTypstSlot(async () => 'ok')).resolves.toBe('ok');
  });
});
