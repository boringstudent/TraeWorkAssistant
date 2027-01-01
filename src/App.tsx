import { useEffect } from 'react';
import TitleBar from './components/TitleBar';
import Sidebar from './components/Sidebar';
import TopBar from './components/TopBar';
import Toaster from './components/Toaster';
import { useAppStore } from './store';
import { api } from './lib/tauri';
import { resolveTheme } from './lib/themes';
import ApifuliPage from './pages/apifuli/ApifuliPage';
import DoubaoOverview from './pages/doubao/DoubaoOverview';
import DoubaoAccounts from './pages/doubao/DoubaoAccounts';
import DoubaoCheckin from './pages/doubao/DoubaoCheckin';
import DoubaoQuotaDashboard from './pages/doubao/DoubaoQuotaDashboard';
import DoubaoSettings from './pages/doubao/DoubaoSettings';
// 积分看板：CodeArts 页通过 platform="codearts" 复用该组件
import CreditsDashboard from './pages/dashboard/Dashboard';
import CodeArtsOverview from './pages/codearts/CodeArtsOverview';
import CodeArtsAccounts from './pages/codearts/CodeArtsAccounts';
import CodeArtsCheckin from './pages/codearts/CodeArtsCheckin';
import CodeArtsApiService from './pages/codearts/CodeArtsApiService';
import CodeArtsSettings from './pages/codearts/CodeArtsSettings';
import BuddyAiOverview from './pages/buddyai/BuddyAiOverview';
import BuddyAiAccounts from './pages/buddyai/BuddyAiAccounts';
import BuddyAiCheckin from './pages/buddyai/BuddyAiCheckin';
import BuddyAiCredits from './pages/buddyai/BuddyAiCredits';
import BuddyAiApiService from './pages/buddyai/BuddyAiApiService';
import BuddyAiSettings from './pages/buddyai/BuddyAiSettings';
import ApiManagerModal from './components/api/ApiManagerModal';

function renderView(view: string) {
  switch (view) {
    case 'apifuli-home':
      return <ApifuliPage />;
    case 'doubao-overview':
      return <DoubaoOverview />;
    case 'doubao-accounts':
      return <DoubaoAccounts />;
    case 'doubao-checkin':
      return <DoubaoCheckin />;
    case 'doubao-quota':
      return <DoubaoQuotaDashboard />;
    case 'doubao-settings':
      return <DoubaoSettings />;
    case 'codearts-overview':
      return <CodeArtsOverview />;
    case 'codearts-credits':
      return <CreditsDashboard key="codearts" platform="codearts" />;
    case 'codearts-accounts':
      return <CodeArtsAccounts />;
    case 'codearts-checkin':
      return <CodeArtsCheckin />;
    case 'codearts-api-service':
      return <CodeArtsApiService key="codearts-api-service" />;
    case 'codearts-settings':
      return <CodeArtsSettings />;
    case 'buddyai-overview':
      return <BuddyAiOverview />;
    case 'buddyai-accounts':
      return <BuddyAiAccounts />;
    case 'buddyai-checkin':
      return <BuddyAiCheckin />;
    case 'buddyai-credits':
      return <BuddyAiCredits />;
    case 'buddyai-api-service':
      return <BuddyAiApiService />;
    case 'buddyai-settings':
      return <BuddyAiSettings />;
    default:
      return <ApifuliPage />;
  }
}

export default function App() {
  const view = useAppStore((s) => s.view);
  const setView = useAppStore((s) => s.setView);
  const init = useAppStore((s) => s.init);
  const ready = useAppStore((s) => s.ready);
  const settings = useAppStore((s) => s.settings);

  useEffect(() => {
    void init().catch((err) => {
      console.error('初始化失败:', err);
    });
  }, [init]);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const theme = useAppStore.getState().settings?.theme;
      const t = resolveTheme(theme, mq.matches);
      document.documentElement.classList.toggle('dark', t.dark);
      document.documentElement.dataset.theme = t.id;
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [settings?.theme]);

  // F-86（issue #175）：静默自动更新——开关开启时每 2 小时后台检查一轮，
  // 空闲（网关无在途请求）时自动下载安装并重启；关闭即停表。错误仅落 console
  //（编排命令网络失败归 error action，不抛 Promise rejection 打扰用户）。
  // D-16：开启后 30 秒即做首查（不必等满 2 小时）——与网关启动错峰，autoTick 对忙/未就绪自会跳过；
  // 首查定时器与 interval 在 cleanup 中成对清理（StrictMode 卸载重建亦安全）
  useEffect(() => {
    if (!settings?.auto_update_silent) return;
    const tick = () => {
      api.updater
        .autoTick()
        .then((r) => {
          if (r.action === 'error') console.warn('[auto-update]', r.detail);
        })
        .catch((e) => console.warn('[auto-update] tick 失败:', e));
    };
    const first = window.setTimeout(tick, 30_000);
    const id = window.setInterval(tick, 2 * 60 * 60 * 1000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(id);
    };
  }, [settings?.auto_update_silent]);

  if (!ready) {
    return (
      <div className="flex h-full items-center justify-center bg-slate-100 dark:bg-zinc-950">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-3 border-zinc-400 border-t-transparent" />
          <span className="text-sm text-slate-500">正在加载…</span>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-slate-100 text-slate-800 dark:bg-zinc-950 dark:text-zinc-100">
      <TitleBar />
      {/* issue #152：横向滚动容器。视口 < --app-min-width 时内容行整体滚动，不再挤压布局 */}
      <div className="min-h-0 flex-1 overflow-x-auto">
        <div className="flex h-full min-w-[var(--app-min-width)]">
          <Sidebar view={view} onNav={setView} />
          <main className="relative flex min-w-0 flex-1 flex-col">
            <TopBar />
            <div className="relative min-h-0 flex-1 overflow-auto p-5">{renderView(view)}</div>
          </main>
        </div>
      </div>
      <Toaster />
      {/* 全局 API 管理弹窗（任意 activeApp 视图均可打开，unified-api-gateway-design §5.2） */}
      <ApiManagerModal />
    </div>
  );
}
