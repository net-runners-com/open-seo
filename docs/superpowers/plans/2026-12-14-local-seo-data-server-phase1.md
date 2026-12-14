# 自作 SEO データサーバー 段階 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** DataForSEO の契約なしで、検索結果の表示・順位計測・ローカル枠・Lighthouse が動き、取得した上位全件が自前の Postgres に残る状態にする。

**Architecture:** 独立 package の `data-server/` を 127.0.0.1:8795 で動かす。OpenSEO は `DATAFORSEO_BASE_URL` でこちらを向き、`/v3/...` を DataForSEO と同じ形で受け取る。順位計測だけは既存の `/api/runner/*` から data-server がジョブを取りに行く。Google への取得はすべて 1 本の Pacer を通す。

**Tech Stack:** Node 24（TypeScript をそのまま実行）、`node:http`、`node:test`、Postgres 18、`postgres` 4、`playwright` 1.66、`lighthouse`、`linkedom`、Zod 4。

**Spec:** `docs/superpowers/specs/2026-12-14-local-seo-data-server-design.md`

## スペックからの変更（この計画で確定）

- **1 ページ目だけ返して残りは裏、はしない。** OpenSEO は受け取った結果を「要求した深さまで調べた」として 12 時間キャッシュする（`keywords/services/research/serp.ts`）。途中の結果を返すと圏外を誤表示する。必要ページ数を 50 秒以内に取れなければ「一時的に利用不可」を返し、取得は続けて DB に残す。次の要求は DB から即答する。
- **抽出は opengeo の `extractSerp` を主にする。** `git -C ../opengeo show 137c36e:src/server/lib/serp-provider/browser-extract.ts` にある。title・説明・URL・表示位置・AI Overview の引用元まで取れる。9 月の `runner/lib/organic.mjs` は対象サイトの順位しか返さず、URL が不明な時にドメインだけの URL を作ってしまう。
- **永続ジョブ表は段階 2 へ送る。** 段階 1 で溜まる仕事は順位計測だけで、その待ち行列は OpenSEO 側にある。data-server 内はプロセス内の優先度つき待ち行列で足りる。
- **「ローカルデータ」表示は段階 2 へ送る。** 対象の 4 画面が動き出すのが段階 2 以降のため。段階 1 では元になる `GET /local/status` だけ作る。
- **座標指定の Local Finder / Maps は段階 6 へ送る。** 段階 1 のローカル枠は、順位計測に含まれる地域名指定のもの。
- **Lighthouse は手元では 1 URL ずつにする。** OpenSEO は 5 URL × 2 端末を同時に投げて 60 秒で打ち切る。同時に走らせるとスコアも狂う。

## Global Constraints

- 待ち受けは `127.0.0.1` のみ。既定ポート 8795。`Authorization: Basic base64("local:<token>")` を必須とする。
- OpenSEO へは 50 秒以内に必ず応答する。
- `cost` は常に `0`。`path` は要求パスを `/` で分けた配列。
- Google への取得は全体で直列。間隔は 10〜30 秒。画面からの要求だけは前回から 10 秒で可。
- 1 日の上限は既定 500 ページ（`GOOGLE_DAILY_PAGE_LIMIT`）。Task 2 の実測で見直す。
- ブロックを検知したら 45 分休止。続けば 90 分、180 分、最大 360 分。24 時間ブロックがなければ 45 分に戻す。
- CAPTCHA の突破、プロキシの切り替え、指紋の偽装はしない。cloakbrowser と opengpt は依存に入れない。
- ブロック・解析失敗・未収集を「圏外」「0 件」として返さない。
- 複数エンジンを混ぜた結果を順位として保存しない。`source` を必ず残す。
- `DATAFORSEO_BASE_URL` が未設定なら、OpenSEO の動作は今と完全に同じ。
- 空きディスクが 5GB を切ったら順位計測の受け取りを止める。
- `runner/` と `opengeo` は変更しない。
- コミットは作業ブランチ `feat/local-data-server` に行う。push はしない。

## Review Focus

1. **1 ページ目が 0 件** — 本当に該当なしの時だけ空で返す。画面の変更で読めなかった時はエラーにし、HTML を残す（Task 1、Task 4）。
2. **ブロックの直後に画面から検索** — 45 分待たせず、すぐに一時利用不可を返す（Task 4）。
3. **OpenSEO の自動再試行や連打** — 同じ語の取得は 1 回にまとまる（Task 5）。
4. **順位計測の途中でブロック** — そのジョブを圏外として送らない。取得済みのページは次回に再利用する（Task 8）。
5. **日本語の地域名・空白や記号を含む語** — 地域コードから正しい地域名になり、語が化けない（Task 1、Task 6）。

## File Structure

```
data-server/
  package.json  tsconfig.json  .env.example
  migrations/001_init.sql
  scripts/db.sh               Postgres コンテナの作成・起動・停止
  scripts/import-geotargets.ts
  scripts/measure.ts          取得量と SearXNG 精度の実測
  src/types.ts                SerpRequest / SerpPage / エラー型
  src/config.ts               環境変数の読み込み（Zod）
  src/google/urls.ts          検索 URL の組み立て
  src/google/extract-serp.ts  ページ内で動く抽出（opengeo 由来）
  src/google/browser.ts       Playwright での取得とブロック検知
  src/google/local-finder.ts  Local Finder の抽出
  src/searxng/client.ts       エンジンを 1 つ指定して検索
  src/pacer.ts                直列化・間隔・上限・休止
  src/db/client.ts  src/db/migrate.ts
  src/serp/repository.ts      スナップショットの読み書き
  src/serp/collector.ts       DB → 取得 → 保存の一連の流れ
  src/api/envelope.ts         DataForSEO 形式の応答
  src/api/server.ts           認証・振り分け・締め切り
  src/api/serp.ts  src/api/locations.ts  src/api/lighthouse.ts
  src/runner/worker.ts        /api/runner/* からの順位計測
  src/main.ts
  test/fixtures/              保存した実ページ
runbooks/data-server.md
```

OpenSEO 側の変更は `core.ts`、`serp-location-validate.ts`、`envelope.ts`、`error-codes.ts`、`error-messages.ts`、`env.d.ts`、`siteAuditWorkflowPhases.ts` と各設定ファイルだけ。

---

### Task 1: package と Google ページの取得・抽出

**Files:**

- Create: `data-server/package.json`, `data-server/tsconfig.json`, `data-server/src/types.ts`, `data-server/src/google/{urls,extract-serp,browser,local-finder}.ts`
- Modify: `tsconfig.json`（`exclude` に `data-server/**/*`）、`knip.jsonc` と `.oxlintrc.json`（`runner/**` の隣に `data-server/**`）、`.gitignore`（`data-server/node_modules/`、`data-server/data/`、`data-server/.env`）
- Test: `data-server/test/{urls,extract-serp,local-finder}.test.ts`、`data-server/test/fixtures/*.html`

**Interfaces:**

- Produces（`src/types.ts`）:

```ts
export type Device = "desktop" | "mobile";
export type SerpRequest = {
  keyword: string;
  locationCode: number;
  locationName: string | null;
  languageCode: string;
  device: Device;
};
export type SerpItem = {
  type: string; // "organic" | "ai_overview" | "local_pack" | "people_also_ask" | "paid" | "video" | "related_searches"
  rankGroup: number | null; // organic だけ。ページ内で 1 始まり
  domain: string | null;
  url: string | null; // 本当の URL が分からなければ null
  title: string | null;
  description: string | null;
  pixelTop: number | null;
};
export type SerpPage = {
  items: SerpItem[];
  aiCitations: { url: string; domain: string }[];
  confirmedEmpty: boolean; // Google が「一致なし」と表示した時だけ true
};
export type LocalEntry = { name: string; website: string | null };
export interface SerpSource {
  readonly name: "browser" | "searxng";
  fetchPage(request: SerpRequest, pageIndex: number): Promise<SerpPage>;
}
export class BlockedError extends Error {}
export class ParseError extends Error {
  constructor(
    message: string,
    readonly html: string,
  );
}
export class UnavailableError extends Error {} // 休止中・上限・締め切り
```

- Produces:
  - `serpUrl(request: SerpRequest, pageIndex: number): string`、`localFinderUrl(request: SerpRequest): string`
  - `createBrowserSource(options?: { headed?: boolean }): SerpSource & { fetchLocalFinder(request: SerpRequest): Promise<LocalEntry[]>; close(): Promise<void> }`

- [ ] **Step 1: package を作る。** `type: module`、`engines.node >= 24`、scripts は `test: node --test 'test/*.test.ts'`、`types:check: tsc --noEmit`、`start: node --env-file-if-exists=.env src/main.ts`。`tsconfig.json` は strict、`module: nodenext`、`allowImportingTsExtensions`、`erasableSyntaxOnly`、`noEmit`。エラー型は `erasableSyntaxOnly` に合わせ、引数プロパティを使わず通常のフィールドで書く。
- [ ] **Step 2: 失敗するテストを書く。** 抽出テストは Playwright で fixture を開いて `extractSerp` を実行する（座標を使うため linkedom では不可）。

```ts
test("serpUrl keeps Japanese, symbols and location", () => {
  const url = new URL(
    serpUrl(
      {
        keyword: "税理士 C++ & 費用",
        locationCode: 1009309,
        locationName: "Shinjuku City,Tokyo,Japan",
        languageCode: "ja",
        device: "desktop",
      },
      2,
    ),
  );
  assert.equal(url.searchParams.get("q"), "税理士 C++ & 費用");
  assert.equal(url.searchParams.get("start"), "20");
  assert.match(url.searchParams.get("uule") ?? "", /^w\+/);
});

test("opaque Google redirect keeps the domain but no invented URL", async () => {
  const page = await extractFixture("opaque-link.html");
  assert.deepEqual(
    page.items
      .filter((i) => i.type === "organic")
      .map((i) => [i.rankGroup, i.domain, i.url]),
    [
      [1, "direct.example", "https://direct.example/page"],
      [2, "opaque.example", null],
    ],
  );
});

test("no results message is a confirmed empty page", async () => {
  assert.equal((await extractFixture("no-results.html")).confirmedEmpty, true);
});

test("unrecognised page throws ParseError", async () => {
  await assert.rejects(extractFixture("unknown-layout.html"), ParseError);
});
```

- [ ] **Step 3: 失敗を確認する。** Run: `cd data-server && npm install && npx playwright install chromium && npm test` / Expected: 対象モジュールなしで FAIL
- [ ] **Step 4: 実装する。**
  - `urls.ts`: `runner/lib/uule.mjs` の `encodeUuleCanonicalName` を移植する。`num` は使わず `start = pageIndex * 10`。
  - `extract-serp.ts`: opengeo の `extractSerp` を移植し、次を足す。(a) `[data-rpos]` ブロックで、リンク先が Google ホストの `/goto` などの時は `cite` からドメインを取り `url: null` とする。(b) 日本語だけでなく英語のラベル（Sponsored、AI Overview、People also ask、Videos、People also search for）にも対応する。(c) 名前を `SerpItem.type` の語彙に変換する。`www.` は除く。
  - 0 件で `confirmedEmpty` でもなければ `ParseError`。
  - `browser.ts`: Playwright 同梱の Chromium を headless で使う。URL に `/sorry/`、本文に `captcha-form` か `g-recaptcha`、HTTP 429 のいずれかで `BlockedError`。30 秒で `UnavailableError`。
  - `local-finder.ts`: `runner/lib/localpack.mjs` の抽出部分を移植し、照合はせず一覧を返す。
- [ ] **Step 5: 成功を確認する。** Run: `npm test && npm run types:check`、続けてリポジトリ直下で `node_modules/.bin/tsc --noEmit` / Expected: すべて成功
- [ ] **Step 6: コミット** `feat(data-server): add Google page fetching and extraction`

### Task 2: SearXNG と実測（ここで判断を仰ぐ）

**Files:**

- Create: `data-server/src/searxng/client.ts`, `data-server/scripts/measure.ts`, `data-server/scripts/keywords-ja.txt`（地域名・商品・情報収集の語を各 10、計 30 語）
- Test: `data-server/test/searxng.test.ts`

**Interfaces:**

- Consumes: Task 1 の `SerpSource`、`createBrowserSource`
- Produces: `createSearxngSource(options: { baseUrl: string; engine: "google" | "bing" }): SerpSource`、`overlapAt10(a: string[], b: string[]): number`

- [ ] **Step 1: 失敗するテストを書く。** `fetch` は `node:http` の偽サーバーで受ける。

```ts
test("requests exactly one engine", async () => {
  await source.fetchPage(request, 1);
  assert.equal(received.searchParams.get("engines"), "google");
  assert.equal(received.searchParams.get("pageno"), "2");
});
test("rows from another engine are rejected", async () => {
  respondWith({
    results: [{ url: "https://a.example/", title: "A", engines: ["bing"] }],
    unresponsive_engines: [],
  });
  await assert.rejects(source.fetchPage(request, 0), ParseError);
});
test("unresponsive engine is a block, not an empty result", async () => {
  respondWith({
    results: [],
    unresponsive_engines: [["google", "CAPTCHA"]],
  });
  await assert.rejects(source.fetchPage(request, 0), BlockedError);
});
test("overlap compares top-10 domains regardless of order", () => {
  assert.equal(overlapAt10(["a", "b"], ["b", "c"]), 0.5);
});
```

- [ ] **Step 2: 失敗を確認し、実装し、成功を確認する。** Run: `npm test` / Expected: PASS。SearXNG は地域指定ができないので、`locationName` が都市以下なら `UnavailableError` とする。
- [ ] **Step 3: `measure.ts` を書く。** 30 語をブラウザと SearXNG（google）で 1 ページずつ取り、一致率を出す。その後ブラウザだけを 10〜30 秒間隔で合計 200 ページまで続ける。**最初のブロックで即終了し、再試行しない。** 結果は `data-server/data/measure-<日付>.json` に、ページ数・所要時間・URL が取れた割合・解析失敗数・平均一致率を残す。
- [ ] **Step 4: 実行する。** Run: `node scripts/measure.ts`（約 70 分、バックグラウンド） / Expected: JSON が書かれる。実ページを 4 種（PC、スマホ、AI Overview あり、ローカル枠あり）保存し、個人に関わる表示を除いて fixture にする。それぞれに 1 位の title・domain・件数を確かめるテストを足す。
- [ ] **Step 5: 判断する。**

| 結果                        | 対応                                                                           |
| --------------------------- | ------------------------------------------------------------------------------ |
| ブロックなしで 200 ページ   | 上限 500 のまま Task 3 へ                                                      |
| 50〜199 ページでブロック    | 上限を「ブロックまでのページ数の 70%」にして Task 3 へ                         |
| 50 ページ未満でブロック     | **止めてユーザーに報告する**。SearXNG と Search Console を主にする設計に見直す |
| 平均一致率 80% 以上         | SearXNG の google を、国単位の要求でブラウザが休止中の時の補助にする           |
| 平均一致率 80% 未満         | SearXNG は順位に使わない（Task 5 の `fallback` を渡さない）                    |
| URL が取れた割合が 90% 未満 | **止めてユーザーに報告する**。段階 3 の逆引きが URL 単位で成り立たないため     |

- [ ] **Step 6: 設計書の「SearXNG の役割」と「速度と優先順位」に実測値を書き足し、コミット** `feat(data-server): add SearXNG source and record measured limits`

### Task 3: Postgres とスナップショットの保存

**Files:**

- Create: `data-server/scripts/db.sh`, `data-server/migrations/001_init.sql`, `data-server/src/db/{client,migrate}.ts`, `data-server/src/serp/repository.ts`, `data-server/src/config.ts`, `data-server/.env.example`
- Test: `data-server/test/serp-repository.test.ts`

**Interfaces:**

- Produces:

```ts
type StoredSerp = {
  snapshotId: string;
  source: "browser" | "searxng";
  pagesCrawled: number;
  exhausted: boolean; // これ以上ページがない
  fetchedAt: Date;
  items: (SerpItem & { rankAbsolute: number })[]; // rankGroup はページをまたいだ通し番号
};
findFresh(sql, request: SerpRequest, maxAgeMs: number): Promise<StoredSerp | null>;
createSnapshot(sql, request: SerpRequest, source): Promise<string>;
appendPage(sql, snapshotId: string, page: SerpPage): Promise<void>; // 1 トランザクション
```

- 設定名: `DATABASE_URL`、`DATA_SERVER_TOKEN`、`PORT`、`GOOGLE_DAILY_PAGE_LIMIT`、`SEARXNG_URL`、`OPENSEO_URL`、`OPENSEO_RUNNER_TOKEN`、`DATA_DIR`

- [ ] **Step 1: `db.sh` を書く。** `container volume create openseo-data-pg` と `container run -d --name openseo-data-db -p 127.0.0.1:5434:5432 docker.io/library/postgres:18`。`PGDATA` はボリューム内の `pgdata` 下位フォルダにする。パスワードは初回に生成して `data-server/.env` に書き、画面には出さない。サブコマンドは `up`・`stop`・`status`。削除は作らない。
- [ ] **Step 2: `001_init.sql` を書く。**

| 表                   | 列                                                                                                                                                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `locations`          | `code` PK、`canonical_name`、`country_iso`、`type`                                                                                                                                                                        |
| `keywords`           | `id`、`text`、`language_code`、一意 (`text`, `language_code`)                                                                                                                                                             |
| `domains`            | `id`、`name` 一意                                                                                                                                                                                                         |
| `serp_snapshots`     | `id` uuid、`keyword_id`、`location_code`、`location_name`、`device`、`engine`（`google`/`bing`）、`source`、`pages_crawled`、`exhausted`、`fetched_at`。索引 (`keyword_id`, `location_code`, `device`, `fetched_at desc`) |
| `serp_results`       | `snapshot_id`、`rank_absolute`、`type`、`rank_group`、`domain_id`、`url`、`title`、`description`、`pixel_top`。PK (`snapshot_id`, `rank_absolute`)、索引 (`domain_id`, `snapshot_id`)                                     |
| `serp_ai_citations`  | `snapshot_id`、`position`、`url`、`domain_id`。PK (`snapshot_id`, `position`)                                                                                                                                             |
| `local_pack_results` | `snapshot_id`、`position`、`name`、`website`、`domain_id`。PK (`snapshot_id`, `position`)                                                                                                                                 |
| `lighthouse_runs`    | `id` uuid、`url`、`strategy`、`report` jsonb、`fetched_at`（Lighthouse の報告書は外部形式の塊なので例外的に JSON）                                                                                                        |
| `source_state`       | `source` PK、`day`、`pages_today`、`cooldown_until`、`cooldown_minutes`、`last_blocked_at`、`last_fetch_at`                                                                                                               |
| `schema_migrations`  | `name` PK、`applied_at`                                                                                                                                                                                                   |

- [ ] **Step 3: 失敗するテストを書く。** テスト用 DB `openseo_data_test` を使い、DB がなければ理由つきで失敗させる（黙って飛ばさない）。

```ts
test("rankGroup continues across pages and features do not advance it", async () => {
  await appendPage(
    sql,
    id,
    pageWith(["organic", "people_also_ask", "organic"]),
  );
  await appendPage(sql, id, pageWith(["organic"]));
  const stored = await findFresh(sql, request, HOUR);
  assert.deepEqual(
    stored?.items.map((i) => [i.rankAbsolute, i.rankGroup]),
    [
      [1, 1],
      [2, null],
      [3, 2],
      [4, 3],
    ],
  );
  assert.equal(stored?.pagesCrawled, 2);
});
test("an empty later page marks the snapshot exhausted", async () => {
  await appendPage(sql, id, pageWith(["organic"]));
  await appendPage(sql, id, pageWith([]));
  assert.equal((await findFresh(sql, request, HOUR))?.exhausted, true);
});
test("device, location and language never share a snapshot", async () => {
  assert.equal(
    await findFresh(sql, { ...request, device: "mobile" }, HOUR),
    null,
  );
  assert.equal(
    await findFresh(sql, { ...request, locationCode: 2840 }, HOUR),
    null,
  );
  assert.equal(
    await findFresh(sql, { ...request, languageCode: "en" }, HOUR),
    null,
  );
});
```

- [ ] **Step 4: 失敗を確認し、実装し、成功を確認する。** Run: `scripts/db.sh up && npm test` / Expected: PASS
- [ ] **Step 5: コミット** `feat(data-server): persist full SERPs in Postgres`

### Task 4: Pacer（間隔・上限・休止）

**Files:**

- Create: `data-server/src/pacer.ts`
- Test: `data-server/test/pacer.test.ts`

**Interfaces:**

- Consumes: `source_state`、`BlockedError`、`UnavailableError`
- Produces:

```ts
type Priority = "interactive" | "rank";
type Pacer = {
  run<T>(priority: Priority, fetch: () => Promise<T>): Promise<T>;
  status(): Promise<{ pagesToday: number; dailyLimit: number; cooldownUntil: Date | null }>;
};
createPacer(options: {
  store: PacerStore; dailyLimit: number;
  now?: () => number; sleep?: (ms: number) => Promise<void>; random?: () => number;
}): Pacer
```

- [ ] **Step 1: 失敗するテストを書く。** 時計・乱数・待機を差し替え、次を 1 件ずつ確かめる。
  - 同時に 3 件投げても実行は重ならない。
  - `rank` は前回から 10〜30 秒、`interactive` は 10 秒空ける。
  - 待っている `rank` より後から来た `interactive` が先に動く。
  - `BlockedError` の後は、次の `run` が `fetch` を呼ばず待ちもせず `UnavailableError` になる。
  - 休止は 45 → 90 → 180 → 360 → 360 分、24 時間ブロックなしで 45 分に戻る。
  - 上限に達したら `UnavailableError`、日付（Asia/Tokyo）が変われば 0 に戻る。
  - `createPacer` を作り直しても休止と使用量が残る。
  - ブロック以外の失敗では休止に入らず、ページ数は数える。
- [ ] **Step 2: 失敗を確認し、実装し、成功を確認する。** Run: `npm test` / Expected: PASS
- [ ] **Step 3: コミット** `feat(data-server): pace Google fetches and back off when blocked`

### Task 5: Collector

**Files:**

- Create: `data-server/src/serp/collector.ts`
- Test: `data-server/test/collector.test.ts`

**Interfaces:**

- Consumes: Task 1〜4
- Produces:

```ts
createCollector(deps: {
  sql; primary: SerpSource; fallback?: SerpSource; pacer: Pacer; dataDir: string;
}): {
  getSerp(request: SerpRequest, options: {
    depth: number; priority: Priority; stopOnDomain?: string; deadlineMs?: number;
  }): Promise<StoredSerp>;
}
```

- [ ] **Step 1: 失敗するテストを書く。**
  - 12 時間以内で必要な深さまである（または `exhausted`）なら、取得しない。
  - 1 ページ目まである時に深さ 20 を頼むと、2 ページ目だけ取る。
  - 同じ要求を同時に 3 回呼んでも、取得は 1 回。
  - 締め切りを過ぎると `UnavailableError`。取得は続き、終わった後の呼び出しは取得なしで返る。
  - `stopOnDomain` がサブドメインに一致したら、そのページで止まる。`notexample.com` は `example.com` に一致しない。
  - 2 ページ目でブロックされると例外になり、1 ページ目は DB に残る。
  - `ParseError` の HTML が `dataDir/failed/` に残り、51 件目で最古が消える。
  - `fallback` は、国単位の要求でブラウザが使えない時だけ使われ、ブラウザのスナップショットにページを継ぎ足さない。
- [ ] **Step 2: 失敗を確認し、実装し、成功を確認する。** Run: `npm test` / Expected: PASS
- [ ] **Step 3: コミット** `feat(data-server): collect SERPs through cache, pacing and storage`

### Task 6: DataForSEO 互換 API

**Files:**

- Create: `data-server/src/api/{envelope,server,serp,locations}.ts`, `data-server/scripts/import-geotargets.ts`, `data-server/src/main.ts`
- Test: `data-server/test/{api,geotargets}.test.ts`

**Interfaces:**

- Produces（`envelope.ts` は import なしの純粋関数。Task 7 の互換テストが直接読む）:

```ts
ok(path: string, result: unknown[]): object;                 // 20000
failed(path: string, code: number, message: string): object; // 外側は 20000、task だけ失敗
toSerpResult(serp: StoredSerpLike, depth: number): object;   // { items, items_count, depth_crawled, source }
```

- 応答の対応:

| 状況                             | task の `status_code` / `status_message`                 |
| -------------------------------- | -------------------------------------------------------- |
| 成功                             | 20000 / `Ok.`                                            |
| Google が「一致なし」            | 40501 / `No Search Results.`                             |
| 休止中・上限・締め切り・解析失敗 | 50301 / `Local data source unavailable: <理由>`          |
| 地域名が表にない                 | 40501 / `Invalid Field: 'location_name'.`                |
| 未対応のパス                     | 50100 / `Not supported by the local data server: <path>` |

- パス:
  - `POST /v3/serp/google/organic/live/advanced` — `depth` は 10〜100。`location_code` か `location_name` を受ける。`stop_crawl_on_match` があれば `stopOnDomain` にする。
  - `GET /v3/serp/google/locations/{iso}` — `location_code`・`location_name`・`country_iso_code`・`location_type`
  - `POST /sandbox/v3/serp/google/organic/live/advanced` — 地域名の照合だけ。取得しない。
  - `GET /local/status` — Pacer の状態、空き容量、スナップショット数、語数、最終取得日時

- [ ] **Step 1: 失敗するテストを書く。** 実際に 127.0.0.1 の空きポートで起動して `fetch` する。上の表の各行を 1 件ずつ、加えて次を確かめる。トークン違いは 401。取得元が 60 秒固まっても 50 秒の締め切りで 50301 が返る（締め切りは引数で短くして試す）。sandbox は取得元を 1 度も呼ばない。リクエスト本文が 1MB を超えたら 413。
- [ ] **Step 2: 地域表のテストを書く。** `Criteria ID,Name,Canonical Name,Parent ID,Country Code,Target Type,Status` の引用符つき CSV から、`Canonical Name` のカンマを保ったまま読める。`Status` が `Active` でない行は入れない。
- [ ] **Step 3: 失敗を確認し、実装し、成功を確認する。** 地域表は `https://developers.google.com/google-ads/api/data/geotargets` から最新の `geotargets-*.csv.zip` を見つけて取り込む（2026-12-14 時点の最新は 2026-10-06 版、無料）。Run: `npm test` / Expected: PASS
- [ ] **Step 4: 実物で確かめる。** Run: `node scripts/import-geotargets.ts && npm start` の後、新宿区の `location_code` で「高田馬場 税理士」を深さ 10 で取得 / Expected: 20000、organic が 8 件以上、`url` が実際のページを指す。2 回目は 1 秒以内
- [ ] **Step 5: コミット** `feat(data-server): serve the DataForSEO-compatible SERP API`

### Task 7: OpenSEO を data-server に向ける

**Files:**

- Modify: `src/server/lib/dataforseo/core.ts`（`API_BASE` の 2 か所）、`src/server/lib/dataforseo/serp-location-validate.ts:6,35`、`src/server/lib/dataforseo/envelope.ts`（`assertOk`）、`src/shared/error-codes.ts`、`src/client/lib/error-messages.ts`、`src/env.d.ts`、`.env.example`
- Test: `src/server/lib/dataforseo/core.test.ts`、`src/server/lib/dataforseo/local-data-server.test.ts`、`src/shared/error-codes.test.ts`

**Interfaces:**

- Consumes: `data-server/src/api/envelope.ts` の `ok` / `failed` / `toSerpResult`
- Produces: 環境変数 `DATAFORSEO_BASE_URL`、エラーコード `LOCAL_DATA_UNSUPPORTED`

- [ ] **Step 1: 失敗するテストを書く。**
  - `core.test.ts`: 未設定なら既存どおり `https://api.dataforseo.com/v3/...`。`http://127.0.0.1:8795/`（末尾スラッシュあり）を設定すると `http://127.0.0.1:8795/v3/...`。
  - 地域名の検証は、設定時に `http://127.0.0.1:8795/sandbox/v3/...` を呼ぶ。
  - `local-data-server.test.ts`: `fetch` に `toSerpResult` の応答を返させ、`fetchLiveSerp` で `rank_group`・`url`・`domain` が読める。`url: null` の行でも配列全体が失敗しない。50301 は `UPSTREAM_UNAVAILABLE`。50100 は、設定時だけ `LOCAL_DATA_UNSUPPORTED`、未設定なら従来どおり `INTERNAL_ERROR`。
- [ ] **Step 2: 失敗を確認する。** Run: `node_modules/.bin/vitest run src/server/lib/dataforseo src/shared/error-codes.test.ts` / Expected: 追加分が FAIL
- [ ] **Step 3: 実装する。** 値は `getOptionalEnvValue` で要求ごとに読む。`LOCAL_DATA_UNSUPPORTED` は報告対象外にし、文言は `This feature isn't available from the local data server yet.` とする。
- [ ] **Step 4: 成功を確認する。** Run: `node_modules/.bin/vitest run --reporter=dot && node_modules/.bin/tsc --noEmit && node_modules/.bin/oxlint . --type-aware` / Expected: すべて成功。失敗があれば、変更前の main でも起きるかを確かめて区別する。
- [ ] **Step 5: コミット** `feat: allow pointing DataForSEO calls at a local data server`

### Task 8: 順位計測

**Files:**

- Create: `data-server/src/runner/worker.ts`
- Test: `data-server/test/runner-worker.test.ts`

**Interfaces:**

- Consumes: `Collector`、`Pacer`、`fetchLocalFinder`、OpenSEO の `/api/runner/{jobs,results,heartbeat}`（形は `src/types/schemas/runner.ts`）
- Produces: `createRunnerWorker(deps): { tick(): Promise<"idle" | "worked" | "paused">; start(): void; stop(): Promise<void> }`

- [ ] **Step 1: 失敗するテストを書く。** OpenSEO は偽の HTTP サーバーで受ける。
  - 12 位（2 ページ目）のサイトは `position: 12` で送られ、12 位までの全結果が DB にある。
  - 深さいっぱいまで調べて見つからない時だけ `position: null`、`status: "ok"`。
  - ブロックされたら結果を送らず、`heartbeat("cooldown")` を送る。休止中は `/jobs` を呼ばない。
  - 30 分後に戻ってきた同じジョブは、取得済みページを取り直さずに終わる。
  - `ParseError` は `status: "error"` で送る。
  - ジョブは 1 件ずつ受け取る（`limit=1`）。深さ 100 でも最長約 5 分で、30 分の回収期限に収まる。
  - ローカル枠は店舗サイトのドメインで照合し、全件を `local_pack_results` に残す。
  - 空きが 5GB 未満なら `/jobs` を呼ばず `paused`。
- [ ] **Step 2: 失敗を確認し、実装し、成功を確認する。** 該当なしの時の待ちは 60 秒。SIGINT では実行中の 1 件を終えてから止まる。Run: `npm test` / Expected: PASS
- [ ] **Step 3: コミット** `feat(data-server): run rank checks from the OpenSEO runner queue`

### Task 9: Lighthouse

**Files:**

- Create: `data-server/src/api/lighthouse.ts`
- Modify: `src/server/workflows/siteAuditWorkflowPhases.ts:41`（同時数）
- Test: `data-server/test/lighthouse.test.ts`、`src/server/lib/dataforseo/local-data-server.test.ts`

**Interfaces:**

- Produces: `POST /v3/on_page/lighthouse/live/json`。`result` は Lighthouse の報告書（`lhr`）1 件の配列。

- [ ] **Step 1: 失敗するテストを書く。** 同時に 2 件来ても 1 件ずつ実行する。`best_practices` を Lighthouse の `best-practices` に直す。`http`/`https` 以外は拒否する。実行中に締め切りが来たら 50402 を返し、結果は保存して次の要求（1 時間以内、同じ URL・端末）で返す。OpenSEO 側では、保存した実際の `lhr` を `fetchLighthouseResult` が読めることを確かめる。
- [ ] **Step 2: 失敗を確認し、実装し、成功を確認する。** Chrome は Playwright の Chromium を使う。OpenSEO 側の同時 URL 数は `DATAFORSEO_BASE_URL` があれば 1、なければ今の 5。
- [ ] **Step 3: 実物で確かめる。** `https://example.com` を PC・スマホの両方で測る / Expected: それぞれ 50 秒以内に 4 種のスコアが出る
- [ ] **Step 4: コミット** `feat(data-server): run Lighthouse locally`

### Task 10: つなげて確かめる

**Files:**

- Create: `runbooks/data-server.md`
- Modify: `.env.local`（Git 管理外）

- [ ] **Step 1: 手順書を書く。** 起動と停止、環境変数の表、休止時に見る場所、バックアップ（`pg_dump`）と復元、DataForSEO へ戻す方法（`DATAFORSEO_BASE_URL` を消す）、`runner/cli.mjs` と同時に動かさないこと。
- [ ] **Step 2: OpenSEO につなぐ。** `.env.local` に `DATAFORSEO_BASE_URL`、`DATAFORSEO_API_KEY`（`base64("local:<token>")`）、`RUNNER_TOKEN` を追加して再起動する。値は表示しない。
- [ ] **Step 3: 画面で確かめる。** (a) API キーを求める表示が出ない。(b) 検索結果の表示で「高田馬場 税理士」の上位が出る。(c) 「Self-hosted runner」で 1 語を計測し、順位とローカル枠が出る。(d) その順位が、シークレットウィンドウでの目視と前後 2 位以内。(e) サイト監査で Lighthouse のスコアが出る。(f) 未対応の画面（被リンクなど）で専用の文言が出る。
- [ ] **Step 4: 全体の検査。** Run: `cd data-server && npm test && npm run types:check`、直下で `node_modules/.bin/vitest run --reporter=dot`、`node_modules/.bin/tsc --noEmit`、`node_modules/.bin/oxlint . --type-aware`、`node_modules/.bin/prettier --check .`、`node_modules/.bin/knip` / Expected: すべて成功
- [ ] **Step 5: コミット** `docs: add data server runbook`
