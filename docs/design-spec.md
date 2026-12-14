# 静的HTMLサイト生成・更新ツール 構成・技術設計書（実装用完全統合版 v1.6.2）

- **ステータス:** 実装進行可（フェーズ横断最終レビュー判定: **Go** / Blocker 0件・High 0件）
- **対象範囲:** プロトタイプ実装版（Google Cloud申請なし・サーバーレス・ブラウザ完結SPA）
- **参照上流ドキュメント:** 要件定義書（最終確定版 v1.2）
- **想定配布先URL:** `https://prototype-hiroba-manual.dw-startup-sandbox.dev.nicovideo.jp/`
- **本書の役割:** 実装・テスト・レビューにおける唯一の正（Single Source of Truth）。実装時にセキュリティ設定やデータ不変条件を無断で緩和・省略してはならない。

---

## 0. プロジェクト概要・採用方針・スコープ差分

### 0.1 背景と目的
社内の静的ホスティングサーバー（**サブディレクトリ配下**）へ公開する複数ページ構成のWebサイトについて、HTML/CSSを少し書けるレベルの社内チームメンバー（数名〜数十名、想定最大50名）が、ブラウザ上で作成・再編集・画像軽量化・計測タグ設定を行い、そのまま手動アップロード可能な静的ファイル一式を出力できる社内ツールを構築する。

### 0.2 基本制約と前提
- **公開前データの機密性:** 公開用サイトの作成が目的だが、**公開前は社外秘**。外部サーバーへ一切データを送信しない構造とする。
- **出力ホスティング制約:** 静的サイトのみ対応／サブディレクトリ配下へ手動アップロード／ディレクトリ型URL統一（`{slug}/index.html`）／文字コード **UTF-8（BOMなし）**／ファイル名は **半角英小文字・数字・ハイフン（`-`）・アンダースコア（`_`）のみ**。
- **運用・コスト制約:** ランニングコスト月額0円、管理者1名で最小限の保守（月2時間以内）。
- **サプライチェーン対策（必須）:** `pnpm@11.29.0` 固定、公開から7日間（10,080分）のクールダウン期間、非標準依存・信頼低下・未承認ビルドスクリプトの遮断、外部CDN完全禁止。

### 0.3 採用アーキテクチャと2系統ZIP分離
GCP申請を行わず、月額0円・外部通信ゼロでプロトタイプ検証を完結させるため、**ブラウザ完結SPA（IndexedDB永続化 ＋ 2系統ZIP入出力）** を採用する。データ永続化層を `StorageAdapter` で抽象化し、本採用時に `GoogleDriveAdapter` を無改修で差し込める設計を維持する。

1. **公開用静的サイトZIP（`{project}_dist.zip`）**
   社内ホスティングサーバーの任意のサブディレクトリ配下へそのまま手動アップロードする完成品（HTML・CSS・JS・画像のみ、UTF-8 BOMなし、純粋相対パス解決済み）。
2. **再編集・共有用プロジェクトパッケージ（`{project}.siteproj.zip`）**
   `site.json` と `assets/` を格納した保存・引き継ぎ用パッケージ。チーム共有・バックアップ時は社内Googleドライブの共有フォルダへ手動配置し、他メンバーがツールへインポートして編集を引き継ぐ。

### 0.4 要件定義書（v1.2）とのプロトタイプ限定スコープ差分表
プロトタイプではGCP申請を行わない方針に伴い、以下の要件を**意図的に本採用フェーズへ延期**する。

| 要件定義書 v1.2 の要件 | プロトタイプ（本設計）での扱い | 本採用（Google Drive API導入）時の対応 |
| :--- | :--- | :--- |
| 社内Googleアカウント認証（組織内OAuth） | **対象外（延期）** — 配布先アクセス制限（社内NW限定等）で保護 | 部署GCP内部OAuthクライアントを有効化 |
| ロール別権限連動（作成者・管理者・閲覧者） | **対象外（延期）** — 全操作可能な単一編集モード | Drive API `capabilities.canEdit` による自動ロール制御を復帰 |
| Googleドライブ自動保存・自動同期 | **代替方式** — IndexedDB保存 ＋ `.siteproj.zip` 手動共有 | `GoogleDriveAdapter` へ差し替え |
| 監査ログ（90日〜1年保持） | **対象外（延期）** — `site.json` 内の `updatedAt` のみ記録 | `_audit/YYYY-MM.jsonl` およびDrive監査ログへ記録 |
| 複数ページ・ディレクトリ型・2テンプレ・9ブロック・画像軽量化・GA4/Clarity・サブディレクトリZIP出力 | **完全実装（MVP 100%対象）** | コアロジックをそのまま継続利用 |

### 0.5 Out of Scope（やらないこと）
- ホスティングサーバーへのFTP/SFTP/CI自動アップロード
- Google Workspace外（サードパーティBaaS/DB等）への公開前データ保存
- ファイル型URL（`about.html`）との混在出力
- フォーム送信バックエンド・会員認証・サイト内検索API等の動的機能
- リアルタイム同時共同編集、ピクセル単位の自由レイアウトノーコード機能
- ツール本体および生成テンプレートにおける外部CDN（unpkg / jsdelivr / 外部Webフォント等）利用

---

## 1. システム構成・採用技術スタック・信頼境界

### 1.1 採用技術スタック

| レイヤー | 採用技術 | 選定理由 |
| :--- | :--- | :--- |
| **パッケージ管理・サプライチェーン防御** | **pnpm `11.29.0` 固定**（`engines.pnpm: ">=11.29.0"`、`engines.node: ">=22.0.0"`） | TypeScript実装の安定性と、7日間クールダウン・非標準依存禁止・信頼低下検知・ビルドスクリプト厳格制御・`pmOnFail: error` をネイティブサポート。 |
| **UI / フロントエンド** | TypeScript + React 19 + Vite + Tailwind CSS | 型安全なスキーマ駆動開発が可能で、1人保守でも長期維持しやすい。 |
| **ルーティング** | `HashRouter`（`#/...` 形式） | 静的ホスティングサーバー側のフォールバック設定なしで下層リロード404を確実に防止。 |
| **スキーマ検証** | Zod | `site.json`・ツリー不変条件・スラッグ・ファイル名・GA4/Clarity ID・URLスキームのランタイム検証を一元化。 |
| **状態管理** | Zustand + Immer | ページツリー・ブロック配列の不変更新、未保存状態（Dirty State）、未保存画像メモリ保持（`pendingAssetBlobs`）を簡潔に管理。 |
| **ローカル永続化** | IndexedDB（`idb` ラッパー） | 複数プロジェクトと最大50MB級の画像Blobを単一トランザクション制御下で永続化。 |
| **画像最適化** | ブラウザ標準 `Canvas API` / `createImageBitmap` | 外部依存・外部通信なしでリサイズ・圧縮・透過維持WebP変換を実行。 |
| **ZIP生成・展開** | `fflate` | 高速・軽量で、UTF-8（BOMなし）出力とZIP展開時サイズ上限・パス検査を厳密制御可能。 |
| **テスト基盤** | Vitest（単体/結合）＋ Playwright（E2E） | コンパイラ・パス解決・セキュリティ境界・ビルド成果物のCSP/無通信・サブディレクトリ実描画を自動検証。 |

### 1.2 コンポーネント責務と信頼境界
外部ネットワーク通信を一切行わない構成としたうえで、ブラウザ内に **2つの厳格な信頼境界** を設ける。

1. **信頼境界1: ツール本体オリジン（Editor SPA ＋ IndexedDB）**
   - 外部サーバーとの通信を行わない（本番ビルド時は `connect-src 'none'` を強制）。公開前社外秘データの外部送信経路を構造上ゼロにする。
   - 利用者が入力した `customHtml` はツール本体のDOMへ一切直接挿入しない。
2. **信頼境界2: プレビュー用サンドボックスiframe（非信頼コンテンツ実行領域）**
   - `sandbox="allow-scripts"` のみ（**`allow-same-origin` を絶対に付与しない**）かつ `srcdoc` による opaque origin（`null` オリジン）で描画し、ツール本体DOMおよびIndexedDBへのアクセスを物理遮断する。
   - **プレビュー専用メタCSP強制挿入:** `preview` モード生成HTMLの `<head>` 最上部へ以下を必ず埋め込み、カスタムHTML/CSS経由の外部通信・フォーム送信・ベースURL改変を完全に遮断する。
     ```html
     <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none';">
     ```
   - **プレビュー画像解決方式:** `null` オリジン環境でのブラウザ差異（Safari等での `blob:` URL制約）を排除するため、プレビュー対象ページで参照している画像のみを **Data URL（`data:image/...;base64,...`）へ変換してHTML内へ注入** する。
   - **計測タグの完全抑止:** `preview` モードではGA4・Microsoft Clarityのスニペットを一切出力しない（設定状態はプレビュー枠外のツール本体UIに「計測ID設定済み（出力ZIPへ反映）」バッジで表示する）。
   - **`postMessage` 送信元検証:** iframe内での疑似ページ遷移通知を受信する際、親ウィンドウは必ず `event.source === iframeRef.current?.contentWindow` を検証し、ペイロード型（`{ type: "PREVIEW_NAVIGATE", targetPageId: string }`）と対象 `pageId` の存在チェックを通過した場合のみページ切替を実行する。

---

## 2. ディレクトリ構成とパッケージ・設定ファイル契約

### 2.1 ディレクトリ構成と依存方向
純粋ロジック（`src/domain/`）をReactおよびIndexedDBから完全に分離する一方向依存を厳守する。
- `features` -> `store` -> `ports` / `domain`
- `adapters` -> `ports` / `domain/schema`
- `domain` -> 他層へのインポート禁止（標準Web API・Zod・`fflate` のみ許容）

```text
./
├── .claude/
│   └── settings.json                # Claude Code 権限ガード（allow / ask / deny）
├── docs/
│   └── design-spec.md               # 本設計書
├── public/
│   └── robots.txt                   # 全クローラー拒否（ビルド時に dist/robots.txt へ自動同梱）
├── CLAUDE.md                        # Claude Code 実装規約
├── index.html                       # <meta name="robots" content="noindex, nofollow"> 記載
├── package.json                     # packageManager固定・engines・ゼロ依存preinstall
├── pnpm-workspace.yaml              # 5層サプライチェーン防御設定（pnpm 11.29.0 準拠）
├── pnpm-lock.yaml                   # ロックファイル厳格管理
├── vite.config.ts                   # 本番ビルド時のみ厳格メタCSP自動注入（transformIndexHtml）
├── playwright.config.ts             # ビルド成果物（pnpm preview）および解凍ZIPサブディレクトリ検証
└── src/
    ├── main.tsx
    ├── app/                         # HashRouter、共通ヘッダー（常設保存ボタン・Dirty表示）、ErrorBoundary
    ├── domain/                      # 【純粋ロジック層：React・ブラウザストレージ非依存】
    │   ├── schema/                  # Zodスキーマ・ツリー不変条件（SiteProject, PageNode, Block, AssetMeta）
    │   ├── compiler/                # 静的サイト生成エンジン
    │   │   ├── pathResolver.ts      # 階層深度に応じた純粋相対パス計算・ファイル名小文字正規化・index.html付与制御
    │   │   ├── htmlGenerator.ts     # mode("preview"|"export")切替、テンプレ/共通パーツ/9ブロック/カスタムHTML・CSS処理
    │   │   ├── analytics.ts         # GA4/Clarity ID検証と公式スニペット生成（exportモード専用）
    │   │   ├── linkChecker.ts       # 内部リンク切れ・未解決プレースホルダー・ルート相対パス・OGP絶対URL検知
    │   │   ├── commonAssets.ts      # 出力用 common.css（v1.6.2トークン） / common.js（SPメニュー開閉＋ARIA）の生成
    │   │   └── zipPackager.ts       # UTF-8(BOMなし)検証と公開用静的サイトZIP生成（fflate）
    │   ├── templates/               # 初期テンプレート定義（topTemplate, subpageTemplate）およびスタータープリセット
    │   └── image/                   # ブラウザ側画像軽量化（GIFスキップ・PNG透過維持・容量逆転ガード）
    ├── ports/
    │   └── storageAdapter.ts        # StorageAdapter契約（将来のGoogleDriveAdapter差し込み口）
    ├── adapters/
    │   └── local/
    │       ├── indexedDbStore.ts    # 単一トランザクション楽観的ロック・一括Blob保存/回収・全消去
    │       ├── projectBundler.ts    # .siteproj.zip 書き出し・ZIPスリップ/ボム/schemaVersion検証読込
    │       └── localStorageAdapter.ts # StorageAdapter実装
    ├── store/                       # Zustandストア（編集状態、Dirty検知、pendingAssetBlobs、プレビュー状態）
    ├── features/                    # 画面機能UI
    │   ├── projectList/             # SCR-02: 一覧・新規作成・複製・.siteproj.zip入出力・全データ消去
    │   ├── editor/                  # SCR-03: ページツリー・共通パーツ・テンプレ/9ブロック編集・カスタムCSS/HTML
    │   ├── assets/                  # SCR-04: 画像管理・リサイズ設定（前後容量比較）・未使用検知・欠損警告
    │   ├── preview/                 # SCR-05: サンドボックスiframeプレビュー（PC/Tablet/SP切替・計測IDバッジ・疑似遷移）
    │   └── export/                  # SCR-06: 出力前プリフライトチェック・未保存確認ダイアログ・公開用ZIP生成UI
    └── shared/                      # 共通UIパーツ、統一エラーコード定義、定数
```

### 2.2 ルート設定ファイル確定契約

#### `pnpm-workspace.yaml`（pnpm 11.29.0 準拠・改変厳禁）
```yaml
minimumReleaseAge: 10080       # 公開後7日間（10,080分）未満のバージョンを拒否
minimumReleaseAgeStrict: true  # 条件未達時のフォールバック解決を禁止
blockExoticSubdeps: true       # 推移的依存のgit/tarball URL等を禁止
trustPolicy: no-downgrade      # 公開元の信頼レベル低下を検知・ブロック
strictDepBuilds: true          # 未承認ライフサイクルスクリプトがあればinstall失敗
savePrefix: ""                 # 依存追加時は ^ なしの厳密バージョンで固定
pmOnFail: error                # packageManager不一致時は暗黙DLせずエラー停止
engineStrict: true             # engines.node (>=22.0.0) 不一致を警告ではなくエラー停止

# 必要最小限のビルドスクリプト許可リスト（実装時に実測して最小化）
allowBuilds:
  esbuild: true
```

#### `package.json` 必須制約（ゼロ依存 `preinstall`）
`npx only-allow` のような外部レジストリ経由の無検証実行は禁止し、Node.js標準機能のみで `npm` / `yarn` 誤実行を遮断する。
```json
{
  "packageManager": "pnpm@11.29.0",
  "engines": {
    "node": ">=22.0.0",
    "pnpm": ">=11.29.0"
  },
  "scripts": {
    "preinstall": "node -e \"if (!/pnpm/.test(process.env.npm_execpath || '')) { console.error('ERROR: Use pnpm@11.29.0 (see packageManager in package.json).'); process.exit(1); }\"",
    "dev": "vite",
    "build": "tsc -b && vite build",
    "preview": "vite preview",
    "test": "vitest run",
    "test:e2e": "playwright test"
  }
}
```

#### `index.html` と `vite.config.ts` の開発／本番CSP自動分離契約
- `index.html` には `<meta name="robots" content="noindex, nofollow">` のみを静的に記載する。
- `vite.config.ts` の `transformIndexHtml` フックで **`command === "build"` の場合のみ** 以下の厳格メタCSPを `<head>` へ自動挿入する（開発時の Vite HMR を阻害せず、本番ビルドへの記載漏れを構造的に防ぐ）。
```html
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'none'; frame-src 'self'; object-src 'none'; form-action 'none'; base-uri 'self';">
```

#### `public/robots.txt`（クローラー遮断・多層防御）
`index.html` の `noindex, nofollow` に加え、静的配信ルートに以下を必ず同梱し、ビルド時に `dist/robots.txt` へ出力されること。
```text
User-agent: *
Disallow: /
```

---

## 3. 画面構成・操作フロー・状態管理設計

### 3.1 画面一覧
- **ルーティング方式:** 静的ホスティングサーバー側のSPAフォールバック設定なしで下層リロード404を防ぐため、必ず **`HashRouter`（`#/...` 形式）** を採用する（History API / `BrowserRouter` は使用しない）。

| 画面ID | ルート（HashRouter） | 機能概要 |
| :--- | :--- | :--- |
| **SCR-02** | `#/`（プロジェクト一覧） | ブラウザ内プロジェクト一覧、検索、新規作成、複製、アーカイブ表示、`.siteproj.zip` インポート／エクスポート、確認ダイアログ付き「ブラウザ内の全データを消去」ボタン |
| **SCR-03** | `#/projects/:id/edit` | 3ペインエディタ（左：ページツリー＆サイト共通設定 / 中：テンプレ・9ブロック・計測ID・カスタムCSS/HTML編集＋記法挿入ボタン / 右：リアルタイムプレビュー＋計測設定ステータスバッジ） |
| **SCR-04** | `#/projects/:id/assets` | 画像アセット一覧、アップロード時のリサイズ/軽量化オプション（変換前後サイズ表示・元ファイル維持選択）、未使用チェック、削除（保存確定時に実Blob回収） |
| **SCR-05** | `#/projects/:id/preview` | 全画面プレビュー（**PC `1280px` / Tablet `768px` / SP `375px`** の3段階切替、複数ページ間疑似遷移、GA4/Clarity非実行の明示バッジ表示） |
| **SCR-06** | `#/projects/:id/export` | 出力前プリフライトチェック（リンク切れ・欠損Blob・未解決プレースホルダー・カスタムHTML内ルート相対パス・OGPベースURL未設定）＋ 公開用 `_dist.zip` ダウンロード |

### 3.2 状態管理・未保存保護・エクスポート整合ルール
- **常設の保存導線:** プロジェクト配下画面（SCR-03〜SCR-06）の共通ヘッダーに「保存」ボタン・未保存インジケータ（`isDirty`）・再編集用 `.siteproj.zip` バックアップボタンを常設する。`isDirty === true` でのタブ閉鎖・画面遷移は `beforeunload` および確認ダイアログで警告する。
- **未保存画像のメモリ保持:** 画像アップロードおよびブラウザ軽量化完了時は IndexedDB へ即時書き込みせず、Zustand ストアの `pendingAssetBlobs: Record<string, Blob>` へ保持する。容量チェック（単体 5MB・プロジェクト合計 50MB）は既存保存済みアセットと合算して即時検証し、画面表示・プレビュー時は `pendingAssetBlobs` を優先参照する。プロジェクト切替・破棄・保存完了時には不要な Blob および Object URL を即時解放する。
- **未保存時のZIP出力ガード:** `isDirty === true` の状態で公開用 `_dist.zip` 出力（SCR-06）または再編集用 `.siteproj.zip` 出力（`exportProjectBundle`）を実行しようとした場合、古い保存済みデータが出力される事故を防ぐため、**「未保存の変更・追加画像があります。保存してから出力しますか？」の確認ダイアログ（ワンクリックで保存→出力を実行）** を必ず挟む。
- **読込時欠損ガード:** プロジェクト読込時に実Blobが欠損しているアセットを検知した場合、編集画面上部へ欠損ファイル名一覧の警告バナーを表示し、再アップロードまたは参照削除を促す（画面をクラッシュさせない）。

---

## 4. データモデル・スキーマ契約・9ブロック型定義

### 4.1 サイト・ページ・テンプレート・アセット型定義（`src/domain/schema/`）

```ts
export const SUPPORTED_SCHEMA_VERSION = "1.0" as const;

export interface LinkAction {
  type: "page" | "external";
  targetPageId?: string;              // type === "page" 時に必須（不変UUID）
  url?: string;                       // type === "external" 時に必須（https:/http:/mailto:/tel: のみ許可）
  anchor?: string;                    // 任意：ページ内アンカー（/^[a-z][a-z0-9-]{0,39}$/、#なし保持）
}

export interface NavItem {
  itemId: string;                     // UUID v4
  label: string;                      // 1〜40文字
  link: LinkAction;
  openInNewTab: boolean;              // true時は target="_blank" rel="noopener noreferrer"
}

export interface CtaButtonSpec {
  label: string;                      // 1〜40文字
  link: LinkAction;
  style: "primary" | "secondary" | "outline";
  openInNewTab: boolean;
}

export interface SiteProject {
  schemaVersion: typeof SUPPORTED_SCHEMA_VERSION;
  projectId: string;                  // UUID v4
  name: string;                       // 社内管理用プロジェクト名（1〜100文字）
  revision: number;                   // 楽観的ロック用単調増加整数（初期値1、保存ごとに+1）
  updatedAt: string;                  // ISO 8601
  status: "active" | "archived";

  siteSettings: {
    siteTitle: string;                // 1〜120文字
    publicBaseUrl?: string;           // 任意：OGP/canonical用（https://... のみ許可）
    faviconAssetId?: string;
    exportOptions: {
      appendIndexHtml: boolean;       // 既定 true（./about/index.html 出力）、false時は ./about/
    };
    theme: {
      primaryColor: string;           // /^#[0-9a-fA-F]{6}$/（既定 "#1d4ed8"）
      primaryTextColor: "#ffffff" | "#111827"; // 既定 "#ffffff"
      fontFamily: "gothic" | "mincho"; // 既定 "gothic"
    };
    customCss: string;                // サイト共通カスタムCSS
    analytics: {
      ga4MeasurementId?: string;      // /^G-[A-Z0-9]{6,15}$/
      clarityProjectId?: string;      // /^[a-zA-Z0-9]{6,20}$/
    };
    header: {
      logoAssetId?: string;
      logoAlt: string;                // 0〜200文字
      navItems: NavItem[];
    };
    footer: {
      copyright: string;              // 0〜200文字
      links: NavItem[];
    };
  };

  pages: PageNode[];                  // 1〜20ページ
  assets: AssetMeta[];                // プロジェクト内アセット一覧（合計50MB上限）
}

export interface TopTemplateProps {
  layout: "split" | "centered";       // 既定 "split"
  badgeText?: string;                 // 0〜40文字
  mainTitle: string;                  // 1〜80文字（ページの唯一の <h1>）
  leadText: string;                   // 0〜300文字
  heroImageAssetId?: string;
  heroImageAlt: string;               // 0〜200文字（heroImageAssetId指定時は1文字以上必須）
  primaryCta?: CtaButtonSpec;
  secondaryCta?: CtaButtonSpec;
}

export interface SubpageTemplateProps {
  showBreadcrumb: boolean;            // 既定 true
  eyebrowText?: string;               // 0〜40文字
  pageTitle: string;                  // 1〜100文字（ページの唯一の <h1>）
  summaryText?: string;               // 0〜300文字
}

export type PageTemplateConfig =
  | { templateId: "top"; templateProps: TopTemplateProps }
  | { templateId: "subpage"; templateProps: SubpageTemplateProps };

export interface PageNodeBase {
  pageId: string;                     // 内部参照用不変ID（UUID v4：スラッグ変更時もリンク維持）
  parentPageId: string | null;        // null=ルート直下
  isHome: boolean;                    // TOPページフラグ（出力先: index.html）
  slug: string;                       // isHome時は""。下層は /^[a-z0-9][a-z0-9_-]{0,62}$/
  order: number;
  meta: {
    title: string;                    // 1〜120文字
    description: string;              // 0〜300文字
    ogImageAssetId?: string;
    noindex: boolean;
  };
  customCss: string;                  // ページ単位カスタムCSS
  blocks: ContentBlock[];
}

export type PageNode = PageNodeBase & PageTemplateConfig;

export interface AssetMeta {
  assetId: string;                    // UUID v4
  fileName: string;                   // /^[a-z0-9_-]+\.(png|jpg|jpeg|webp|gif)$/（プロジェクト内一意）
  mimeType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
  sizeBytes: number;                  // 単体上限 5MB (5 * 1024 * 1024)
  width: number;
  height: number;
  optimized: boolean;                 // ブラウザ軽量化適用済みフラグ
}
```

### 4.2 9種類のコンテンツブロック詳細型定義

```ts
export interface BlockBase {
  blockId: string;                    // UUID v4
  anchorId?: string;                  // 任意：ページ内リンク用ID（/^[a-z][a-z0-9-]{0,39}$/、ページ内一意）
}

// 1. 見出しブロック（ページの <h1> はテンプレートヘッダー専有のため h2/h3 に限定）
export interface HeadingBlock extends BlockBase {
  type: "heading";
  level: "h2" | "h3";                 // 既定 "h2"
  text: string;                       // 1〜120文字
  subText?: string;                   // 0〜120文字
  align: "left" | "center";           // 既定 "left"
  decoration: "underline" | "leftBar" | "plain"; // 既定 "underline"
}

// 2. 本文ブロック（純粋テキストをエスケープ後、空行 \n\n で <p> 分割、単一 \n で <br> 変換）
export interface TextBlock extends BlockBase {
  type: "text";
  body: string;                       // 1〜5000文字
  align: "left" | "center";           // 既定 "left"
  variant: "normal" | "lead" | "callout"; // 既定 "normal"
}

// 3. 単体画像ブロック
export interface ImageBlock extends BlockBase {
  type: "image";
  assetId: string;                    // 必須（AssetMeta参照）
  alt: string;                        // 0〜200文字
  caption?: string;                   // 0〜200文字（<figcaption>出力）
  widthSize: "full" | "large" | "medium"; // 既定 "large"（full: 100%, large: 960px, medium: 640px）
  align: "left" | "center";           // 既定 "center"
  link?: LinkAction;
}

// 4. 画像＋テキスト横並びブロック（1024px以上で2カラム、1023px以下で画像上・テキスト下）
export interface MediaTextBlock extends BlockBase {
  type: "mediaText";
  mediaPosition: "left" | "right";    // 既定 "left"
  assetId: string;                    // 必須
  alt: string;                        // 0〜200文字
  heading?: string;                   // 0〜100文字（設定時は <h3> で出力）
  body: string;                       // 1〜3000文字
  ctaButton?: CtaButtonSpec;
}

// 5. ボタン／CTAリンクブロック
export interface ButtonBlock extends BlockBase {
  type: "button";
  items: Array<{
    itemId: string;                   // UUID v4
    label: string;                    // 1〜40文字
    link: LinkAction;
    style: "primary" | "secondary" | "outline"; // 既定 "primary"
    openInNewTab: boolean;            // 既定 false
  }>;                                 // 1〜3件
  align: "left" | "center";           // 既定 "center"
  size: "medium" | "large";           // 既定 "medium"
}

// 6. リストブロック
export interface ListBlock extends BlockBase {
  type: "list";
  listType: "unordered" | "ordered";  // unordered -> <ul>, ordered -> <ol>
  style: "default" | "check" | "cardSteps"; // 既定 "default"
  items: Array<{
    itemId: string;                   // UUID v4
    title?: string;                   // 0〜80文字
    text: string;                     // 1〜500文字
  }>;                                 // 1〜30件
}

// 7. テーブルブロック（横スクロール防止ラッパー .table-scroll 必須）
export interface TableBlock extends BlockBase {
  type: "table";
  caption?: string;                   // 0〜120文字
  hasHeaderRow: boolean;              // 既定 true（<thead><th scope="col">）
  hasHeaderCol: boolean;              // 既定 false（1列目を <th scope="row">）
  headers: string[];                  // 1〜8列（各セル 0〜100文字）
  rows: string[][];                   // 1〜50行（全行の列数 === headers.length をZod検証）
}

// 8. FAQブロック（HTML標準 <details>/<summary> でJS非依存動作）
export interface FaqBlock extends BlockBase {
  type: "faq";
  defaultOpenFirst: boolean;          // 既定 true（1件目のみ open 属性）
  items: Array<{
    itemId: string;                   // UUID v4
    question: string;                 // 1〜200文字
    answer: string;                   // 1〜3000文字
  }>;                                 // 1〜30件
}

// 9. カスタムHTMLブロック（{{asset:file_name.ext}} / {{page:page_id}} 記法対応）
export interface CustomHtmlBlock extends BlockBase {
  type: "customHtml";
  label: string;                      // 1〜60文字（エディタ上の識別ラベル、出力HTML非出力）
  html: string;                       // 0〜20000文字
}

export type ContentBlock =
  | HeadingBlock
  | TextBlock
  | ImageBlock
  | MediaTextBlock
  | ButtonBlock
  | ListBlock
  | TableBlock
  | FaqBlock
  | CustomHtmlBlock;
```

### 4.3 Zod `.superRefine()` による不変条件（全境界で強制）
保存前・インポート時・コンパイル前の全タイミングで以下を強制検証する。
1. **TOPページ厳密1件:** `isHome === true` は配列内に厳密1件のみ存在し、`parentPageId === null` かつ `slug === ""` であること。UI上もTOPの削除・親変更・スラッグ変更は不可。
2. **最大階層深度3:** TOPの深度を `0`、ルート直下の下層ページ（`about/index.html`）を `1` とし、最大深度を `3`（例: `a/b/c/index.html`）までに制限する。
3. **循環参照・孤立ノード禁止:** すべての `parentPageId !== null` は存在する他ページの `pageId` を指し、祖先を辿って自身へ戻る循環が存在しないこと。また `isHome === true` のページを親に設定してはならない。
4. **同一親配下の `slug` 一意制約:** 同一 `parentPageId` 配下の兄弟間で `slug` 重複を禁止。予約語 `assets` はルート直下（`parentPageId === null`）の `slug` として禁止する。
5. **アセットファイル名一意制約:** `assets` 配列内の `fileName` はプロジェクト内で厳密一意（アップロード時に自動小文字化・正規化し、衝突時は `_2` 等の連番を付与）。合計サイズ 50MB 上限。
6. **ブロック・テンプレート整合性:**
   - `TableBlock`: 全 `row.length === headers.length` であること。
   - `LinkAction`: `type === "external"` の URL は `https://`、`http://`、`mailto:`、`tel:` 以外（`javascript:` / `data:` 等）を拒否。
   - `BlockBase.anchorId`: 同一ページ内で重複しないこと。
   - `TopTemplateProps`: `heroImageAssetId` が指定されている場合は `heroImageAlt.trim().length >= 1` を必須とする。

### 4.4 新規作成時の初期スタータープリセット（`src/domain/templates/`）
- **新規プロジェクト作成時（TOPページ1件）:** `templateId: "top"`（`layout: "split"`、ダミータイトル・リード文・CTA設定済み）＋ 初期ブロック3件（`heading` h2「主な特徴・ご案内」 → `text` リード説明 → `button` 詳細・問い合わせ誘導サンプル）。
- **下層ページ追加時:** `templateId: "subpage"`（`showBreadcrumb: true`、`pageTitle`＝入力ページ名）＋ 初期ブロック2件（`heading` h2「概要」 → `text` 本文サンプル）。

---

## 5. 出力デザインシステム・テンプレート・ブロックHTML仕様（v1.6.2確定）

### 5.1 レイアウト・ブレイクポイント・タイポグラフィ・8pxスペーシング基準

| 項目 | PC幅（`1024px` 以上） | タブレット幅以下（`1023px` 以下） | 備考 |
| :--- | :--- | :--- | :--- |
| **コンテナ最大幅 / 左右余白** | 最大幅 `1280px` / 左右 `16px` | 同左（`box-sizing: border-box`） | コンテンツ実効最大幅 `1248px` |
| **レスポンシブ担保範囲** | `1024px` 以上をPC基準 | **`375px` 以上をデザイン完全担保** | `375px未満` は大幅崩れ・操作不能なしを許容 |
| **ベース／見出しフォント** | `h1: 34px` / `h2: 26px` / `h3: 20px`<br>`lead: 18px` / `base: 16px` / `sm: 14px` | `h1: 24px` / `h2: 20px` / `h3: 18px`<br>`lead: 16px` / `base: 14px` / `sm: 12px` | 行間：本文 `1.75` ／ 見出し `1.35` |
| **TOPヒーロー上下余白** | `80px`（`--space-10`） | `56px`（`--space-7`） | `.top-hero` の上下パディング |
| **下層ヘッダー上下余白** | `48px`（`--space-6`） | `32px`（`--space-4`） | TOPヒーローより控えめに設定 |
| **セクション間余白** | `56px`（`--space-7`） | `40px`（`--space-5`） | `.page-body` 上下および `h2` ブロック前 |
| **小見出し（`h3`）前余白** | `32px`（`--space-4`） | `24px`（`--space-3`） | 先行ブロックがある場合の `h3` 前 |
| **通常ブロック間余白** | `24px`（`--space-3`） | `16px`（`--space-2`） | 段落・画像・表・ボタン等の要素間 |
| **見出し直後の接続余白** | `h2`直後 `24px` ／ `h3`直後 `16px` | `h2`直後 `16px` ／ `h3`直後 `16px` | 見出しと直後要素を密接にグルーピング |
| **2カラム切替（split / mediaText）** | 2カラム横並び（gap `40px`） | 1カラム縦積み（画像上、gap `24px`） | ブレイクポイント `1024px` で切替 |
| **共通ヘッダーナビ** | 横並び常時表示 | ハンバーガーボタン＋開閉メニュー | `common.js` でARIA・Escape制御 |
| **ImageBlock `widthSize`** | `full: 100%` / `large: 960px` / `medium: 640px` | 親幅100%に追従 | 8px基準に整合 |

- **コントラスト・フォント方針:** 本文背景 `#ffffff`、淡色セクション背景 `#f8fafc`、本文文字色 `#1f2937` に固定。外部WebフォントCDNは禁止し、OS標準フォントスタックを使用する。
  - `"gothic"`: `system-ui, -apple-system, "Hiragino Kaku Gothic ProN", "Hiragino Sans", Meiryo, sans-serif`
  - `"mincho"`: `"Hiragino Mincho ProN", "Yu Mincho", YuMincho, serif`

### 5.2 `assets/css/common.css` トークン＆自動リズム制御契約
スペーシングはルート文字サイズ（14px/16px）の変動で端数が出ないよう **`px` 固定トークン** で定義し、常に8の倍数を維持する。

```css
:root {
  /* コンテナ基準 */
  --container-max-width: 1280px;
  --container-padding-x: 16px;

  /* 8px基準プリミティブトークン（px固定） */
  --space-1: 8px;
  --space-2: 16px;
  --space-3: 24px;
  --space-4: 32px;
  --space-5: 40px;
  --space-6: 48px;
  --space-7: 56px;
  --space-8: 64px;
  --space-10: 80px;

  /* セマンティック余白：タブレット幅以下（1023px以下）既定 */
  --space-top-hero-y: var(--space-7);        /* 56px */
  --space-subpage-header-y: var(--space-4);  /* 32px */
  --space-section-gap: var(--space-5);       /* 40px */
  --space-sub-heading-top: var(--space-3);   /* 24px */
  --space-block-gap: var(--space-2);         /* 16px */
  --space-after-h2: var(--space-2);          /* 16px */
  --space-after-h3: var(--space-2);          /* 16px */

  /* タイポグラフィ：タブレット幅以下（1023px以下）既定 */
  --font-size-base: 14px;
  --font-size-sm: 12px;
  --font-size-lead: 16px;
  --font-size-h3: 18px;
  --font-size-h2: 20px;
  --font-size-h1: 24px;
  --line-height-base: 1.75;
  --line-height-heading: 1.35;

  /* テーマカラー（siteSettings.theme から上書き注入） */
  --color-primary: #1d4ed8;
  --color-primary-text: #ffffff;
  --color-bg: #ffffff;
  --color-bg-muted: #f8fafc;
  --color-text: #1f2937;
  --color-border: #e5e7eb;
}

@media (min-width: 1024px) {
  :root {
    --space-top-hero-y: var(--space-10);       /* 80px */
    --space-subpage-header-y: var(--space-6);  /* 48px */
    --space-section-gap: var(--space-7);       /* 56px */
    --space-sub-heading-top: var(--space-4);   /* 32px */
    --space-block-gap: var(--space-3);         /* 24px */
    --space-after-h2: var(--space-3);          /* 24px */
    --space-after-h3: var(--space-2);          /* 16px */

    --font-size-base: 16px;
    --font-size-sm: 14px;
    --font-size-lead: 18px;
    --font-size-h3: 20px;
    --font-size-h2: 26px;
    --font-size-h1: 34px;
  }
}

*, *::before, *::after {
  box-sizing: border-box;
}

body {
  margin: 0;
  background-color: var(--color-bg);
  color: var(--color-text);
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
  overflow-wrap: anywhere; /* 375px未満でも長文・URLによる横はみ出しを防止 */
}

img {
  max-width: 100%;
  height: auto;
  display: block;
}

.container {
  width: 100%;
  max-width: var(--container-max-width);
  margin-inline: auto;
  padding-inline: var(--container-padding-x);
}

.top-hero { padding-block: var(--space-top-hero-y); }
.subpage-header { padding-block: var(--space-subpage-header-y); }
.page-body { padding-block: var(--space-section-gap); }

/* ブロック間の自動リズム制御 */
.content-block + .content-block {
  margin-top: var(--space-block-gap);
}
.content-block + .block--heading-h2 {
  margin-top: var(--space-section-gap);
}
.content-block + .block--heading-h3 {
  margin-top: var(--space-sub-heading-top);
}
.block--heading-h2 + .content-block:not(.block--heading-h2) {
  margin-top: var(--space-after-h2);
}
.block--heading-h3 + .content-block:not(.block--heading-h2):not(.block--heading-h3) {
  margin-top: var(--space-after-h3);
}
.block-media-text__title {
  margin: 0 0 var(--space-2);
}
```

### 5.3 共通HTML骨格・テンプレート・9ブロック出力構造
- **共通HTML骨格:** `<a class="skip-link" href="#main-content">本文へ移動</a>` -> `<header class="site-header">`（ロゴ＋`.nav-toggle`ボタン＋`#global-nav`、自ページに `aria-current="page"`）-> `<main id="main-content">`（テンプレートヘッダー＋`<div class="page-body"><div class="container">...blocks...</div></div>`）-> `<footer class="site-footer">` -> `<script src="{prefix}assets/js/common.js" defer></script>`。
- **テンプレートA（`top`）:** `<section class="top-hero top-hero--{layout}">` 内に `badgeText`・唯一の `<h1>`（`mainTitle`）・`leadText`・`primaryCta`/`secondaryCta`・`heroImageAssetId` を出力。
- **テンプレートB（`subpage`）:** `<header class="subpage-header">` 内に、`parentPageId` チェーンから相対パスで自動生成した `<nav class="breadcrumb" aria-label="パンくずリスト">`（`showBreadcrumb === true` 時）・`eyebrowText`・唯一の `<h1>`（`pageTitle`）・`summaryText` を出力。
- **9ブロックのラッパー規約:**
  - 各ブロックは `<div class="content-block block--{type}"{anchorId ? ' id="' + anchorId + '"' : ''}>` でラップする。
  - `heading` ブロックのみ自動リズム制御のため `block--heading block--heading-{level}`（`h2` または `h3`）クラスを必ず付与する。
  - `table` ブロックは `.table-scroll`（`overflow-x: auto`）でラップし、375px幅でのページ全体横スクロールを防ぐ。
  - `faq` ブロックは `<details class="faq-item">`＋`<summary class="faq-question">` で出力し、JS非依存開閉とする。
  - `common.js` の責務は、1023px以下のヘッダーメニュー開閉（`aria-expanded` / `aria-controls` / `Escape` キー閉鎖）のみに限定する。

---

## 6. コンパイラ・相対パス解決・画像軽量化・永続化仕様

### 6.1 静的サイト生成エンジン（`src/domain/compiler/`）

```ts
export interface CompileOptions {
  mode: "preview" | "export";
  assetDataUrls?: Record<string, string>; // previewモード専用: assetId -> Data URL
}
```

- **出力ZIPディレクトリ構造（UTF-8 BOMなし・ディレクトリ型URL統一）:**
  - TOPページ: `index.html`
  - 下層ページ: `{slug}/index.html`（多階層時 `{parent}/{slug}/index.html`）
  - 共通アセット: `assets/css/common.css`、`assets/css/custom.css`（サイト共通 `customCss` あり時）、`assets/js/common.js`、`assets/img/{fileName}`
  - サブディレクトリ配置でページ内アンカーが破損する **`<base>` タグは出力禁止**。
- **純粋相対パス計算規則（`pathResolver.ts`）:**
  - ページの階層深度 `d`（TOPは `0`、`about/index.html` は `1`、`a/b/index.html` は `2`）に対し、ルートプレフィックスは `d === 0 ? "./" : "../".repeat(d)`。
  - アセット参照: `{prefix}assets/img/{fileName}`
  - ページ間リンク:
    - `exportOptions.appendIndexHtml === true`（既定）: TOPへは `{prefix}index.html`、下層へは `{prefix}{path}/index.html`（`anchor` あり時は末尾に `#{anchor}`）。
    - `exportOptions.appendIndexHtml === false`: TOPへは `{prefix}`、下層へは `{prefix}{path}/`。
- **`mode` 別出力制御:**
  - `mode === "preview"`: 1.2節の厳格メタCSPを `<head>` 最上部へ挿入、GA4/Clarityタグは出力禁止、画像は `assetDataUrls` へ置換、内部ページリンクは `data-preview-page-id` クリック時に `window.parent.postMessage({ type: "PREVIEW_NAVIGATE", targetPageId }, "*")` を発火。
  - `mode === "export"`: ホワイトリスト正規表現を通過した GA4/Clarity ID のみ検証済み公式スニペットを `<head>` へ出力。全テキストファイルを UTF-8（BOMなし）で生成。
- **`customCss` の `<style>` 脱出防止:**
  - `export` モードのサイト共通 `customCss` は外部ファイル `assets/css/custom.css` へ分離出力する。
  - インライン `<style>` へ埋め込む全経路（`preview` モードの共通・ページCSS、および `export` モードのページ単位 `customCss`）では、大文字小文字を区別せず `</style` を `<\/style` へサニタイズする（`css.replace(/<\/style/gi, "<\\/style")`）。
- **カスタムHTML安全参照記法とプリフライトチェック（`linkChecker.ts`）:**
  - エディタに「画像パス挿入」「ページリンク挿入」ボタンを設け、`{{asset:file_name.ext}}` と `{{page:page_id}}` をサポートする。コンパイラが各ページの階層深度に応じた純粋相対パス（`preview` 時は Data URL / 疑似遷移属性）へ自動置換する。
  - 出力前プリフライトで以下を検証する:
    - **エラー（出力ブロック）:** 欠損アセットBlob、存在しない `targetPageId` を指すリンク、スキーマ・ツリー不変条件違反。
    - **警告（確認表示）:** 未解決の `{{asset:...}}` / `{{page:...}}` プレースホルダー、カスタムHTML内のルート相対パス記述（`src="/..."` / `href="/..."`、ただしプロトコル相対 `//` は除外）、`ogImageAssetId` 設定済みかつ `publicBaseUrl` 未入力、GA4/Clarity設定時のプライバシーポリシー明記リマインダー。

### 6.2 ブラウザ画像軽量化ルール（`src/domain/image/`）
- **`image/gif`:** デフォルトで変換スキップ（元ファイル維持）。利用者が明示的にリサイズを強制した場合は「アニメーションが失われ静止画になります」の警告確認を必須とする。
- **`image/png`:** アルファチャンネル維持のため、出力形式は透過対応 WebP または PNG のみ許可し、JPEG への自動変換は禁止する。
- **`image/jpeg` / `image/webp`:** 指定最大幅（既定 `1600px`、縦横比維持、元画像が最大幅以下なら拡大しない）および品質（既定 `0.82`）で再エンコードする。
- **容量逆転ガード:** 変換後のファイルサイズが元ファイルサイズ以上になった場合、自動で元ファイルを採用しUIへ通知する。
- **ファイル名正規化:** アップロード時に小文字化・許可外文字の置換・一意連番付与（`hero.png` -> `hero_2.png`）を確定させ、`/^[a-z0-9_-]+\.(png|jpg|jpeg|webp|gif)$/` に適合させる。

### 6.3 IndexedDB ストア構成と `StorageAdapter` 契約
IndexedDB（DB名: `static_site_builder_v1`）に以下2ストアを定義する。
1. `projects`: キーパス `projectId`、値 `{ project: SiteProject }`
2. `asset_blobs`: キーパス `compoundKey`（`${projectId}:${assetId}`）、インデックス `by_projectId`（`projectId`）、値 `{ compoundKey, projectId, assetId, blob: Blob, updatedAt: string }`

```ts
export interface StorageAdapter {
  readonly mode: "local_indexeddb" | "google_drive";
  listProjects(options?: { includeArchived?: boolean }): Promise<ProjectSummary[]>;
  loadProject(projectId: string): Promise<{
    project: SiteProject;
    canEdit: boolean;
    missingAssetIds: string[];
  }>;
  saveProject(
    project: SiteProject,
    expectedRevision: number,
    pendingBlobs?: Record<string, Blob>
  ): Promise<{ savedRevision: number; prunedBlobCount: number }>;
  fetchAssetBlob(projectId: string, asset: AssetMeta): Promise<Blob>;
  duplicateProject(sourceProjectId: string, newName: string): Promise<ProjectSummary>;
  archiveProject(projectId: string): Promise<void>;
  exportProjectBundle(projectId: string): Promise<Blob>;
  importProjectBundle(
    zipFile: File,
    conflictStrategy?: "create_copy" | "overwrite"
  ): Promise<ProjectSummary>;
  clearAllLocalData(): Promise<void>;
}
```

#### 原子的 `saveProject`（単一トランザクション制御）
`saveProject(project, expectedRevision, pendingBlobs)` は `["projects", "asset_blobs"]` を対象とした **単一の `readwrite` トランザクション** 内で以下を原子的に実行する（TOCTOU競合と別タブ保存時の画像巻き込み削除を構造的に防止）。
1. `projects.get(project.projectId)` で現在リビジョンを照合。不一致時は即座に中断し `CONFLICT_DETECTED` を送出（`pendingBlobs` も一切書き込まない）。
2. 一致した場合、`revision: expectedRevision + 1`・`updatedAt` を更新して `projects.put(...)` を実行。
3. `pendingBlobs` のうち更新後 `project.assets` に含まれる全エントリを `asset_blobs.put(...)` で一括保存。
4. `asset_blobs` の `by_projectId` インデックスを走査し、更新後 `project.assets` に含まれない削除済みBlobを一括削除。
5. コミット成功後、ストアの `pendingAssetBlobs` と `isDirty` をクリアする。

---

## 7. セキュリティ・5層サプライチェーン防御・例外設計

### 7.1 5層サプライチェーン防御ポリシー（必須要件）
1. **第1層（解決時ブロック）:** `pnpm-workspace.yaml` の `minimumReleaseAge: 10080`・`minimumReleaseAgeStrict: true`・`blockExoticSubdeps: true`・`trustPolicy: no-downgrade`・`savePrefix: ""`・`pmOnFail: error`・`engineStrict: true` により、公開直後の悪意ある更新・非標準推移的依存・発行元信頼低下・環境ズレを解決段階で遮断する。
2. **第2層（ライフサイクルスクリプト制御）:** `strictDepBuilds: true` により未承認の `preinstall`/`postinstall` をエラー停止とし、真に必要なパッケージのみ `allowBuilds` で最小許可する（`dangerouslyAllowAllBuilds` 禁止）。
3. **第3層（依存最小化・ゼロ外部CDN）:** ツール本体および生成サイトの標準テンプレートで外部CDNを完全禁止する。ブラウザ標準APIで足りる処理に外部ライブラリを追加しない。
4. **第4層（ロックファイル固定・時限例外管理）:** `pnpm-lock.yaml` をGit管理し、導入・ビルド時は常に `pnpm install --frozen-lockfile` を使用する。やむを得ず7日未満の緊急パッチや既知の信頼ポリシー例外が必要な場合のみ、全体設定を緩めず `minimumReleaseAgeExclude` / `trustPolicyExclude` へ `パッケージ名@バージョン` をピンポイント登録し、解消後に削除する。
5. **第5層（定期監査・将来CI規約）:** ビルド・配布前に `pnpm audit --audit-level=high` 通過を必須ゲートとする。将来CI導入時は GitHub Actions を40桁コミットSHAピン留め・最小権限とし、自動更新ツールのクールダウンも7日間へ統一する。

### 7.2 `.siteproj.zip` インポート防御
- 展開前に全エントリパスの `..`・先頭 `/`・`\`・許可外ディレクトリを拒否する（ZIPスリップ対策）。
- 展開後合計サイズ上限 `100MB`・単体画像上限 `5MB`・エントリ数上限 `200件` を超過した場合は展開途中で中断し `INVALID_BUNDLE_ARCHIVE` とする（ZIPボム対策）。
- `site.json` の `schemaVersion` が `SUPPORTED_SCHEMA_VERSION`（`"1.0"`）と一致しない場合は `UNSUPPORTED_SCHEMA_VERSION` で拒否する。
- インポート時に同一 `projectId` が既存の場合は「新規複製として取り込む」または「既存を上書きする（更新日時比較表示）」を選択させる。

### 7.3 統一エラーコード体系（`src/shared/`）

```ts
export type AppErrorCode =
  | "VALIDATION_ERROR"           // スキーマ・ツリー不変条件・スラッグ・計測ID不備
  | "CONFLICT_DETECTED"          // 別タブ等による同時編集競合（再読込 or 別名保存提示）
  | "ASSET_LIMIT_EXCEEDED"       // 単体5MB / 合計50MB超過・非対応MIME
  | "ASSET_BLOB_MISSING"         // メタデータに対応する実Blob欠損
  | "IMAGE_OPTIMIZE_FAILED"      // ブラウザリサイズ失敗（元ファイル維持オプション提示）
  | "STORAGE_QUOTA_EXCEEDED"     // IndexedDB容量上限（不要案件削除 or .siteproj.zip退避案内）
  | "UNSUPPORTED_SCHEMA_VERSION" // .siteproj.zip のスキーマバージョン非対応
  | "INVALID_BUNDLE_ARCHIVE"     // 破損ZIP・ZIPスリップ・ZIPボム検知
  | "EXPORT_PREFLIGHT_FAILED";   // リンク切れ・欠損Blob等による出力ブロック
```

---

## 8. 環境分離・配布制限・検証＆テストゲート

### 8.1 環境構成と配布制限
- **ローカル（開発・個人試用）:** `http://localhost:5173`（`pnpm dev`）
- **チーム試用（プロトタイプ共有）:** `https://prototype-hiroba-manual.dw-startup-sandbox.dev.nicovideo.jp/`（社内ネットワーク限定／認証プロキシ等で社外アクセスが遮断されていることを公開前に確認すること。**一般公開領域への配置禁止**）。ビルド成果物には `noindex, nofollow`・`robots.txt`・本番厳格CSPの自動注入を必須とする。初回デプロイ時は認証プロキシ等によるCSP干渉がないかブラウザConsoleで確認する。
- **オリジン分離運用:** IndexedDB はオリジン単位で隔離されるため、ローカルと公開URL間、または将来のURL変更時のデータ移行は `.siteproj.zip` で行う。
- **月額ランニングコスト:** 0円。

### 8.2 必須検証ゲート（実装完了の定義）

#### 1. サプライチェーン検証ゲート
- `pnpm install --frozen-lockfile` がエラー 0 で完了すること。
- `pnpm audit --audit-level=high` が終了コード `0` で通過すること。

#### 2. 単体テスト（Vitest: `pnpm test`）
- `PageNode` ツリー不変条件（循環参照・深度4拒否・同一親slug重複・ルート `assets` 予約語・`isHome` 厳密1件・`TableBlock` 列数不一致・`javascript:` URL拒否）。
- 階層深度 0〜3 の純粋相対パス計算（`appendIndexHtml: true / false` 両パターン）。
- カスタムHTML内 `{{asset:...}}` / `{{page:...}}` 解決およびルート相対パス検知（プロトコル相対 `//` 誤検知なし）。
- `mode: "preview"` で GA4/Clarity が絶対に出力されないこと・厳格メタCSP（`form-action 'none'; base-uri 'none'` 含む）が含まれること。
- `mode: "export"` で UTF-8（BOMなし）出力・`<base>` タグ非出力・検証済み GA4/Clarity 出力。
- `customCss` へ `</style><script>alert(1)</script>` を入力しても `<style>` タグが脱出しないこと。
- `domain/image` の GIFスキップ・PNG透過維持（JPEG変換拒否）・容量逆転ガード・小文字ファイル名正規化と重複連番付与。
- `.siteproj.zip` の ZIPスリップ・サイズ超過・`schemaVersion` 不一致拒否。
- IndexedDB 単一トランザクションでの `CONFLICT_DETECTED`・`pendingBlobs` 一括保存・孤立Blob回収。

#### 3. 結合・E2Eテスト（Playwright: `pnpm test:e2e`）
- **`pnpm build` 後の成果物を `pnpm preview` で配信した環境** に対して以下を検証する:
  - 配信 `index.html` に本番厳格メタCSP（`object-src 'none'` 含む）および `noindex, nofollow` が含まれること。
  - `/robots.txt` が HTTP 200 で配信され、`Disallow: /` が含まれていること。
  - 下層画面（`#/projects/:id/edit` 等）でページリロードを実行しても 404 にならず画面が正常復帰すること。
  - プロジェクト作成・編集・画像アップロード・プレビュー遷移・ZIP出力の全操作中、自己オリジン以外の外部HTTP/WebSocketリクエストが **0件** であること。
  - 未保存状態（`isDirty === true`）での `_dist.zip` / `.siteproj.zip` 出力時に保存確認ダイアログが表示され、保存後の最新データが出力されること。
- 出力した `_dist.zip` を実際に解凍し、ローカルHTTPサーバーの **サブディレクトリ配下（例: `http://localhost:8080/sub/dir/test/`）** へ配置して以下を自動アサートする:
  - 全ページ（TOP＋多階層下層ページ）の遷移・画像/CSS/JS 全件 HTTP 200・コンソールエラー 0件。
  - **3幅レスポンシブ検証:**
    - `1280×800`（PC）: `body` フォントサイズ `16px`、横並びグローバルナビ表示。
    - `768×1024`（Tablet）: `body` フォントサイズ `14px`、ハンバーガーメニュー開閉（`aria-expanded`・`Escape` 閉鎖）。
    - `375×812`（最小担保幅）: ページ全体の横スクロール発生 0（`document.documentElement.scrollWidth <= 375`）。