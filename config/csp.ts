import type { Plugin } from "vite";

/** 本番ビルド用の厳格メタCSP（docs/design-spec.md 2.2節。緩和禁止）。 */
export const PRODUCTION_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'none'; frame-src 'self'; object-src 'none'; form-action 'none'; base-uri 'self';";

/** `command === "build"` の場合のみ <head> 最上部へ厳格メタCSPを注入する。 */
export function injectProductionCsp(): Plugin {
  let isBuild = false;
  return {
    name: "inject-production-csp",
    configResolved(config) {
      isBuild = config.command === "build";
    },
    transformIndexHtml(html) {
      if (!isBuild) return html;
      // タグ配列だと属性値の ' が &#39; にエスケープされるため、生文字列で <head> 直後へ注入する
      if (!html.includes("<head>")) {
        throw new Error("index.html に <head> が見つかりません（CSP注入失敗）");
      }
      const meta = `<meta http-equiv="Content-Security-Policy" content="${PRODUCTION_CSP}">`;
      return html.replace("<head>", `<head>\n    ${meta}`);
    },
  };
}
