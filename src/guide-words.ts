/// <reference lib="esnext" />
// The words of the Guide (owner 2026-12-04: "similarly to Stocks or investments we must add a guide for fundamentals ... and
// we will be doing the same everywhere"; workspace pattern in-app-guide): the topics of "How it works" and the reference.
// The tab topics end with the paragraphs of that tab's ❓ popover (help-texts.ts) and the reference is read from the same
// definitions the UI draws with: the levels of level-prefs.ts (the Levels chips' names and tooltips), the metrics of
// metric-prefs.ts (the Metrics chips), the Board columns of BoardView.tsx and the Desk columns of ChainTable.tsx (their
// header tooltips). So the Guide never tells another story than the page. Every text is an i18n key with en and ru
// (guide-words.test.ts checks both)
import { deskColumns } from './components/ChainTable';
import { BOARD_HELP_KEYS, CHART_HELP_KEYS, DESK_HELP_KEYS, GEX_HELP_KEYS } from './help-texts';
import { ALL_LEVEL_KEYS, LEVEL_LABEL_KEY, LEVEL_TOOLTIP_KEY } from './level-prefs';
import { GEX_METRICS } from './metric-prefs';
import { DEFAULT_SETTINGS } from './settings-store';
import type { SideColumnSettings } from './types';
import { BOARD_ALL_COLUMNS } from './views/BoardView';

type Tr = (key: string) => string;

export interface GuideTopicDef {
    id: string;
    /** i18n key of the title */
    title: string;
    /** i18n keys of the paragraphs */
    body: readonly string[];
}

const topic = (id: string, paragraphs: number, title = `guide.topic.${id}.title`, extra: readonly string[] = []): GuideTopicDef => ({
    id,
    title,
    body: [...Array.from({ length: paragraphs }, (_, i) => `guide.topic.${id}.p${i + 1}`), ...extra],
});

/** "How it works", in the order a newcomer meets the page */
export const GUIDE_TOPICS: readonly GuideTopicDef[] = [
    topic('gex', 3),
    topic('levels', 3),
    topic('start', 2),
    topic('expirations', 2),
    topic('desk', 1, 'tabs.desk', DESK_HELP_KEYS),
    topic('board', 1, 'tabs.board', BOARD_HELP_KEYS),
    topic('gexTab', 1, 'guide.topic.gexTab.title', GEX_HELP_KEYS),
    topic('chart', 1, 'guide.topic.chart.title', CHART_HELP_KEYS),
    topic('panels', 2),
    topic('data', 3),
    topic('asof', 2),
    topic('settings', 2),
    topic('advice', 1),
];

export interface GuideEntry {
    key: string;
    name: string;
    text: string;
}

export interface GuideGroup {
    id: string;
    title: string;
    /** a line under the group title, '' for none */
    note: string;
    entries: GuideEntry[];
}

/** every Desk column switched on: deskColumns then lists them all, the call side in table order */
const ALL_DESK_COLUMNS = Object.fromEntries(Object.keys(DEFAULT_SETTINGS.deskColumns.calls).map((k) => [k, true])) as unknown as SideColumnSettings;

/** The reference: the levels, the metrics, the Board columns and the Desk columns, with the texts of their tooltips. */
export function guideGroups(tr: Tr): GuideGroup[] {
    const metricName = (m: string) => tr(m === 'absoluteGamma' ? 'gex.metric.absoluteGammaFull' : `gex.metric.${m}`);
    const desk = deskColumns({ calls: ALL_DESK_COLUMNS, puts: ALL_DESK_COLUMNS }, tr).calls;
    return [
        {
            id: 'levels',
            title: tr('gex.sidebar.keyLevels'),
            note: tr('guide.group.levels.note'),
            entries: ALL_LEVEL_KEYS.map((k) => ({ key: k, name: tr(LEVEL_LABEL_KEY[k]), text: tr(LEVEL_TOOLTIP_KEY[k]) })),
        },
        {
            id: 'metrics',
            title: tr('gex.metric.label'),
            note: tr('guide.group.metrics.note'),
            entries: [
                ...GEX_METRICS.map((m) => ({ key: m, name: metricName(m), text: tr(`gex.metric.tooltip.${m}`) })),
                // the other view of the Net GEX chip (its switch, metric-prefs.ts netGexView)
                { key: 'netGexSplit', name: tr('gex.metric.netGexSplit'), text: tr('gex.metric.tooltip.netGexSplit') },
            ],
        },
        {
            id: 'board',
            title: tr('guide.group.board'),
            note: '',
            entries: BOARD_ALL_COLUMNS.map((c) => ({ key: c.key, name: tr(c.label), text: tr(c.tip) })),
        },
        {
            id: 'desk',
            title: tr('settings.deskColumns'),
            note: tr('guide.group.desk.note'),
            entries: desk.map((c) => ({ key: c.key, name: c.label, text: c.description })),
        },
    ];
}
