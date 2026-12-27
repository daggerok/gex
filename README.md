# GEX [![CI](https://github.com/daggerok/gex/actions/workflows/ci.yaml/badge.svg)](https://github.com/daggerok/gex/actions/workflows/ci.yaml)

Options GEX board in English and Russian: enter a ticker, pick expirations and see the **Calls | Strike | Puts** chain, a per-strike **Board**, **GEX** (gamma exposure by strike with key levels) and a price **Chart**. Live at https://daggerok.github.io/gex/ - data comes live through a local proxy on your computer, otherwise from the cache published with the site

<a id="toc"></a>

- [Contents](#english)
  - [How to use](#how-to-use)
  - [Features](#features)
  - [Getting started](#getting-started)
  - [TradingView rounds by hand](#tradingview-rounds)
- [Оглавление](#russian)
  - [Как пользоваться](#kak-polzovatsya)
  - [Возможности](#vozmozhnosti)
  - [Запуск для разработки](#zapusk)
  - [Раунды TradingView вручную](#raundy-tradingview)

---

<a id="english"></a>

<a id="how-to-use"></a>
## How to use

1. Open https://daggerok.github.io/gex/ (or run `bun run live` locally to get live data; Ctrl+C stops everything), type a ticker and press Enter
2. Pick expirations in the panel next to the tabs, all tabs share the same selection
3. Tabs: Desk (the options chain), Board (one row per strike), GEX (gamma exposure by strike with levels) and Chart (candles with the same levels)
4. 📖 in the top bar opens the Guide: how everything works and a searchable reference of every level, metric and column

[back to contents](#toc)

<a id="features"></a>
## Features

**Ticker and expirations**
- Search a ticker or a company name with suggestions, press Enter to load it
- Suggestions mark valid tickers that have no listed options with `(no options)`
- The empty search field hints at the main indices, ETFs and mega caps
- Pick one, several or all expirations in a panel next to the tabs, with All and Reset
- Each expiration chip shows its share of the open interest, and the same selection is used on every tab
- Nothing loads on page open except the ticker you had open last time
- When a ticker does not load, every tab says why and offers Retry
- A strike with neither open interest nor volume in the data is left out of the GEX chart and the Board; when the whole selection has none, GEX, Board and Chart say so

**Data source**
- A ticker opens from the cache published with the site; with the local proxy running, stocks and indices then stream from your TradingView account, 15 minutes delayed, also on the published site. The stream covers expirations within 42 days and strikes within 6% of the price (at least the 10 nearest), the rest stays from the cache
- With the proxy a ticker that is not in the cache loads from TradingView, and so do the daily candles
- A label next to the ticker says where the data came from (`TV 15m delayed`, `CACHE 2026-10-23`) and its tooltip says why live is off
- An Auto switch in the top bar turns the proxy discovery on or off
- Settings -> Data source -> Advanced fixes one source (always cache, or one provider) and sets the proxy URL
- Futures `/ES`, `/NQ`, `/YM`, `/RTY` run live through your TradingView account with the local proxy
- A local round on your machine takes daily candles and part of the open interest, volume and last from your TradingView account, the rest from Yahoo

**Desk tab**
- The Calls | Strike | Puts chain with bid, mid, ask, IV, volume, open interest and greeks
- One section per selected expiration with sticky headers, collapse and expand all or one section
- A date with two contracts per strike (SPX and SPXW, NDX and NDXP, RUT and RUTW) has a section for each, named in its header
- The at-the-money row is highlighted and centered after a load
- Scroll marks next to the scrollbar jump to each expiration, the at-the-money row and the peak rows
- Columns per side are chosen in Settings, including higher-order greeks
- The tooltip of an open interest cell names the day it was last changed

**Board tab**
- One row per strike: Net GEX, Abs GEX, notional delta, open interest and volume (total, call, put), put/call ratios and the share of Abs GEX
- A gold cup marks the peak and a silver cup the runner-up of each column, peak rows are tinted by the Net GEX sign
- Scroll marks for the tinted rows and the at-the-money row

**GEX tab**
- Gamma exposure by strike: Net GEX bars, or call GEX up and put GEX down with the switch in the Net GEX chip
- Bars are as wide as the regular strike step; an adjusted strike (QQQ 604.78 next to 605) shares the place of its neighbour
- An absolute gamma line with a ring at every strike, other metrics as lines, levels as labelled vertical lines
- A sidebar with the Cursor card, the totals (Total Net GEX with its regime, total gamma, open interest, volume, put/call) and the Levels table
- A Values table under the chart shows each metric at every level
- Smooth zoom and pan on the strike axis with buttons, wheel, trackpad pinch, drag and keys: every step is a share of what is in view and glides, the zoom follows the cursor, remembered per ticker
- The chart opens on the spot view: the spot price in the middle, about 2.3% of the spot each side, the height fitted to the biggest bar in view; Reset returns to it, zooming out shows all strikes
- Drag the numbers of an axis to zoom it, like on TradingView: a value axis up or down, the strike axis right or left; double click on an axis resets only that axis
- Vertical zoom also with Shift held on the plus and minus buttons: every bar and the AG line grow or shrink together, Reset sets the height back; once zoomed in, the up and down arrow buttons, Shift + Up and Shift + Down and dragging move the chart up and down
- Keys on the chart: R reloads the open ticker, F toggles full screen

**Chart tab**
- Daily candles with the same levels as price lines
- Range buttons 1M, 3M, 6M, 1Y and All
- The crosshair snaps to the open, high, low or close
- OPEX Low and OPEX High: the low and the high of every monthly options expiration day as dotted segments, with a dated line at each OPEX day and at the next one
- Hover or tap an OPEX segment for its day, price and when it was traded beyond

**Metrics and Levels panels**
- Metric chips: Net GEX, absolute gamma, call and put open interest, call and put volume, put/call by open interest and by volume
- Level chips: Max Net GEX, Min Net GEX, Net GEX+ and -, 75% Sum Net GEX+ and -, Gamma Flip, Zero GEX, Max Pain, Spot, Max AG, OPEX Low, OPEX High and Sigma
- Zero GEX is drawn as a line or as a band, Sigma as percent steps or statistical sigma
- Show or hide each chip, change each colour, Reset brings the defaults back

**Custom levels**
- Add your own named level with a right click, two-finger click or long press on the GEX or Chart plot
- Edit, rename, recolor or delete it, drag it on the Chart tab, show or hide it with its chip
- Stored per ticker in the browser

**Backtest (As of)**
- Open an archived day or a backup from the top bar and every tab reads that snapshot
- Import a zip, create a backup of chosen tickers, download or remove what the browser holds
- A banner shows the backtest and one click goes back to the latest data

**Settings, Guide and layout**
- Light, dark or system theme, two colour palettes, English and Russian interface
- Settings: data source, Desk columns, backtest data, clearing the cached data and settings (your own levels stay)
- A Guide opens from the top bar with a search over every level, metric and column
- Full screen for a chart with the F key or its button, pinch zoom and long press on touch screens
- Content fades out softly where the Desk, the Board, the sidebar and the windows scroll under a still edge
- Everything you choose is remembered in the browser only

**Data and automation**
- GitHub Actions refresh the cache of the 27 default tickers and the rest of the cached tickers, and deploy the site
- A local data runner on a Mac keeps the hourly refreshes going (`./scripts/data-local.ts setup`)
- After its push the runner squashes the data commits at the tip of `main`: 10 in a row become one, after 16:30 New York time 2 are enough (`SQUASH_AFTER=N` changes the limit, 0 = never); code commits are never rewritten
- Daily archive zips and on-demand backtest backups
- A data run repeats until Ctrl-C with `--watch`, with a pause of N minutes between runs with `--interval=N`
- `./scripts/status.ts` shows what runs: app, proxy, TradingView live mode, data runner

[back to contents](#toc)

<a id="getting-started"></a>
## Getting started

```bash
git clone https://github.com/daggerok/gex.git && cd gex
bun install -E
bun run all     # app on http://localhost:1234 and the local proxy on http://localhost:8787, Ctrl+C stops both
bun test        # unit tests
bun run build   # production build
```

- Stack: React 19, TypeScript, Tailwind CSS v4, Recharts, lightweight-charts, Parcel 2, Bun; `bun run app` or `bun run proxy` start one part, `./scripts/status.ts` shows what runs
- Data: `scripts/options-data.ts` writes `api/options/*.json` from Cboe, Yahoo and NASDAQ; by hand `TICKERS="PLTR HOOD" ./scripts/options-data.ts`. Greeks Cboe did not give are computed there with Black-Scholes at the time of the quotes (outside the session the last close) and marked `greeksSource: "black-scholes"`; VIX and VXN are left without them
- Updates: GitHub Actions refresh the cache, `./scripts/data-local.ts setup` starts the same hourly refreshes on a Mac (`./scripts/data-local.ts status`); every push to `main` deploys through `github-pages.yml`
- Flags of both data scripts (`-h` for help): `-l N` (`--limit N`, for tests: at most N tickers in the whole run, sets `MAX_FETCHES`, `CHART_MAX_FETCHES` and `ROTATE_STALE=0`) and `-p N` (`--parallel N`, `CONCURRENCY`), e.g. `./scripts/options-data.ts -l 3` or `./scripts/data-local.ts run partial -l 3 -p 2`; a limited `data:run` commits and deploys nothing and discards the data it wrote; `./scripts/data-local.ts run partial --no-push` commits what a manual run commits but does not push, request the Pages deploy or reset the runner, so the commit stays in the runner worktree (push it with `git -C <runner> push origin HEAD:main`; the next run refuses until it is pushed or dropped)
- Live locally: `bun run live` checks the TradingView session (renews it from Chrome when missing or expired), then starts the app (port 1234, `APP_PORT`) and the proxy (port 8787, `PORT`) together; Ctrl+C stops both, `./scripts/status.ts` shows what runs
- Futures live mode by steps: `./scripts/tv/session.ts` saves your TradingView session outside the repository, `./scripts/tv/check.ts` tests it
- Local cache from your TradingView session: `./scripts/data-local.ts run partial --tradingview` reads the default tickers and the futures /ES, /NQ, /YM and /RTY (every option value from TradingView) once: greeks, IV, bid, ask, the price and the daily candles from TradingView, open interest, volume and last of the nearest expirations too (18,000 contracts a round: one expiration of every ticker, then more of SPY, QQQ and SPX, then of the others), Yahoo for what TradingView did not give, nothing from Cboe. Open interest counts as TradingView's only from the previous trading day on, an expiration with less than 95% of such values takes it from Yahoo. The files go only to the gitignored `dist/` (each one names its `sources`), never to `api/`, a commit or the site, unless you add `--publish`. Run `bun run app` next to it and choose Settings -> Data source -> Advanced -> Source -> Always cache; an open page takes a newer file within 2 minutes. A ticker line says `updated` when its options or candles changed since the last round, else `unchanged` (only the time of the check is new). It stops with an error when TradingView is not signed in (`./scripts/tv/session.ts`) and pauses for 15 minutes or more after a 429 or 403
- Publish that data when you need it: `./scripts/data-local.ts run partial --tradingview --publish` commits and pushes the tickers of the round to this public repository, folds the data commits and deploys the site. It runs on your machine only, never on GitHub Actions. A round to publish takes the candles, volume and last from Yahoo only. Open interest is TradingView's for a contract stamped with the newest published day (6:30 New York of the last trading day), within the same 18,000 contracts a round, shared the same way; every other contract keeps Yahoo's, which carries no date. Nothing is deleted: every other ticker keeps its files, and a ticker of the round keeps the later expirations the round did not read. A run without `--tradingview` never asks for or changes the futures, and changes only the tickers it is asked for. For an hour after the last round GitHub's own refreshes leave the published tickers alone (`api/tradingview.json`), then Cboe and Yahoo take over again. Own tickers: `DEFAULT_TICKERS="TSLA PLTR"` (only these) or `TICKERS="TSLA PLTR"` (on top of the default list)
- Before a PR: `bun test`, `bun run test:e2e`, `bun run build` pass, `api/` has no changes you did not mean, every UI string has `en` and `ru` in `src/i18n.tsx`
- The data workflow and the local runner can squash data commits at the tip of `main`: start work with `git fetch origin && git switch -c <branch> origin/main`

<a id="tradingview-rounds"></a>
### TradingView rounds by hand

All four index families with their ETFs and futures (the Dow index options are `DJX`, `DJI` has none):

| Family | Index | ETF | Future |
|---|---|---|---|
| S&P 500 | `SPX` | `SPY` | `/ES` |
| Nasdaq 100 | `NDX` | `QQQ` | `/NQ` |
| Dow Jones | `DJX` | `DIA` | `/YM` |
| Russell 2000 | `RUT` | `IWM` | `/RTY` |

Sign in once with `./scripts/tv/session.ts`, then pick a run:

```bash
# try it: one ticker, local only, nothing committed or published
DEFAULT_TICKERS="SPY" ./scripts/data-local.ts run partial --tradingview

# one ticker and one future, local only
DEFAULT_TICKERS="SPY /ES" ./scripts/data-local.ts run partial --tradingview

# all of them, published to the public site
DEFAULT_TICKERS="SPX SPY NDX QQQ /ES /NQ /YM DIA DJX /RTY IWM RUT" ./scripts/data-local.ts run partial --tradingview --publish

# round after round until Ctrl-C, the next one starts at once (30 s after a failed one)
DEFAULT_TICKERS="SPY /ES" ./scripts/data-local.ts run partial --tradingview --watch

# the same with 5 minutes between rounds
DEFAULT_TICKERS="SPY /ES" ./scripts/data-local.ts run partial --tradingview --watch --interval=5
```

- `--watch` repeats a `data:run` job and `--interval=N` sets the pause in minutes after each run ends (default 0: the next run starts at once, 30 s after a failed or skipped one). A failed run does not stop the loop

- `DEFAULT_TICKERS` replaces the default list, so a future is read only when you name it
- Only one round runs at a time: a second one started meanwhile fails with `another TradingView round is running`
- To see a local round, run `bun run app` and choose Settings -> Data source -> Advanced -> Source -> Always cache

How to read a ticker line, e.g. `4/8 QQQ updated source=tradingview expirations=23 quotes=8038 greeks=8038 oi=6038:mixed chart=tradingview yahooOnly=0 scans=2 in=4.9s`:

| Field | Meaning |
|---|---|
| `4/8` | place of the ticker in your list, lines are printed as tickers finish |
| `updated`, `unchanged`, `failed` | options or candles differ from the previous round, are the same, or the ticker was not read (the reason follows) |
| `expirations`, `quotes` | expiration dates and contracts read |
| `greeks` | contracts with gamma |
| `oi` | contracts with open interest, then where it came from: `tradingview`, `yahoo` or `mixed` |
| `chart` | source of the daily candles: `tradingview` or `yahoo` |
| `yahooOnly` | contracts Yahoo has and TradingView does not |
| `scans` | groups the request to the TradingView scanner was split into |
| `in` | time the ticker took |

In a `futures ES wrote ...` line `ESH2027` is the front contract, `spot (parity)` is the price computed from the options by put-call parity, `OI` and `gamma` count the contracts that have them (not the total open interest), `greeks of` is when the greeks were read, `realtime` or `DELAYED` is the CME data you are entitled to

The other lines of a round:

| Line | Meaning |
|---|---|
| `[ ...Z ] partial: start` | the round started, this time is UTC |
| `TradingView, local only: N ticker(s) ...` | what will be read and from where: greeks, IV, bid, ask and price from TradingView, candles, open interest, volume and last from TradingView first, else Yahoo |
| `futures auth token received` | the token of your TradingView session, until when it is valid and when it is renewed |
| `scanner snapshot`, `subscribed ... in N quote session(s)` | a fast first read of all futures options, then the live subscription, at most 3000 contracts per session |
| `TradingView round: N updated, N unchanged, N failed` | the total of the round |
| `squash:` | whether the data commits at the tip of `main` were folded into one |
| `pages: deploy requested` | the site is being redeployed |
| `partial: publish`, `partial: ok` | tickers and files pushed, the round succeeded |

To change what is printed or how a round works: `scripts/tv/stocks.ts` (ticker lines and the total), `scripts/tv/futures.ts` (futures lines), `scripts/data-local.ts` (publish, squash and deploy)

[back to contents](#toc)

---

<a id="russian"></a>

Доска опционного GEX на английском и русском: введи тикер, выбери экспирации и смотри цепочку **Calls | Strike | Puts**, построчную **Board** по страйкам, **GEX** (гамма-экспозиция по страйкам с ключевыми уровнями) и график цены **Chart**. Работает на https://daggerok.github.io/gex/ - живые данные идут через локальный прокси на твоём компьютере, иначе берутся из кэша, опубликованного с сайтом

<a id="kak-polzovatsya"></a>
## Как пользоваться

1. Открой https://daggerok.github.io/gex/ (или `bun run live` локально, тогда данные живые; Ctrl+C останавливает всё), введи тикер и нажми Enter
2. Выбери экспирации в панели рядом с вкладками, все вкладки берут один и тот же выбор
3. Вкладки: Деск (цепочка опционов), Доска (строка на страйк), GEX (гамма-экспозиция по страйкам с уровнями) и График (свечи с теми же уровнями)
4. 📖 в верхней панели открывает Гайд: как всё устроено и справочник всех уровней, метрик и колонок, с поиском

[к оглавлению](#toc)

<a id="vozmozhnosti"></a>
## Возможности

**Тикер и экспирации**
- Поиск тикера или названия компании с подсказками, Enter загружает его
- Подсказки помечают `(no options)` валидные тикеры без листингованных опционов
- Пустое поле подсказывает основные индексы, ETF и мегакапы
- Одна, несколько или все экспирации выбираются в панели рядом с вкладками, есть All и Reset
- Каждая экспирация показывает долю открытого интереса, выбор общий для всех вкладок
- При открытии страницы грузится только тикер, который был открыт в прошлый раз
- Когда тикер не загрузился, каждая вкладка объясняет причину и предлагает Retry
- Страйк, по которому в данных нет ни открытого интереса, ни объёма, не попадает на график GEX и в Board; если их нет во всей выборке, GEX, Board и Chart пишут об этом

**Источник данных**
- Тикер открывается из кэша, опубликованного с сайтом; с запущенным локальным прокси акции и индексы затем идут потоком из твоего аккаунта TradingView с задержкой 15 минут, и на опубликованном сайте тоже. Поток охватывает экспирации на 42 дня и страйки в пределах 6% от цены (не меньше 10 ближайших), остальное остаётся из кэша
- С прокси тикер, которого нет в кэше, грузится из TradingView, дневные свечи тоже
- Метка рядом с тикером показывает источник (`TV 15m delayed`, `CACHE 2026-10-23`), её подсказка объясняет, почему нет живых данных
- Переключатель Auto в верхней панели включает и выключает поиск прокси
- Settings -> Data source -> Advanced фиксирует один источник (только кэш или один провайдер) и задаёт адрес прокси
- Фьючерсы `/ES`, `/NQ`, `/YM`, `/RTY` идут вживую через твой аккаунт TradingView и локальный прокси
- Локальный раунд на твоей машине берёт дневные свечи и часть открытого интереса, объёма и last из твоего аккаунта TradingView, остальное из Yahoo

**Вкладка Desk**
- Цепочка Calls | Strike | Puts с bid, mid, ask, IV, объёмом, открытым интересом и греками
- Секция на каждую выбранную экспирацию с липкими заголовками, свернуть и развернуть все или одну
- У даты с двумя контрактами на страйк (SPX и SPXW, NDX и NDXP, RUT и RUTW) своя секция на каждый, имя в заголовке
- Строка at-the-money подсвечена и центрируется после загрузки
- Метки у полосы прокрутки ведут к каждой экспирации, строке at-the-money и строкам с пиками
- Колонки каждой стороны выбираются в Settings, включая греки высших порядков
- Подсказка ячейки открытого интереса называет день его последнего изменения

**Вкладка Board**
- Строка на страйк: Net GEX, Abs GEX, номинальная дельта, открытый интерес и объём (всего, колл, пут), отношения put/call и доля Abs GEX
- Золотой кубок отмечает пик, серебряный второе место каждой колонки, строки с пиком подкрашены по знаку Net GEX
- Метки прокрутки для подкрашенных строк и строки at-the-money

**Вкладка GEX**
- Гамма-экспозиция по страйкам: столбцы Net GEX или колл GEX вверх и пут GEX вниз переключателем в чипе Net GEX
- Ширина столбцов равна обычному шагу страйков; скорректированный страйк (QQQ 604.78 рядом с 605) делит место с соседом
- Линия абсолютной гаммы с кольцом на каждом страйке, остальные метрики линиями, уровни подписанными вертикальными линиями
- Боковая панель с карточкой Cursor, итогами (Total Net GEX с режимом, общая гамма, открытый интерес, объём, put/call) и таблицей Levels
- Таблица Values под графиком показывает каждую метрику на каждом уровне
- Плавный масштаб и сдвиг по оси страйков кнопками, колесом, щипком на трекпаде, перетаскиванием и клавишами: каждый шаг это доля видимого диапазона с плавным переходом, масштаб идёт за курсором, запоминается по тикеру
- График открывается на виде со спотом: цена спота посередине, около 2,3% от спота в каждую сторону, высота по самому большому столбцу в окне; Reset возвращает этот вид, отдаление показывает все страйки
- Перетаскивание чисел оси меняет её масштаб, как на TradingView: ось значений вверх или вниз, ось страйков вправо или влево; двойной клик по оси сбрасывает только эту ось
- Вертикальный масштаб также кнопками плюс и минус с зажатым Shift: все столбцы и линия AG растут или уменьшаются вместе, Reset возвращает высоту; при увеличении график двигают вверх и вниз кнопки со стрелками, Shift + вверх, Shift + вниз и перетаскивание
- Клавиши на графике: R перезагружает открытый тикер, F включает полный экран

**Вкладка Chart**
- Дневные свечи с теми же уровнями линиями цены
- Кнопки периода 1M, 3M, 6M, 1Y и All
- Перекрестие прилипает к open, high, low или close
- OPEX Low и OPEX High: минимум и максимум каждого дня месячной экспирации опционов пунктирными отрезками, с датированной линией на каждый день OPEX и на следующий
- Наведение или касание отрезка OPEX показывает его день, цену и когда цена прошла за него

**Панели Metrics и Levels**
- Чипы метрик: Net GEX, абсолютная гамма, открытый интерес колл и пут, объём колл и пут, put/call по открытому интересу и по объёму
- Чипы уровней: Max Net GEX, Min Net GEX, Net GEX+ и -, 75% Sum Net GEX+ и -, Gamma Flip, Zero GEX, Max Pain, Spot, Max AG, OPEX Low, OPEX High и Sigma
- Zero GEX рисуется линией или полосой, Sigma шагами в процентах или статистической сигмой
- Каждый чип можно показать или скрыть, у каждого свой цвет, Reset возвращает значения по умолчанию

**Свои уровни**
- Свой именованный уровень добавляется правым кликом, кликом двумя пальцами или долгим нажатием на графике GEX или Chart
- Его можно изменить, переименовать, перекрасить или удалить, перетащить на вкладке Chart, показать или скрыть чипом
- Хранятся по тикеру в браузере

**Бэктест (As of)**
- Открой архивный день или бэкап из верхней панели, и каждая вкладка читает этот снимок
- Импорт zip, создание бэкапа выбранных тикеров, скачивание и удаление того, что хранит браузер
- Баннер показывает бэктест, один клик возвращает к свежим данным

**Настройки, Гайд и вид**
- Светлая, тёмная или системная тема, две цветовые палитры, интерфейс на английском и русском
- Settings: источник данных, колонки Desk, данные бэктеста, очистка кэша данных и настроек (свои уровни остаются)
- Гайд открывается из верхней панели с поиском по каждому уровню, метрике и колонке
- Полный экран графика клавишей F или кнопкой, масштаб щипком и долгое нажатие на сенсорных экранах
- Содержимое мягко исчезает там, где Desk, Board, боковая панель и окна прокручиваются под неподвижный край
- Всё, что ты выбрал, запоминается только в браузере

**Данные и автоматизация**
- GitHub Actions обновляют кэш 27 тикеров по умолчанию и остальных кэшированных тикеров и публикуют сайт
- Локальный раннер данных на Mac держит почасовые обновления (`./scripts/data-local.ts setup`)
- Раннер после push сжимает коммиты данных на вершине `main`: 10 подряд в один, после 16:30 по Нью-Йорку хватает 2 (`SQUASH_AFTER=N` меняет порог, 0 выключает); коммиты кода не переписываются
- Ежедневные архивы zip и бэкапы для бэктеста по запросу
- Запуск данных повторяется до Ctrl-C с `--watch`, с паузой N минут между запусками с `--interval=N`
- `./scripts/status.ts` показывает, что запущено: приложение, прокси, живой режим TradingView, раннер данных

[к оглавлению](#toc)

<a id="zapusk"></a>
## Запуск для разработки

```bash
git clone https://github.com/daggerok/gex.git && cd gex
bun install -E
bun run all     # приложение на http://localhost:1234 и локальный прокси на http://localhost:8787, Ctrl+C останавливает оба
bun test        # юнит-тесты
bun run build   # production-сборка
```

- Стек: React 19, TypeScript, Tailwind CSS v4, Recharts, lightweight-charts, Parcel 2, Bun; `bun run app` или `bun run proxy` запускают одну часть, `./scripts/status.ts` показывает, что запущено
- Данные: `scripts/options-data.ts` пишет `api/options/*.json` из Cboe, Yahoo и NASDAQ; вручную `TICKERS="PLTR HOOD" ./scripts/options-data.ts`. Греки, которых не дал Cboe, считаются там же по Блэку-Шоулзу на время котировок (вне сессии на последнее закрытие) и помечены `greeksSource: "black-scholes"`; VIX и VXN остаются без них
- Обновления: GitHub Actions обновляют кэш, `./scripts/data-local.ts setup` запускает такие же почасовые обновления на Mac (`./scripts/data-local.ts status`); каждый push в `main` публикуется через `github-pages.yml`
- Флаги обоих скриптов данных (`-h` для справки): `-l N` (`--limit N`, для проверок: не больше N тикеров за весь запуск, задаёт `MAX_FETCHES`, `CHART_MAX_FETCHES` и `ROTATE_STALE=0`) и `-p N` (`--parallel N`, `CONCURRENCY`), например `./scripts/options-data.ts -l 3` или `./scripts/data-local.ts run partial -l 3 -p 2`; ограниченный `data:run` ничего не коммитит и не публикует и отбрасывает записанные данные; `./scripts/data-local.ts run partial --no-push` коммитит то же, что ручной запуск, но не делает push, не просит публикацию Pages и не сбрасывает раннер, поэтому коммит остаётся в worktree раннера (отправь его через `git -C <runner> push origin HEAD:main`; следующий запуск откажется работать, пока коммит не отправлен или не удалён)
- Живые данные локально: `bun run live` проверяет сессию TradingView (обновляет её из Chrome, если её нет или она истекла), затем запускает приложение (порт 1234, `APP_PORT`) и прокси (порт 8787, `PORT`) вместе; Ctrl+C останавливает оба, `./scripts/status.ts` показывает, что запущено
- Живые фьючерсы по шагам: `./scripts/tv/session.ts` сохраняет твою сессию TradingView вне репозитория, `./scripts/tv/check.ts` проверяет её
- Локальный кэш из твоей сессии TradingView: `./scripts/data-local.ts run partial --tradingview` один раз читает тикеры по умолчанию и фьючерсы /ES, /NQ, /YM и /RTY (все значения опционов из TradingView): греки, IV, bid, ask, цена и дневные свечи из TradingView, открытый интерес, объём и last ближайших экспираций тоже (18 000 контрактов за раунд: одна экспирация каждого тикера, потом дальше SPY, QQQ и SPX, потом остальные), Yahoo только там, где TradingView не дал, из Cboe ничего. Открытый интерес TradingView считается только с предыдущего торгового дня, экспирация, где таких значений меньше 95%, берёт его из Yahoo. Файлы попадают только в `dist/`, который в gitignore (каждый называет свои `sources`), и никогда в `api/`, коммит или на сайт, если не добавить `--publish`. Запусти рядом `bun run app` и выбери Settings -> Data source -> Advanced -> Source -> Always cache; открытая страница подхватывает более новый файл в течение 2 минут. Строка тикера пишет `updated`, когда его опционы или свечи изменились с прошлого раунда, иначе `unchanged` (новое только время проверки). Запуск останавливается с ошибкой, если в TradingView не выполнен вход (`./scripts/tv/session.ts`), и делает паузу 15 минут или больше после 429 или 403
- Публикация этих данных, когда нужно: `./scripts/data-local.ts run partial --tradingview --publish` коммитит и отправляет тикеры раунда в этот публичный репозиторий, сжимает коммиты данных и публикует сайт. Работает только на твоём компьютере, не на GitHub Actions. Раунд для публикации берёт свечи, объём и last только из Yahoo. Открытый интерес берётся из TradingView для контракта с отметкой самого нового опубликованного дня (6:30 по Нью-Йорку последнего торгового дня), в пределах тех же 18 000 контрактов за раунд, которые делятся так же; остальные контракты сохраняют значение Yahoo, у которого даты нет. Ничего не удаляется: остальные тикеры сохраняют свои файлы, а тикер раунда сохраняет дальние экспирации, которые раунд не читал. Запуск без `--tradingview` не запрашивает и не меняет фьючерсы и меняет только запрошенные тикеры. Час после последнего раунда обновления самого GitHub не трогают опубликованные тикеры (`api/tradingview.json`), потом снова берут верх Cboe и Yahoo. Свои тикеры: `DEFAULT_TICKERS="TSLA PLTR"` (только они) или `TICKERS="TSLA PLTR"` (в дополнение к списку по умолчанию)
- Перед PR: `bun test`, `bun run test:e2e`, `bun run build` проходят, в `api/` нет случайных изменений, у каждой строки интерфейса есть `en` и `ru` в `src/i18n.tsx`
- Workflow данных и локальный раннер могут сжимать коммиты данных на вершине `main`: начинай работу с `git fetch origin && git switch -c <branch> origin/main`

<a id="raundy-tradingview"></a>
### Раунды TradingView вручную

Все четыре семейства индексов с их ETF и фьючерсами (опционы на индекс Dow это `DJX`, у `DJI` их нет):

| Семейство | Индекс | ETF | Фьючерс |
|---|---|---|---|
| S&P 500 | `SPX` | `SPY` | `/ES` |
| Nasdaq 100 | `NDX` | `QQQ` | `/NQ` |
| Dow Jones | `DJX` | `DIA` | `/YM` |
| Russell 2000 | `RUT` | `IWM` | `/RTY` |

Один раз войди через `./scripts/tv/session.ts`, затем выбери запуск:

```bash
# проба: один тикер, только локально, ничего не коммитится и не публикуется
DEFAULT_TICKERS="SPY" ./scripts/data-local.ts run partial --tradingview

# один тикер и один фьючерс, только локально
DEFAULT_TICKERS="SPY /ES" ./scripts/data-local.ts run partial --tradingview

# все сразу, с публикацией на публичный сайт
DEFAULT_TICKERS="SPX SPY NDX QQQ /ES /NQ /YM DIA DJX /RTY IWM RUT" ./scripts/data-local.ts run partial --tradingview --publish

# раунд за раундом до Ctrl-C, следующий стартует сразу (после ошибки через 30 с)
DEFAULT_TICKERS="SPY /ES" ./scripts/data-local.ts run partial --tradingview --watch

# то же с паузой 5 минут между раундами
DEFAULT_TICKERS="SPY /ES" ./scripts/data-local.ts run partial --tradingview --watch --interval=5
```

- `--watch` повторяет задание `data:run`, а `--interval=N` задаёт паузу в минутах после конца каждого запуска (по умолчанию 0: следующий запуск сразу, после неудачного или пропущенного через 30 с). Неудачный запуск не останавливает цикл

- `DEFAULT_TICKERS` заменяет список по умолчанию, поэтому фьючерс читается только если он назван
- Одновременно идёт только один раунд: второй, запущенный в это время, падает с `another TradingView round is running`
- Чтобы посмотреть локальный раунд, запусти `bun run app` и выбери Settings -> Data source -> Advanced -> Source -> Always cache

Как читать строку тикера, например `4/8 QQQ updated source=tradingview expirations=23 quotes=8038 greeks=8038 oi=6038:mixed chart=tradingview yahooOnly=0 scans=2 in=4.9s`:

| Поле | Значение |
|---|---|
| `4/8` | место тикера в твоём списке, строки печатаются по мере готовности тикеров |
| `updated`, `unchanged`, `failed` | опционы или свечи отличаются от прошлого раунда, совпадают или тикер не прочитан (дальше идёт причина) |
| `expirations`, `quotes` | прочитанные даты экспирации и контракты |
| `greeks` | контракты с гаммой |
| `oi` | контракты с открытым интересом, затем откуда он: `tradingview`, `yahoo` или `mixed` |
| `chart` | источник дневных свечей: `tradingview` или `yahoo` |
| `yahooOnly` | контракты, которые есть в Yahoo и нет в TradingView |
| `scans` | на сколько групп разбит запрос к сканеру TradingView |
| `in` | сколько времени занял тикер |

В строке `futures ES wrote ...` `ESH2027` это ближний контракт, `spot (parity)` это цена, посчитанная из опционов по паритету пут-колл, `OI` и `gamma` считают контракты, у которых они есть (не суммарный открытый интерес), `greeks of` это время чтения греков, `realtime` или `DELAYED` это данные CME, на которые у тебя есть права

Остальные строки раунда:

| Строка | Значение |
|---|---|
| `[ ...Z ] partial: start` | раунд начался, это время в UTC |
| `TradingView, local only: N ticker(s) ...` | что и откуда будет прочитано: греки, IV, bid, ask и цена из TradingView, свечи, открытый интерес, объём и last сначала из TradingView, иначе из Yahoo |
| `futures auth token received` | токен твоей сессии TradingView, до какого времени он действует и когда обновляется |
| `scanner snapshot`, `subscribed ... in N quote session(s)` | быстрое первое чтение всех опционов на фьючерсы, затем живая подписка, не больше 3000 контрактов на сессию |
| `TradingView round: N updated, N unchanged, N failed` | итог раунда |
| `squash:` | были ли коммиты данных на вершине `main` сжаты в один |
| `pages: deploy requested` | сайт публикуется заново |
| `partial: publish`, `partial: ok` | тикеры и файлы отправлены, раунд прошёл успешно |

Чтобы изменить, что печатается или как работает раунд: `scripts/tv/stocks.ts` (строки тикеров и итог), `scripts/tv/futures.ts` (строки фьючерсов), `scripts/data-local.ts` (публикация, сжатие и deploy)

[к оглавлению](#toc)
