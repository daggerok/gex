/// <reference types="bun" />
/// <reference types="node" />
import { describe, expect, test } from 'bun:test';
import { AG_DOT_HOVER_RING, AG_DOT_STROKE_WIDTH, BOARD_CUP, CUSTOM_LEVEL_COLOR, DEFAULT_LEVEL_COLORS, DEFAULT_METRIC_COLORS, GEX_BAR_COLORS, GEX_LEVEL_COLORS, mergeLevelColors, OLD_OPEX_DEFAULT_COLOR, OLD_OPEX_LOW_DEFAULT_COLOR, OPEX_DAY_COLOR, OPEX_MARK_TEXT, type GexLevelKey } from './gex-colors';

describe('mergeLevelColors: saved colors survive the level key rename', () => {
  test('nothing saved or garbage -> defaults', () => {
    expect(mergeLevelColors(null)).toEqual(DEFAULT_LEVEL_COLORS);
    expect(mergeLevelColors('x')).toEqual(DEFAULT_LEVEL_COLORS);
    expect(mergeLevelColors({})).toEqual(DEFAULT_LEVEL_COLORS);
  });

  test('colors saved under the old keys land on the new keys', () => {
    const out = mergeLevelColors({ callWall: '#111111', putWall: '#222222', callWall2: '#333333', putWall2: '#444444', gammaRangeHigh: '#555555', gammaRangeLow: '#666666' });
    expect(out.maxNetGex).toBe('#111111');
    expect(out.minNetGex).toBe('#222222');
    expect(out.netGexPlus).toBe('#333333');
    expect(out.netGexMinus).toBe('#444444');
    expect(out.sumNetGexPlus).toBe('#555555');
    expect(out.sumNetGexMinus).toBe('#666666');
    expect(out.gammaFlip).toBe(DEFAULT_LEVEL_COLORS.gammaFlip);
  });

  test('a value under the new key wins over the legacy one, unchanged keys keep their value, non-strings are ignored', () => {
    const out = mergeLevelColors({ callWall: '#111111', maxNetGex: '#abcdef', spot: '#010203', maxPain: 5 });
    expect(out.maxNetGex).toBe('#abcdef');
    expect(out.spot).toBe('#010203');
    expect(out.maxPain).toBe(DEFAULT_LEVEL_COLORS.maxPain);
  });
});

describe('OPEX Low and OPEX High: the one old `opex` colour splits into two (2026-12-07)', () => {
  test('an `opex` colour still at its old default is no choice: both take their new defaults', () => {
    const out = mergeLevelColors({ ...DEFAULT_LEVEL_COLORS, opex: OLD_OPEX_DEFAULT_COLOR });
    expect([out.opexLow, out.opexHigh]).toEqual([DEFAULT_LEVEL_COLORS.opexLow, DEFAULT_LEVEL_COLORS.opexHigh]);
    expect(mergeLevelColors({ opex: '#A3E635' }).opexLow).toBe(DEFAULT_LEVEL_COLORS.opexLow); // any case
  });
  test('an OPEX Low still at its PR 290 default lime takes the new red default, a picked one stays', () => {
    expect(mergeLevelColors({ ...DEFAULT_LEVEL_COLORS, opexLow: OLD_OPEX_LOW_DEFAULT_COLOR }).opexLow).toBe('#dc2626');
    expect(mergeLevelColors({ opexLow: '#65A30D' }).opexLow).toBe('#dc2626'); // any case
    expect(mergeLevelColors({ opexLow: '#123456' }).opexLow).toBe('#123456');
  });
  test('a picked `opex` colour goes to both', () => {
    const out = mergeLevelColors({ opex: '#123456' });
    expect([out.opexLow, out.opexHigh]).toEqual(['#123456', '#123456']);
  });
  test('colours saved under the new keys win over an old `opex` one', () => {
    const out = mergeLevelColors({ opex: '#123456', opexLow: '#abcdef', opexHigh: '#fedcba' });
    expect([out.opexLow, out.opexHigh]).toEqual(['#abcdef', '#fedcba']);
    expect(mergeLevelColors({ opex: '#123456', opexHigh: '#fedcba' })).toMatchObject({ opexLow: '#123456', opexHigh: '#fedcba' });
  });
  test('no `opex` key left in the merged set', () => {
    expect(Object.keys(mergeLevelColors({ opex: '#123456' }))).not.toContain('opex');
  });
});

describe('OPEX colours: readable and apart from everything else', () => {
  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const lum = (c: number[]) => {
    const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const contrast = (a: string, b: string) => { const x = lum(rgb(a)), y = lum(rgb(b)); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const dist = (a: string, b: string) => Math.hypot(...rgb(a).map((v, i) => v - rgb(b)[i]!));
  const opex: GexLevelKey[] = ['opexLow', 'opexHigh'];

  test('red-600 and cyan-600, different from each other', () => {
    expect([GEX_LEVEL_COLORS.opexLow.hex, GEX_LEVEL_COLORS.opexHigh.hex]).toEqual(['#dc2626', '#0891b2']);
    expect(DEFAULT_LEVEL_COLORS.opexLow).not.toBe(DEFAULT_LEVEL_COLORS.opexHigh);
  });
  test('3:1 or more (WCAG 1.4.11) on the white and the slate-800 card', () => {
    for (const k of opex) for (const card of ['#ffffff', '#1e293b']) expect(contrast(GEX_LEVEL_COLORS[k].hex, card)).toBeGreaterThanOrEqual(3);
  });
  test('apart from every other level, metric and custom colour, never a sign colour', () => {
    const others = [
      ...(Object.keys(GEX_LEVEL_COLORS) as GexLevelKey[]).filter((k) => !opex.includes(k)).map((k) => GEX_LEVEL_COLORS[k].hex),
      ...Object.values(DEFAULT_METRIC_COLORS), CUSTOM_LEVEL_COLOR.hex, OPEX_DAY_COLOR, OLD_OPEX_DEFAULT_COLOR, OLD_OPEX_LOW_DEFAULT_COLOR,
    ];
    for (const k of opex) for (const o of others) expect(dist(GEX_LEVEL_COLORS[k].hex, o)).toBeGreaterThan(40);
    expect(dist(GEX_LEVEL_COLORS.opexLow.hex, GEX_LEVEL_COLORS.opexHigh.hex)).toBeGreaterThan(40);
  });
  test('the OPEX days are drawn in a neutral colour with readable pill text', () => {
    expect(opex.map((k) => GEX_LEVEL_COLORS[k].hex)).not.toContain(OPEX_DAY_COLOR);
    expect(contrast(OPEX_MARK_TEXT, OPEX_DAY_COLOR)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('AG dots v3: hollow rings in the AG line colour (owner 2026-10-25)', () => {
    test('the hover ring token differs per theme and from the default AG colour', () => {
        expect(AG_DOT_HOVER_RING.light).not.toBe(AG_DOT_HOVER_RING.dark);
        for (const ring of Object.values(AG_DOT_HOVER_RING)) expect(ring).not.toBe(DEFAULT_METRIC_COLORS.absoluteGamma);
    });
    test('the ring stroke is 1.5-2 px', () => {
        expect(AG_DOT_STROKE_WIDTH).toBeGreaterThanOrEqual(1.5);
        expect(AG_DOT_STROKE_WIDTH).toBeLessThanOrEqual(2);
    });
});

describe('default green #089981 and red #f23645 (owner 2026-10-25, TradingView up and down colours)', () => {
    test('the sign colours and the Max / Min Net GEX levels use them, the OI / Volume metric colours stay', () => {
        expect(GEX_BAR_COLORS.call).toBe('#089981');
        expect(DEFAULT_METRIC_COLORS.netGexPos).toBe('#089981');
        expect(GEX_LEVEL_COLORS.maxNetGex).toEqual({ hex: '#089981', dot: 'bg-[#089981]' });
        expect(DEFAULT_LEVEL_COLORS.maxNetGex).toBe('#089981');
        expect(GEX_BAR_COLORS.put).toBe('#f23645');
        expect(DEFAULT_METRIC_COLORS.netGexNeg).toBe('#f23645');
        expect(GEX_LEVEL_COLORS.minNetGex).toEqual({ hex: '#f23645', dot: 'bg-[#f23645]' });
        expect(DEFAULT_LEVEL_COLORS.minNetGex).toBe('#f23645');
        expect(DEFAULT_METRIC_COLORS.putOi).toBe('#ef4444');
        expect(DEFAULT_METRIC_COLORS.putVolume).toBe('#fca5a5');
        expect(DEFAULT_METRIC_COLORS.callOi).toBe('#22c55e');
        expect(DEFAULT_METRIC_COLORS.callVolume).toBe('#86efac');
    });
});

describe('Board peak and runner-up cups: gold and silver per theme (owner 2026-10-26)', () => {
  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const lum = (c: number[]) => {
    const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const contrast = (a: number[], b: number[]) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  // a tint as index.css and BoardView mix it: `pct` of the colour into the opaque table base
  const mix = (c: string, base: string, pct: number) => rgb(c).map((v, i) => Math.round(v * pct + rgb(base)[i]! * (1 - pct)));

  test('gold and silver per theme, distinct, never a sign colour', () => {
    expect(BOARD_CUP).toEqual({ gold: { light: '#a17a00', dark: '#f5c542' }, silver: { light: '#64748b', dark: '#cbd5e1' } });
    for (const theme of ['light', 'dark'] as const) expect(BOARD_CUP.gold[theme]).not.toBe(BOARD_CUP.silver[theme]);
    for (const c of [BOARD_CUP.gold, BOARD_CUP.silver].flatMap((t) => [t.light, t.dark])) expect([DEFAULT_METRIC_COLORS.netGexPos, DEFAULT_METRIC_COLORS.netGexNeg]).not.toContain(c);
  });

  test('at least 3:1 (WCAG 1.4.11) on the base, the peak tints and the ATM tint of its theme', () => {
    for (const [theme, base, atmPct] of [['light', '#ffffff', 0.22], ['dark', '#0f172a', 0.3]] as const) {
      const backs = [rgb(base), mix(DEFAULT_METRIC_COLORS.netGexPos, base, 0.16), mix(DEFAULT_METRIC_COLORS.netGexNeg, base, 0.16), mix(GEX_LEVEL_COLORS.spot.hex, base, atmPct)];
      for (const cup of [BOARD_CUP.gold[theme], BOARD_CUP.silver[theme]]) for (const back of backs) expect(contrast(rgb(cup), back)).toBeGreaterThanOrEqual(3);
    }
  });
});
