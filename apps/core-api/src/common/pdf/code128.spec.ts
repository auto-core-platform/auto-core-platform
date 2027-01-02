import { describe, expect, it } from 'vitest';
import { code128Bars, code128Svg, code128Symbols } from './code128.js';

describe('code128', () => {
  it('encodes start B, the data, the modulo-103 check digit and stop', () => {
    // 'A' is value 33 in set B: check = (104 + 33 * 1) % 103 = 34.
    expect(code128Symbols('A')).toEqual([104, 33, 34, 106]);
    // 'W:1': W=55, ':'=26, '1'=17 -> (104 + 55 + 52 + 51) % 103 = 56.
    expect(code128Symbols('W:1')).toEqual([104, 55, 26, 17, 56, 106]);
  });

  it('lays the symbols out between two quiet zones of 10 modules', () => {
    const { bars, width } = code128Bars('A');
    // 4 symbols: 3 x 11 modules and the 13-module stop.
    expect(width).toBe(10 + 33 + 13 + 10);
    expect(bars[0]).toEqual([10, 2]);
    const last = bars[bars.length - 1];
    expect(last[0] + last[1]).toBe(width - 10);
  });

  it('rejects characters set B cannot hold', () => {
    expect(() => code128Symbols('Ä')).toThrow(RangeError);
  });

  it('renders a vector SVG of the bars', () => {
    const svg = code128Svg('W:1', { height: 40, moduleWidth: 1.5 });
    expect(svg).toContain('<svg');
    expect(svg).toContain('height="40"');
    expect(svg.match(/<rect /g)!.length).toBeGreaterThan(10);
  });
});
