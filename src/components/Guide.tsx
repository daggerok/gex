/// <reference lib="esnext" />
// The Guide (owner 2026-12-04: "similarly to Stocks or investments we must add a guide for fundamentals ... and we will be
// doing the same everywhere"; workspace pattern in-app-guide, React version of fundamentals src/ui/Guide.tsx): 📖 in the top
// bar opens it. How the page works, then the reference of every level, metric and column, both found by one search field.
// A window of components/Modal.tsx: ✕, a press on the dim page and Esc close it, Tab stays inside, the focus goes back to 📖.
// The words come from guide-words.ts, which reads the same definitions the chips, tables and ❓ popovers use
import * as React from 'react';
import { useState } from 'react';
import { matches, queryWords } from '../guide';
import { GUIDE_TOPICS, guideGroups } from '../guide-words';
import { useI18n } from '../i18n';
import { Modal } from './Modal';

const MUTED = 'text-slate-500 dark:text-slate-400';

export const Guide: React.FC<{ onClose: () => void; focusBorder: string }> = ({ onClose, focusBorder }) => {
    const { t } = useI18n();
    const [query, setQuery] = useState('');
    const words = queryWords(query);
    const topics = GUIDE_TOPICS.map((g) => ({ id: g.id, title: t(g.title), body: g.body.map((k) => t(k)) })).filter((g) => matches(words, [g.title, ...g.body]));
    const groups = guideGroups(t)
        .map((g) => ({ ...g, entries: g.entries.filter((e) => matches(words, [e.key, e.name, e.text, g.title])) }))
        .filter((g) => g.entries.length);
    const search = (
        <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('guide.searchPlaceholder')}
            aria-label={t('guide.search')}
            autoComplete="off"
            spellCheck={false}
            data-guide-search
            className={`w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-sm outline-none sm:w-72 dark:border-slate-700 dark:bg-slate-800 ${focusBorder}`}
        />
    );
    return (
        <Modal title={t('guide.title')} onClose={onClose} widthClass="max-w-3xl" closeLabel={t('guide.close')} tools={search}>
            <div className="flex flex-col gap-6 text-sm leading-6" data-guide>
                {topics.length > 0 && (
                    <section className="flex flex-col gap-4" aria-labelledby="guide-how">
                        <h3 id="guide-how" className="text-base font-semibold">{t('guide.how')}</h3>
                        {topics.map((g) => (
                            <article key={g.id} className="flex flex-col gap-1.5" data-guide-topic={g.id}>
                                <h4 className="font-semibold">{g.title}</h4>
                                {g.body.map((p, i) => <p key={i} className="text-slate-700 dark:text-slate-300">{p}</p>)}
                            </article>
                        ))}
                    </section>
                )}
                {groups.length > 0 && (
                    <section className="flex flex-col gap-4" aria-labelledby="guide-reference">
                        <h3 id="guide-reference" className="text-base font-semibold">{t('guide.reference')}</h3>
                        {groups.map((g) => (
                            <div key={g.id} className="flex flex-col gap-1" data-guide-group={g.id}>
                                <h4 className="font-semibold">{g.title} <span className={`text-xs font-normal ${MUTED}`}>{g.entries.length}</span></h4>
                                {g.note && <p className={`text-xs ${MUTED}`}>{g.note}</p>}
                                <dl className="flex flex-col divide-y divide-slate-200 dark:divide-slate-800">
                                    {g.entries.map((e) => (
                                        <div key={e.key} className="flex flex-col gap-0.5 py-2" data-guide-entry={e.key}>
                                            <dt className="font-medium">{e.name}</dt>
                                            <dd className="text-slate-700 dark:text-slate-300">{e.text}</dd>
                                        </div>
                                    ))}
                                </dl>
                            </div>
                        ))}
                    </section>
                )}
                {!topics.length && !groups.length && <p className={MUTED} data-guide-empty>{t('guide.empty')}</p>}
            </div>
        </Modal>
    );
};
