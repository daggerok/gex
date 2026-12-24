/// <reference types="bun" />
/// <reference types="node" />
import { describe, expect, test } from 'bun:test';
import { actionAfterCheck } from './live';

describe('actionAfterCheck', () => {
    test('a missing or expired session is renewed', () => {
        expect(actionAfterCheck('no session -> run ./scripts/tv/session.ts')).toBe('renew-session');
        expect(actionAfterCheck('session expired -> run ./scripts/tv/session.ts\n')).toBe('renew-session');
    });
    test('every other status starts the stack', () => {
        for (const line of ['ok', 'rate limited', 'error', 'no CME entitlement (OI empty)', 'no realtime CME entitlement (10 min delayed)', '']) {
            expect(actionAfterCheck(line)).toBe('start');
        }
    });
});
