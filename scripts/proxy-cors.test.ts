/// <reference types="bun" />
/// <reference types="node" />
import { describe, expect, test } from 'bun:test';
import { asksPrivateNetwork, corsFor, isAllowedHost, isAllowedOrigin, isForeignPageRequest } from './proxy-cors';

describe('local proxy CORS allowlist (batch 4 item 3, owner 2026-10-25)', () => {
    test('the local app on localhost or 127.0.0.1, any port, http or https', () => {
        for (const o of ['http://localhost:1234', 'http://localhost', 'https://localhost:8443', 'http://127.0.0.1:5173', 'http://127.0.0.1']) {
            expect(isAllowedOrigin(o)).toBe(true);
        }
    });

    test('the published site exactly', () => {
        expect(isAllowedOrigin('https://daggerok.github.io')).toBe(true);
        expect(isAllowedOrigin('http://daggerok.github.io')).toBe(false);
        expect(isAllowedOrigin('https://daggerok.github.io:8443')).toBe(false);
        expect(isAllowedOrigin('https://evil.github.io')).toBe(false);
        expect(isAllowedOrigin('https://daggerok.github.io.evil.com')).toBe(false);
    });

    test('everything else is refused', () => {
        for (const o of ['null', '', 'https://example.com', 'http://localhost.evil.com', 'http://192.168.1.10:1234', 'http://[::1]:1234', 'http://0.0.0.0:1234', 'file://', 'chrome-extension://abc', 'http://localhost:1234/path', 'http://user@localhost:1234']) {
            expect(isAllowedOrigin(o)).toBe(false);
        }
    });

    test('corsFor: an allowed origin is echoed with Vary, a refused one is refused, no Origin gets no CORS headers', () => {
        expect(corsFor('http://localhost:1234')).toEqual({
            allow: true,
            headers: { 'Access-Control-Allow-Origin': 'http://localhost:1234', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': '*', Vary: 'Origin' },
        });
        expect(corsFor('https://example.com')).toEqual({ allow: false });
        expect(corsFor(null)).toEqual({ allow: true, headers: {} });
    });

    test('the private network preflight (published site -> this machine) is answered only for an allowed origin', () => {
        const pna = new Headers({ 'Access-Control-Request-Private-Network': 'true' });
        expect(asksPrivateNetwork(pna)).toBe(true);
        expect(asksPrivateNetwork(new Headers())).toBe(false);
        const site = corsFor('https://daggerok.github.io', true);
        expect(site.allow && site.headers['Access-Control-Allow-Private-Network']).toBe('true');
        expect(site.allow && site.headers['Access-Control-Allow-Origin']).toBe('https://daggerok.github.io');
        const plain = corsFor('https://daggerok.github.io');
        expect(plain.allow && 'Access-Control-Allow-Private-Network' in plain.headers).toBe(false);
        expect(corsFor('https://evil.example', true)).toEqual({ allow: false });
        expect(corsFor(null, true)).toEqual({ allow: true, headers: {} });
    });
});

describe('Host and requests of foreign pages (review G-10)', () => {
    test('only names of this machine are served on loopback, a rebound domain is not', () => {
        for (const h of ['localhost:8787', '127.0.0.1:8787', '[::1]:8787', 'LOCALHOST:8787', 'localhost', 'localhost:80']) expect({ h, ok: isAllowedHost(h) }).toEqual({ h, ok: true });
        for (const h of [null, '', 'evil.com:8787', 'localhost.evil.com:8787', '127.0.0.1.nip.io:8787', '192.168.1.10:8787', 'mac.local:8787', 'a@localhost:8787', 'localhost:8787/x']) expect({ h, ok: isAllowedHost(h) }).toEqual({ h, ok: false });
    });

    test('HOST opened to the LAN: IP addresses and .local names too, still no public domain', () => {
        for (const h of ['localhost:8787', '192.168.1.10:8787', 'mac.local:8787', '[fe80::1]:8787']) expect({ h, ok: isAllowedHost(h, true) }).toEqual({ h, ok: true });
        for (const h of ['evil.com:8787', '192.168.1.10.nip.io:8787', null]) expect({ h, ok: isAllowedHost(h, true) }).toEqual({ h, ok: false });
    });

    test('a request of another site without an Origin (an <img>) is foreign; curl, the address bar and the app are not', () => {
        expect(isForeignPageRequest(new Headers({ 'Sec-Fetch-Site': 'cross-site' }))).toBe(true);
        expect(isForeignPageRequest(new Headers())).toBe(false);
        for (const site of ['none', 'same-origin', 'same-site']) expect(isForeignPageRequest(new Headers({ 'Sec-Fetch-Site': site }))).toBe(false);
        // the published site is cross-site too, but it sends its Origin: corsFor decides
        expect(isForeignPageRequest(new Headers({ 'Sec-Fetch-Site': 'cross-site', Origin: 'https://daggerok.github.io' }))).toBe(false);
    });
});
