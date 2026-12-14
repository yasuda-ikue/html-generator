import { useLocation } from "react-router-dom";

/** ステップ1: 起動確認用の最小コンポーネント（HashRouter 配下で現在ルートを表示）。 */
export function App() {
  const { pathname } = useLocation();
  return (
    <main className="p-4">
      <h1 className="text-2xl font-bold">静的HTMLサイト生成ツール</h1>
      <p>
        現在のルート: <code data-testid="route">{pathname}</code>
      </p>
    </main>
  );
}
