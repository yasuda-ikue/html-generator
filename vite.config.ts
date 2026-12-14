import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { injectProductionCsp } from "./config/csp.ts";

export default defineConfig({
  // サブディレクトリ配下へ配置できるよう相対ベースで出力する
  base: "./",
  plugins: [react(), tailwindcss(), injectProductionCsp()],
});
