# 参照元サイトの巡回 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 参照元ドメインのうち、実際にリンクしているページを見つけ、URL・アンカー文・nofollow・生死を被リンク画面に出す。

**Architecture:** `data-server/` の中に巡回係を置く。グラフが教える参照元ドメインを、画面のボタンで 100 件ずつ巡回し、見つけたリンクを SQLite に貯める。一覧の応答は、グラフのドメイン行に巡回で見つけたリンクを重ねて作る。

**Tech Stack:** Node 24、`node:sqlite`、`undici`（接続先 IP の検査のため）、`htmlparser2`、Zod 4。

**Spec:** `docs/superpowers/specs/2026-12-14-local-seo-data-server-design.md`、前の計画 `2026-12-14-local-backlinks-graph.md`

## 実測（2026-12-14、作り込む前の試作）

| 対象       | 到達できたサイト | リンクを見つけた | 1 サイトの要求数 |
| ---------- | ---------------- | ---------------- | ---------------- |
| zeiri4.com | 47 / 60          | 17（36%）        | 約 12            |
| openseo.so | 49 / 50          | 29（59%）        | 約 15            |

効いた方法は、WordPress の公開検索 API（`/wp-json/wp/v2/posts?search=`）と、URL に対象の名前を含むページを先に見ること。サイトマップとトップページのリンクだけを上から見ても見つかりにくい。

## スペックからの変更

- **DB は Postgres ではなく SQLite。** 利用者 1 人・1 プロセスで、常駐サービスとイメージの取得が要らなくなる。表は正規化したままなので後から移せる。
- **巡回は画面のボタンで始める。** 見ただけで数百サイトへアクセスしない。既知リンクの再確認だけは表示の時に自動で行う。

## Global Constraints

- User-Agent は `OpenSEO-LocalCrawler/0.1`。ブラウザを装わない。個人情報やプロジェクト名を送らない。
- robots.txt を origin ごとに守る。5xx や到達不能なら、その origin は見ない。`Crawl-delay` も守る。
- 1 ドメインあたり 1 秒 1 要求以下、1 サイト 30 要求まで、同時に 20 サイトまで。
- 403 / 429 が返ったらそのサイトを止め、`blocked` と記録する。回避しない。
- 内部ネットワークの IP には接続しない。転送先も毎回検査する。応答は 3MB、15 秒まで。
- 見つからなかったことを「リンクなし」と記録しない。「N ページ見たが見つからず」として残す。
- 消失とするのは、ページが開けてリンクがない時と 404 / 410 の時だけ。時間切れ・5xx・403 では状態を変えない。
- 見つけた件数を総数として出さない。概要の Backlinks は `null` のまま。

## Review Focus

1. **参照元が内部 IP や巨大ファイルを返す** — 接続・読み込みを止める。
2. **Shift_JIS / EUC-JP のページ** — アンカー文が化けない。
3. **巡回の途中で停止** — 再起動後に続きから進む。
4. **一部だけ収集済みの時の絞り込み** — 未確認の行を「該当しない」と決めつけた件数にしない。
5. **同じサイトへの要求が複数の対象から重なる** — 1 秒 1 要求を超えない。

## File Structure

```
data-server/src/crawl/
  robots.ts         robots.txt の解釈
  fetcher.ts        安全で礼儀正しい取得（IP 検査、間隔、上限、文字コード）
  extract-links.ts  HTML から対象へのリンクとサイト内リンクを取る
  site.ts           1 サイトの中からリンク元ページを探す
  store.ts          SQLite
  crawler.ts        待ち行列と同時実行、再確認
src/serverFunctions/localData.ts、src/client/features/local-data/  開始ボタンと進み具合
```

### Task 1: robots とリンク抽出

`parseRobots(text): { allows(url: URL): boolean; crawlDelayMs: number; sitemaps: string[] }`、`extractPage(html, pageUrl, target): { links: FoundLink[]; internal: string[] }`、`FoundLink = { urlTo, anchor, itemType: "anchor" | "image", rel: string[], dofollow }`

- [ ] テスト: 専用の組が `*` より優先、最長一致、`*` と `$`、サブドメインへのリンクも対象、`notexample.com` は対象外、`<base>`、画像リンクの alt、`nofollow` / `ugc` / `sponsored`
- [ ] 実装、コミット

### Task 2: 取得

`createFetcher({ allowPrivate? }): Fetcher`、`Fetcher = (url: string) => Promise<FetchResult>`、`FetchResult = { status, url, html } | { error: "refused" | "unreachable" | "disallowed" }`

- [ ] テスト（手元の HTTP サーバー）: 内部 IP は拒否、転送先も検査、3MB で打ち切り、Shift_JIS の復号、同じドメインへの間隔、robots 5xx は取得しない
- [ ] 実装、コミット

### Task 3: サイト内の探索と保存

`crawlSite(fetcher, { target, domain }): Promise<SiteResult>`。順番は、トップページ → WordPress 検索 → URL に対象の名前を含むページ → そのほか。リンクは必ず実ページを開いて確かめる。

SQLite: `crawl_sites(target, domain, status, pages, crawled_at)`、`links(target, domain_from, url_from, url_to, anchor, item_type, rel, dofollow, first_seen, last_checked, lost_at)`

- [ ] テスト: 見つける順番、403 で止まる、30 要求で止まる、再確認で消失・復活・状態維持、再起動後の再開
- [ ] 実装、コミット

### Task 4: 一覧に重ねる

- [ ] テスト: `one_per_domain` は確認済みリンクを 1 件、`as_is` は全件とドメインだけの行、`first_seen` 降順は確認済みが先、収集済みなら `dofollow` で絞れる、Top Pages は確認済みリンクから集計
- [ ] `POST /local/crawl { target, limit }`、`GET /local/crawl?target=`
- [ ] 実装、コミット

### Task 5: 画面

- [ ] 「Find linking pages」ボタンと進み具合（確認したサイト数、見つけた数）。終わったら一覧を読み直す
- [ ] 実サイトで通しの確認、全チェック、コミット、レビュー
