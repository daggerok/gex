/// <reference lib="esnext" />
import { useEffect, useState } from 'react';
import { isPhoneScreen } from './chart-layout';

export interface PhoneScreen {
    /** A phone in portrait or landscape (isPhoneScreen). */
    phone: boolean;
    /** Height of the sticky top bar (`[data-top-bar]`) in px, 0 when it is not sticky and scrolls away. */
    topBarH: number;
}

const read = (): PhoneScreen => {
    if (typeof window === 'undefined') return { phone: false, topBarH: 0 };
    const bar = document.querySelector<HTMLElement>('[data-top-bar]');
    const topBarH = bar && window.getComputedStyle(bar).position === 'sticky' ? Math.round(bar.getBoundingClientRect().height) : 0;
    return { phone: isPhoneScreen(window.innerWidth, window.innerHeight), topBarH };
};

const same = (a: PhoneScreen, b: PhoneScreen) => a.phone === b.phone && a.topBarH === b.topBarH;

/** The screen facts the phone layout of the GEX chart needs, updated on resize and rotation. */
export function usePhoneScreen(): PhoneScreen {
    const [state, setState] = useState<PhoneScreen>(read);
    useEffect(() => {
        const update = () => setState((prev) => { const next = read(); return same(prev, next) ? prev : next; });
        update();
        window.addEventListener('resize', update);
        window.addEventListener('orientationchange', update);
        const bar = document.querySelector<HTMLElement>('[data-top-bar]');
        const ro = bar && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
        if (bar && ro) ro.observe(bar);
        return () => {
            window.removeEventListener('resize', update);
            window.removeEventListener('orientationchange', update);
            ro?.disconnect();
        };
    }, []);
    return state;
}
