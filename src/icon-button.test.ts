/// <reference types="bun" />
/// <reference types="node" />
import { describe, expect, test } from 'bun:test';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Icon } from './components/Icon';
import { ICON_SIZE, IconButton } from './components/IconButton';
import { translate } from './i18n';

// Export and Import as icons (owner 2026-12-04, workspace pattern docs/patterns/export-import-icons): the button holds only
// the drawing, the words are the tooltip (Tip) and the same words are the aria-label

const render = (label: string, icon: React.ReactElement, disabled = false): string =>
    renderToStaticMarkup(React.createElement(IconButton, { label, onClick: () => undefined, disabled, 'data-test-button': true, children: icon }));
const buttonOf = (html: string): string => html.slice(html.indexOf('<button'), html.indexOf('</button>') + '</button>'.length);
const textOf = (html: string): string => html.replace(/<[^>]*>/g, '').trim();

describe('IconButton', () => {
    test('holds an svg, no text, the label as aria-label', () => {
        const html = buttonOf(render('Download: 3 days as one zip', React.createElement(Icon.Export, { className: ICON_SIZE })));
        expect(html).toContain('<svg');
        expect(html).toContain('aria-label="Download: 3 days as one zip"');
        expect(html).toContain('data-test-button="true"');
        expect(textOf(html)).toBe('');
        expect(html).not.toContain(' title=');
    });

    test('disabled stays shown, faded', () => {
        const html = buttonOf(render('Download: select the days first', React.createElement(Icon.Export, { className: ICON_SIZE }), true));
        expect(html).toContain('disabled=""');
        expect(html).toContain('disabled:opacity-40');
    });

    test('Export is the tray with the arrow down, Import the arrow up', () => {
        const exp = renderToStaticMarkup(React.createElement(Icon.Export, { className: ICON_SIZE }));
        const imp = renderToStaticMarkup(React.createElement(Icon.Import, { className: ICON_SIZE }));
        expect(exp).toContain('d="M7 10l5 5 5-5"');
        expect(imp).toContain('d="M17 8l-5-5-5 5"');
        expect(exp).toContain('aria-hidden="true"');
        expect(exp).toContain('size-[18px]');
    });
});

describe('backtest Import and Download labels', () => {
    test('start with the verb, the count stays in the label', () => {
        expect(translate('bt.import.title', 'en')).toStartWith('Import: ');
        expect(translate('bt.import.title', 'ru')).toStartWith('Импорт: ');
        expect(translate('bt.manager.downloadNone', 'en')).toStartWith('Download: ');
        expect(translate('bt.manager.downloadOne', 'en')).toStartWith('Download: ');
        expect(translate('bt.manager.downloadMany', 'en', { n: 3 })).toBe('Download: 3 days as one zip');
        expect(translate('bt.manager.downloadMany', 'ru', { n: 3 })).toBe('Скачать: выбранные дни (3) одним zip');
        for (const key of ['bt.manager.downloadNone', 'bt.manager.downloadOne', 'bt.manager.downloadMany']) expect(translate(key, 'ru')).toStartWith('Скачать: ');
    });
});
