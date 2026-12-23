/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { chartLayout, COMPACT_CHART_MAX_PX, fmtAxisShort, isPhoneScreen, OPEX_DATE_PILL_MIN_PX, opexDensity, phoneChartHeight, SESSIONS_PER_MONTH, spotWindow } from './chart-layout';

describe('chartLayout', () => {
    test('a phone wide box is compact, a desktop one and an unmeasured one are not', () => {
        expect(chartLayout(335).compact).toBe(true);
        expect(chartLayout(COMPACT_CHART_MAX_PX - 1).compact).toBe(true);
        expect(chartLayout(COMPACT_CHART_MAX_PX).compact).toBe(false);
        expect(chartLayout(1100).compact).toBe(false);
        expect(chartLayout(0).compact).toBe(false);
    });
    test('the desktop sizes are the ones the chart always had', () => {
        const wide = chartLayout(1100);
        expect(wide.margin).toEqual({ top: 24, right: 16, bottom: 110, left: 8 });
        expect([wide.yAxisWidth, wide.secondaryWidth, wide.xAxisHeight, wide.tickFont, wide.yTickCount, wide.strikeLabelPx]).toEqual([64, 100, 30, 12, 8, 70]);
        expect([wide.legend, wide.strikesCaption, wide.defaultStrikes, wide.levelLabels, wide.levelLabelMinGapPx]).toEqual([true, true, 0, 'below', 18]);
    });
    test('a phone in landscape is compact although its box is wide, a desktop box is not', () => {
        expect(chartLayout(820, true).compact).toBe(true);
        expect(chartLayout(820, false).compact).toBe(false);
        expect(chartLayout(0, true).compact).toBe(false);
    });
    test('the compact layout keeps nothing under the strike axis, the level labels go inside the plot', () => {
        const c = chartLayout(380);
        expect(c.margin.bottom).toBe(0);
        expect(c.levelLabels).toBe('inside');
        expect(c.xAxisHeight).toBeLessThan(chartLayout(1100).xAxisHeight);
    });
    test('the strikes a phone opens on grow with the box, odd so the spot strike is centred, 21 to 81', () => {
        expect(chartLayout(380).defaultStrikes).toBe(43);
        expect(chartLayout(820, true).defaultStrikes).toBe(81);
        expect(chartLayout(150).defaultStrikes).toBe(21);
        expect(chartLayout(1100).defaultStrikes).toBe(0);
    });
    test('the compact plot keeps at least 70% of a 335 px box', () => {
        const c = chartLayout(335);
        const plot = 335 - c.margin.left - c.margin.right - 2 * c.yAxisWidth - 1 - 1;
        expect(plot / 335).toBeGreaterThan(0.7);
        expect(c.legend).toBe(false);
        expect(c.strikesCaption).toBe(false);
    });
});

describe('isPhoneScreen', () => {
    test('the short side decides, in both orientations', () => {
        expect(isPhoneScreen(393, 852)).toBe(true);
        expect(isPhoneScreen(852, 393)).toBe(true);
        expect(isPhoneScreen(932, 430)).toBe(true);
        expect(isPhoneScreen(1024, 768)).toBe(false);
        expect(isPhoneScreen(1440, 900)).toBe(false);
        expect(isPhoneScreen(0, 0)).toBe(false);
    });
});

describe('phoneChartHeight', () => {
    test('the small viewport minus the sticky bar and the card frame, never below the minimum', () => {
        expect(phoneChartHeight(63, 40)).toBe('max(200px, calc(100svh - 103px))');
        expect(phoneChartHeight(0, 39.6, 120)).toBe('max(120px, calc(100svh - 40px))');
    });
});

describe('fmtAxisShort', () => {
    test('at most two digits before the unit below ten, whole numbers from ten', () => {
        expect(fmtAxisShort(21_410_000)).toBe('21M');
        expect(fmtAxisShort(7_170_000)).toBe('7.2M');
        expect(fmtAxisShort(40_000_000)).toBe('40M');
        expect(fmtAxisShort(2_000_000_000)).toBe('2B');
        expect(fmtAxisShort(1_500)).toBe('1.5K');
        expect(fmtAxisShort(52)).toBe('52');
        expect(fmtAxisShort(0.5)).toBe('0.5');
    });
    test('sign, zero and rounding up to the next unit', () => {
        expect(fmtAxisShort(-830_160, true)).toBe('-830K');
        expect(fmtAxisShort(15_170_000, true)).toBe('+15M');
        expect(fmtAxisShort(0, true)).toBe('0');
        expect(fmtAxisShort(0.01)).toBe('0');
        expect(fmtAxisShort(999_600)).toBe('1M');
        expect(fmtAxisShort(NaN)).toBe('');
    });
});

describe('spotWindow', () => {
    const strikes = Array.from({ length: 301 }, (_, i) => 550 + i); // 550..850
    test('count strikes centred on the spot with half a gap on each side', () => {
        expect(spotWindow(strikes, 728.32, 41)).toEqual([707.5, 748.5]);
    });
    test('clamped at the ends of the chain', () => {
        expect(spotWindow(strikes, 551, 41)).toEqual([549.5, 590.5]);
        expect(spotWindow(strikes, 900, 41)).toEqual([809.5, 850.5]);
    });
    test('null when there is nothing to narrow', () => {
        expect(spotWindow(strikes.slice(0, 41), 560, 41)).toBeNull();
        expect(spotWindow(strikes, null, 41)).toBeNull();
        expect(spotWindow(strikes, NaN, 41)).toBeNull();
    });
});

describe('opexDensity: the OPEX marks thin out as the candles get dense', () => {
    test('date pills from 44 px between two OPEX verticals on', () => {
        expect(opexDensity(OPEX_DATE_PILL_MIN_PX).datePills).toBe(true);
        expect(opexDensity(OPEX_DATE_PILL_MIN_PX - 0.1).datePills).toBe(false);
        // 6M on a 1440 px chart (about 10 px a bar) and on a phone (about 2.6 px a bar): pills; All, ten years (0.5 px a bar): none
        expect(opexDensity(10 * SESSIONS_PER_MONTH).datePills).toBe(true);
        expect(opexDensity(2.6 * SESSIONS_PER_MONTH).datePills).toBe(true);
        expect(opexDensity(0.5 * SESSIONS_PER_MONTH).datePills).toBe(false);
    });
    test('fainter verticals below 12 px a month, taken segments under 4 px left out at any density', () => {
        expect(opexDensity(11.9).verticalAlpha).toBe(0.25);
        expect(opexDensity(12).verticalAlpha).toBe(0.55);
        expect(opexDensity(5).minTakenPx).toBe(4);
        expect(opexDensity(500).minTakenPx).toBe(4);
    });
});
