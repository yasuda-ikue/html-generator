# CLAUDE.md — 静的HTMLサイト生成・更新ツール（プロトタイプ版）実装規約

## 1. 唯一の正（Single Source of Truth）
- 本プロジェクトの仕様は **`docs/design-spec.md`（統合最終確定版 v1.6.2）** を唯一の正とする。
- 実装・テスト・設定変更の際は必ず `docs/design-spec.md` を先に参照し、設計書に記載された型契約・不変条件・セキュリティ境界・CSSトークンから逸脱しないこと。
- 仕様上の矛盾や環境制約で設計通りの実装が困難な場合は、**独断で仕様を緩和せず作業を停止し、原因と選択肢を人間へ報告して承認を得る**こと。

---

## 2. 絶対厳守ルール（緩和・省略・迂回を全面禁止）

エラーやテスト失敗を解消する目的であっても、以下の設定・制約を緩めてはならない。

### 2.1 サプライチェーン防御（最重要）
- **パッケージマネージャ固定:** `pnpm@11.29.0` のみ使用する。`npm`・`yarn`・`npx`（特に `npx only-allow` のような外部無検証実行）の使用は禁止。`preinstall` は Node.js 標準機能のみのゼロ依存チェックとする。
- **`pnpm-workspace.yaml` の改変禁止:** 以下の8項目を削除・コメントアウト・緩和してはならない。
  - `minimumReleaseAge: 10080`
  - `minimumReleaseAgeStrict: true`
  - `blockExoticSubdeps: true`
  - `trustPolicy: no-downgrade`
  - `strictDepBuilds: true`
  - `savePrefix: ""`
  - `pmOnFail: error`
  - `engineStrict: true`
- **例外追加の承認制:** `dangerouslyAllowAllBuilds` は使用禁止。`allowBuilds`・`minimumReleaseAgeExclude`・`trustPolicyExclude` への新規追加が必要になった場合は、**即座に作業を止め、対象パッケージ名・バージョン・理由を人間へ報告して承認を得る**こと。
- **ゼロ外部CDN・依存最小化:** ツール本体および生成テンプレートに外部CDN（unpkg / jsdelivr / cdnjs / Google Fonts等）を含めない。ブラウザ標準API（`Canvas API`・`createImageBitmap`・`crypto.randomUUID`・`FileReader`）で実装できる処理へ外部ライブラリを追加しない。

### 2.2 公開前社外秘データの保護・プレビュー隔離
- **iframeサンドボックス緩和禁止:** プレビュー用iframeは必ず `sandbox="allow-scripts"` のみとし、**`allow-same-origin` を絶対に付与しない**。
- **プレビューでの計測タグ出力禁止:** `htmlGenerator` の `mode: "preview"` では GA4 および Microsoft Clarity のスニペットを一切出力しない（出力するのは `mode: "export"` かつ有効ID検証通過時のみ）。
- **プレビュー専用メタCSPの強制:** `mode: "preview"` の `<head>` 最上部に以下を必ず埋め込むこと。
  `default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none';`
- **プレビュー画像の解決:** プレビュー対象ページで参照する画像のみ Data URL（`data:image/...`）へ変換して注入する（`null` オリジンでの `blob:` URL 依存を避ける）。
- **`postMessage` 送信元検証:** 親画面の `message` リスナーでは必ず `event.source === iframeRef.current?.contentWindow`、ペイロード型、および対象 `targetPageId` の実在を検証すること。
- **本番CSPのビルド時自動注入:** `index.html` には `<meta name="robots" content="noindex, nofollow">` のみを置き、`vite.config.ts` の `transformIndexHtml` で `command === "build"` 時のみ以下を自動注入する（テスト通過のためにCSPを削ったり緩めたりしないこと）。
  `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'none'; frame-src 'self'; object-src 'none'; form-action 'none'; base-uri 'self';`
- **検索クローラー遮断の多層化:** `index.html` の `noindex, nofollow` に加え、`public/robots.txt`（`User-agent: *` / `Disallow: /`）を必ず配置し、ビルド後の `dist/robots.txt` 存在を検証すること。
- **XSS / `<style>` 脱出防止:** 利用者の `customHtml` をツール本体DOMへ直接挿入しない。インライン `<style>` へ出力する全経路で `</style`（大文字小文字不問）を `<\/style` へサニタイズする。通常ブロックのテキスト・`alt`・メタ情報は全件HTMLエスケープする。

### 2.3 データ整合性・静的出力契約
- **原子的保存（IndexedDB）:** 画像アップロード時点では IndexedDB へ書き込まず、ストアの `pendingAssetBlobs` に保持する。`saveProject` 実行時に `["projects", "asset_blobs"]` の**単一 `readwrite` トランザクション**内で「リビジョン照合（不一致時は `CONFLICT_DETECTED`）-> `site.json` 保存 -> `pendingBlobs` 保存 -> 孤立Blob回収」を一括実行する。
- **未保存エクスポート防止:** `isDirty === true` の状態で `_dist.zip` または `.siteproj.zip` を出力する際は、必ず保存確認ダイアログを挟み、古いデータが出力されないようにする。
- **出力静的サイトの制約:** ディレクトリ型URL統一（`{slug}/index.html`）、階層深度に応じた純粋相対パス（`<base>` タグ出力禁止）、UTF-8（BOMなし）、ファイル名 `[a-z0-9_-]` 小文字統一を厳守する。

---

## 3. アーキテクチャ・実装ルール

### 3.1 依存方向とルーティング制約
- 一方向依存を厳守する:
  - `src/features/` -> `src/store/` -> `src/ports/`・`src/domain/`
  - `src/adapters/` -> `src/ports/`・`src/domain/schema/`
  - **`src/domain/` は React・Zustand・IndexedDB・`window.localStorage` へ一切依存しない純粋ロジック層とする。**
- **静的ホスティング互換ルーティング:** SPAルーティングは必ず **`HashRouter`（`#/...`）** を使用する。サーバー側フォールバックに依存する `BrowserRouter` は使用禁止とする。

### 3.2 デザインシステム基準（v1.6.2）
- コンテナ最大幅 `1280px`、左右パディング `16px`、ブレイクポイント `1024px`（`375px` まで完全担保）。
- スペーシングはすべて `px` 固定の `8px` 基準トークン（`--space-1: 8px` 〜 `--space-10: 80px`）とし、`rem` による端数崩れを防ぐ。
- フォントサイズ: PC（`1024px`以上）`base: 16px / h1: 34px / h2: 26px / h3: 20px`、タブレット以下（`1023px`以下）`base: 14px / h1: 24px / h2: 20px / h3: 18px`。
- 余白リズム: TOPヒーロー上下 `PC 80px / SP 56px`、下層ヘッダー上下 `PC 48px / SP 32px`、セクション間 `PC 56px / SP 40px`、通常ブロック間 `PC 24px / SP 16px`、`h2` 直後 `PC 24px / SP 16px`、`h3` 直後 `16px`。

### 3.3 エラー処理・コード品質
- 全例外は `src/shared/` の統一エラー型（`AppErrorCode`）へ正規化し、生のスタックトレースをUIへ露出しない。
- `// ... 省略` や未実装スタブ（TODO）を残さず、実行経路を完全に書き切る。

---

## 4. 標準コマンドと完了ゲート

各実装ステップの終了時に、該当する検証コマンドをすべて実行し、**終了コード 0** を確認してから完了報告を行うこと。テスト失敗時にアサーションを削除・弱体化して通過させてはならない。

```bash
pnpm install --frozen-lockfile   # 依存導入・サプライチェーン検証
pnpm test                        # Vitest 単体・結合テスト
pnpm build                       # TypeScript型検査 + 本番ビルド（CSP自動注入・robots.txt同梱）
pnpm preview                     # ビルド成果物のローカル配信
pnpm test:e2e                    # Playwright E2E（pnpm preview + HashRouterリロード + 解凍ZIP検証）
pnpm audit --audit-level=high    # High以上の脆弱性監査
```