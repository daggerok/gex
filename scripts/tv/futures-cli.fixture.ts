/// <reference types="node" />
/// <reference types="bun" />
// The tv:futures CLI as its own process, for futures-cli.test.ts: every TradingView address comes from the test's local
// fake (fake-tv.ts) and the files go to a temp folder, never to api/futures. First argument: that folder; the rest: flags.
import { TV_SCAN } from './chain';
import { main } from './futures';
import { TV_HTTP } from './ws';

const [dir, ...argv] = process.argv.slice(2);
TV_HTTP.chartUrl = process.env.FAKE_TV_CHART!;
TV_HTTP.wsUrl = process.env.FAKE_TV_WS!;
TV_HTTP.proWsUrl = process.env.FAKE_TV_WS!;
TV_SCAN.url = process.env.FAKE_TV_SCAN!;
void main(argv, { dir, distDir: null, batchPauseMs: 15, batchTimeoutMs: 3000 });
