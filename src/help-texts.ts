/// <reference lib="esnext" />
// The paragraphs of the ❓ help popovers (components/HelpButton.tsx), one list per card, as i18n keys. The popovers and the
// Guide (guide-words.ts) read the same lists, so the Guide never tells another story than the help next to the chart

/** the Desk toolbar ❓ (ChainTable) */
export const DESK_HELP_KEYS = ['desk.help.toolbar', 'desk.help.marks'] as const;

/** the Board ❓ (BoardView) */
export const BOARD_HELP_KEYS = ['board.help.rows', 'board.help.gex', 'board.help.delta', 'board.help.counts', 'board.help.toolbar', 'board.help.marks'] as const;

/** the GEX chart corners ❓ (GexView) */
export const GEX_HELP_KEYS = ['gex.zoom.hint', 'gex.zoom.hintMove', 'gex.zoom.hintWheel', 'gex.zoom.hintKeys', 'gex.zoom.hintZoomKeys', 'gex.help.customLevel', 'gex.help.customLevelEdit'] as const;

/** the Chart header ❓ (ChartHeader) */
export const CHART_HELP_KEYS = ['chart.help.addLevel', 'chart.help.editLevel', 'chart.help.moveLevel', 'chart.help.removeLevel'] as const;
