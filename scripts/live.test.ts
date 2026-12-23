/// <reference types="bun" />
/// <reference types="node" />
import { describe, expect, test } from 'bun:test';
import { actionAfterCheck } from './live';

describe('actionAfterCheck', () => {
    test('a missing or expired session is renewed', () => {
        expect(actionAfterCheck('no session -> run bun run tv:session')).toBe('renew-session');
        expect(actionAfterCheck('session expired -> run bun run tv:session\n')).toBe('renew-session');
    });
    test('every other status starts the stack', () => {
        for (const line of ['ok', 'rate limited', 'error', 'no CME entitlement (OI empty)', 'no realtime CME entitlement (10 min delayed)', '']) {
            expect(actionAfterCheck(line)).toBe('start');
        }
    });
});
