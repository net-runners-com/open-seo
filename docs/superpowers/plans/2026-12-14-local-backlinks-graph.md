# 被リンクの土台（Common Crawl ドメイングラフ）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** DataForSEO の契約なしで、OpenSEO の被リンク画面に任意のドメインの参照元ドメインが出る状態にする。

**Architecture:** Common Crawl の逆向きドメイングラフ（BVGraph 形式）を `data-server/` がファイルのまま読む。取り込み時に 1 回だけ全体を走査し、位置表・ドメイン名の索引・強さの表を作る。OpenSEO は `DATAFORSEO_BASE_URL` でこちらを向き、`/v3/backlinks/*` を DataForSEO と同じ形で受け取る。

**Tech Stack:** Node 24（TypeScript をそのまま実行）、`node:http`、`node:fs`、`node:zlib`、`node:test`、Zod 4。新しい依存は足さない。

**Spec:** `docs/superpowers/specs/2026-12-14-local-seo-data-server-design.md`

## スペックからの変更（この計画で確定）

- **土台は Postgres に入れず、索引ファイルのまま引く。** 16.6 億リンクを表に入れると数十 GB になり、逆引きは位置表だけで足りる。Postgres は、巡回で集めた URL を貯める次の計画で入れる。
- **「強さ」は参照元ドメイン数から自前で計算する。** `round(100 × ln(1 + 参照元数) / ln(1 + 全ドメイン中の最大))`。推定値として扱い、DataForSEO の rank と同じものとは言わない。
- **URL・アンカー文・スパム度・増減は `null`。** 巡回ができるまで埋まらない。

## Global Constraints

- 待ち受けは `127.0.0.1` のみ。既定ポート 8795。`Authorization: Basic base64("local:<token>")` を必須とする。
- `cost` は常に `0`。`path` は要求パスを `/` で分けた配列。
- 未収集を `0` や「該当なし」として返さない。グラフにないドメインの参照元数は `null`。
- 未対応のパス・絞り込み・対象（ページ URL、サブドメイン）は、無視せず明示したエラーにする。
- `DATAFORSEO_BASE_URL` が未設定なら、OpenSEO の動作は今と完全に同じ。
- グラフの取り込みは、`.properties` の `nodes` `arcs` `copiedarcs` `intervalisedarcs` `residualarcs` と一致した時だけ完了とする。
- Google の検索結果は取得しない。`runner/` と `opengeo` は変更しない。
- コミットは `feat/local-data-server` に行う。push はしない。

## Review Focus

1. **参照元が数百万ある大手ドメイン** — 50 秒以内に返り、メモリ不足で落ちない（Task 4 で実測）。
2. **グラフにないドメイン** — 0 件ではなく「不明」になる（Task 2、Task 3）。
3. **スパム除外が既定で有効** — スパム度が未収集でも、全行が消えない（Task 3）。
4. **取り込みの途中で止まった索引** — 使われず、作り直しを促す（Task 1）。
5. **サブドメインやページ URL を入れた** — 親ドメインの数字を黙って返さない（Task 3）。

## File Structure

```
data-server/
  src/graph/bit-reader.ts     ファイルからのビット読み出し（前から走査・途中へ移動）
  src/graph/bvgraph.ts        BVGraph の 1 件読みと全走査
  src/graph/names.ts          番号 ↔ ドメイン名
  src/graph/domain-graph.ts   索引を開いて参照元を返す
  src/backlinks/filters.ts    DataForSEO 形式の絞り込みを関数にする
  src/backlinks/endpoints.ts  /v3/backlinks/* の応答
  src/server.ts  src/config.ts  src/main.ts
  scripts/build-graph.ts      索引の作成
src/server/lib/dataforseo/core.ts       接続先の切り替え
src/serverFunctions/localData.ts        ローカルデータの状態
src/client/features/local-data/LocalDataNotice.tsx
```

### Task 1: BVGraph の読み取りと索引作成

**Files:** Create `src/graph/bit-reader.ts`, `src/graph/bvgraph.ts`, `scripts/build-graph.ts`。Test `test/bvgraph.test.ts`。

**Interfaces（Produces）:**

- `class BitReader { constructor(fd: number, chunkBytes: number); seek(bit: number): void; position(): number; unary(): number; gamma(): number; zeta3(): number }`
- `parseProperties(text: string): GraphProperties`（`nodes`, `arcs`, `copiedArcs`, `intervalisedArcs`, `residualArcs`, `windowSize`, `minIntervalLength`。既定以外の `compressionflags` や `zetak != 3` は例外）
- `scanGraph(reader, props, onNode: (node, bitOffset, outdegree) => void): ScanTotals`
- `readSuccessors(reader, props, offsetOf: (node) => number, node): Uint32Array`（昇順）
- 出力: `<release>/index/offsets.f64`、`ranks.u8`、`meta.json`。`meta.json` は最後に書き、ないものは未完成とみなす

- [ ] 失敗するテスト: 手で符号化した小さなグラフ（参照コピー・区間・残差・出次数 0 を含む）で、全走査の合計と `readSuccessors` の結果が元の隣接リストと一致する
- [ ] 失敗を確認 → 実装 → 成功を確認
- [ ] コミット

### Task 2: ドメイン名の索引と参照元の取得

**Files:** Create `src/graph/names.ts`, `src/graph/domain-graph.ts`。Test `test/domain-graph.test.ts`。

**Interfaces（Produces）:**

- `openDomainGraph(releaseDir: string): DomainGraph`
- `DomainGraph.lookup(domain: string): number | null`
- `DomainGraph.referrers(node: number): Uint32Array`、`rank(node): number`、`names(nodes: Uint32Array): string[]`（`nodes` は昇順）、`release: string`

- [ ] 失敗するテスト: `note.com` ↔ `com.note` の変換、先頭・末尾・ブロック境界の名前が引ける、ない名前は `null`、`meta.json` がない索引は開けない
- [ ] 失敗を確認 → 実装 → 成功を確認 → コミット

### Task 3: 被リンクの応答とサーバー

**Files:** Create `src/backlinks/filters.ts`, `src/backlinks/endpoints.ts`, `src/server.ts`, `src/config.ts`, `src/main.ts`。Test `test/backlinks-api.test.ts`。

応答:

| パス                                      | 返すもの                                                                                             |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `/v3/backlinks/summary/live`              | `referring_domains`, `rank`。ほかは `null`                                                           |
| `/v3/backlinks/referring_domains/live`    | `domain`, `rank`。`total_count` は絞り込み後の件数                                                   |
| `/v3/backlinks/backlinks/live`            | `domain_from`, `domain_from_rank`。URL などは `null`。`total_count` は `one_per_domain` の時だけ返す |
| `/v3/backlinks/history/live`              | 空の一覧（推移は未収集）                                                                             |
| `/v3/backlinks/domain_pages_summary/live` | 未対応エラー                                                                                         |
| `GET /local/status`                       | グラフの版、ドメイン数、リンク数                                                                     |

絞り込みで値が `null` の時: スパム度の `<=`、`is_lost = false`、`is_broken = false` は通す（悪いと分かった行だけを隠す条件のため）。それ以外は通さない。値が未収集の列で並べ替えを頼まれたら、強さの降順にする。

- [ ] 失敗するテスト（実際に HTTP で呼ぶ）: トークン違いは 401、`cost` 0、グラフにないドメインは `referring_domains: null`、スパム除外つきでも行が残る、`dofollow = true` は 0 行、include/exclude と offset/limit、ページ URL・サブドメイン・未知の列・`domain_pages_summary` はエラー
- [ ] 失敗を確認 → 実装 → 成功を確認 → コミット

### Task 4: 実データの取り込みと実測

- [ ] `npm --prefix data-server run build:graph`。`.properties` の 5 つの値と一致することを確認
- [ ] 日本の中小サイト・大手・参照元が最多のドメインで、応答時間とメモリを測る。50 秒を超えるなら直す
- [ ] 参照元の数件について、実ページを開いてリンクの有無を確かめる（グラフは最大で数か月前なので、消えたものは「消失」と数える）

### Task 5: OpenSEO をつなぐ

**Files:** Modify `src/server/lib/dataforseo/core.ts`, `core.test.ts`, `serp-location-validate.ts`, `src/env.d.ts`, `.env.example`。Create `src/serverFunctions/localData.ts`, `src/client/features/local-data/LocalDataNotice.tsx`。Modify `BacklinksPage.tsx`。

- [ ] 失敗するテスト: `DATAFORSEO_BASE_URL` があればその接続先へ送る。なければ `https://api.dataforseo.com` のまま
- [ ] 実装。地域名の検証は、設定時だけ `<BASE_URL>/sandbox` へ送る
- [ ] 被リンク画面に 1 行: グラフの版、ドメイン単位のみであること、サブドメインを含むこと、強さが推定であること。未設定なら出さない
- [ ] 実画面で確認（概要、Backlinks、Referring Domains、Top Pages、絞り込み、ページ送り）
- [ ] ルートの `tsc`、関係する vitest、oxlint、knip → コミット

### 最後

別のレビュアーによるブランチ全体の確認（executing-plans の Final Review）。

## この計画でやらないこと

参照元サイトの巡回（URL・アンカー文・nofollow・生存確認）、新しいリンクの監視、推移。次の計画で作る。
