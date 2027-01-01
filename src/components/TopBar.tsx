import { useEffect, useState } from 'react';
import { ExternalLink, Loader2, Power, PowerOff, ShieldCheck, ShieldAlert, MonitorCheck, MonitorX, Server, Wifi, Play } from 'lucide-react';
import { useAppStore } from '../store';
import { Badge } from './ui';
import { api } from '../lib/tauri';
import type { AppLocate } from '../types';

/** API 网关启停：直接调 api_server_start/stop 并同步 store */
function useApiGatewayToggle() {
  const pushToast = useAppStore((s) => s.pushToast);
  const apiStatus = useAppStore((s) => s.apiStatus);
  const [busy, setBusy] = useState(false);
  const running = apiStatus?.running ?? false;

  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (running) {
        await api.apiServer.stop();
        useAppStore.setState({ apiStatus: null });
        pushToast('info', 'API 网关已停止');
      } else {
        const s = await api.apiServer.start();
        useAppStore.setState({ apiStatus: s });
        pushToast('success', `API 网关已启动（端口 ${s.port}）`);
      }
    } catch (e) {
      pushToast('error', `API 网关${running ? '停止' : '启动'}失败：${String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return { running, busy, toggle };
}

/** 网关启停按钮（与启停代理并排） */
function GatewayButton() {
  const { running, busy, toggle } = useApiGatewayToggle();
  return running ? (
    <button onClick={() => void toggle()} className="btn-outline" disabled={busy}>
      <PowerOff size={15} /> 停止网关
    </button>
  ) : (
    <button onClick={() => void toggle()} className="btn-outline" disabled={busy}>
      <Play size={15} /> 启动API网关
    </button>
  );
}


/** 豆包专区顶栏：豆包安装状态 + 证书信任/代理状态（会员额度抓包用）+ 打开豆包/启动代理 */
function DoubaoTopBar() {
  const pushToast = useAppStore((s) => s.pushToast);
  const certInstalled = useAppStore((s) => s.certInstalled);
  const proxy = useAppStore((s) => s.proxy);
  const startProxy = useAppStore((s) => s.startProxy);
  const stopProxy = useAppStore((s) => s.stopProxy);
  const [locate, setLocate] = useState<AppLocate | null>(null);

  useEffect(() => {
    let alive = true;
    api.env
      .locate('doubao')
      .then((r) => alive && setLocate(r))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const launch = async () => {
    try {
      // 代理运行中时注入 --proxy-server：客户端流量必走本地代理，凭证/额度抓取不依赖系统代理
      await api.doubao.launch(proxy.running ? proxy.port : undefined);
    } catch (err) {
      pushToast('error', `打开豆包失败：${String(err)}`);
    }
  };

  return (
    <>
      <div className="flex items-center gap-2">
        {locate?.exe ? (
          <Badge tone="green" title={locate.version ? `豆包当前版本：v${locate.version}` : '豆包桌面版'}>
            <MonitorCheck size={13} /> 豆包已安装
          </Badge>
        ) : (
          <Badge tone="red">
            <MonitorX size={13} /> 豆包未检测到
          </Badge>
        )}
        {certInstalled ? (
          <Badge tone="green" title="系统已信任抓包代理 CA 证书（会员额度接口抓包需要）">
            <ShieldCheck size={13} /> 证书已信任
          </Badge>
        ) : (
          <Badge tone="amber" title="未安装/未信任抓包代理 CA 证书，会员额度接口抓包前需先安装">
            <ShieldAlert size={13} /> 证书未信任
          </Badge>
        )}
        <Badge tone={proxy.running ? 'blue' : 'slate'} title={proxy.running ? '抓包代理运行中' : '抓包代理未启动'}>
          <Wifi size={13} /> {proxy.running ? `代理运行中 :${proxy.port}` : '代理未启动'}
        </Badge>
      </div>
      <div className="flex items-center gap-2">
        <button onClick={() => void launch()} className="btn-outline" disabled={!locate?.exe}>
          <ExternalLink size={15} /> 打开豆包
        </button>
        {proxy.running ? (
          <button onClick={stopProxy} className="btn-outline">
            <PowerOff size={15} /> 停止代理
          </button>
        ) : (
          <button onClick={startProxy} className="btn-outline">
            <Power size={15} /> 启动代理
          </button>
        )}
      </div>
    </>
  );
}


/**
 * BuddyAI 专区顶栏（buddy-ai 国际版，六页子导航对齐 Buddy 产品形态）：
 * 左列 WorkBuddy AI / CodeBuddy AI 国际客户端安装徽标 + 证书/代理/API 网关状态，
 * 右列 打开WorkBuddy AI / 打开CodeBuddy AI / 启动代理 / 启动API网关。
 * P1 审查修复：国际客户端与国内为不同安装目录（Programs\WorkBuddyAI 与
 * Programs\WorkBuddy），探测/打开走 workbuddy_ai / codebuddy_ai 独立档案，
 * 不再复用国内命令误开国内客户端。
 */
function BuddyAiTopBar() {
  const pushToast = useAppStore((s) => s.pushToast);
  const certInstalled = useAppStore((s) => s.certInstalled);
  const proxy = useAppStore((s) => s.proxy);
  const apiStatus = useAppStore((s) => s.apiStatus);
  const startProxy = useAppStore((s) => s.startProxy);
  const stopProxy = useAppStore((s) => s.stopProxy);
  const [wbLocate, setWbLocate] = useState<AppLocate | null>(null);
  const [cbLocate, setCbLocate] = useState<AppLocate | null>(null);
  const [launching, setLaunching] = useState<'wb' | 'cb' | null>(null);

  useEffect(() => {
    let alive = true;
    // 审查 #23：客户端检测原为挂载时一次性快照，窗口存活期间装/卸客户端后徽标
    // stale——补窗口聚焦重探测 + 30s 低频轮询（locate 为本地文件探测，开销可忽略）
    const probe = () => {
      api.env
        .locate('workbuddy_ai')
        .then((r) => alive && setWbLocate(r))
        .catch(() => {});
      api.env
        .locate('codebuddy_ai')
        .then((r) => alive && setCbLocate(r))
        .catch(() => {});
    };
    probe();
    const onFocus = () => probe();
    window.addEventListener('focus', onFocus);
    const timer = window.setInterval(probe, 30_000);
    return () => {
      alive = false;
      window.removeEventListener('focus', onFocus);
      window.clearInterval(timer);
    };
  }, []);

  const launchApp = async (which: 'wb' | 'cb') => {
    if (launching) return;
    const label = which === 'wb' ? 'WorkBuddy AI' : 'CodeBuddy AI';
    setLaunching(which);
    try {
      // 代理运行中时注入 --proxy-server：客户端流量必走本地 MITM 代理，
      // workbuddy.ai 官网请求（模型目录 /v3/config 等）可抓包
      const port = proxy.running ? proxy.port : undefined;
      if (which === 'wb') await api.env.openWorkbuddyAiApp(port);
      else await api.env.openCodebuddyAiApp(port);
      pushToast('success', `已启动 ${label}`);
    } catch (err) {
      const msg = String(err);
      if (msg.includes('未检测到')) pushToast('warn', msg);
      else pushToast('error', `打开 ${label} 失败：${msg}`);
    } finally {
      setLaunching(null);
    }
  };

  return (
    <>
      <div className="flex items-center gap-2">
        {wbLocate?.exe ? (
          <Badge tone="green" title={wbLocate.version ? `WorkBuddy AI 当前版本：v${wbLocate.version}` : 'WorkBuddy AI 国际版客户端'}>
            <MonitorCheck size={13} /> WorkBuddy AI已安装
          </Badge>
        ) : (
          <Badge tone="red">
            <MonitorX size={13} /> WorkBuddy AI未检测到
          </Badge>
        )}
        {cbLocate?.exe ? (
          <Badge tone="green" title={cbLocate.version ? `CodeBuddy AI 当前版本：v${cbLocate.version}` : 'CodeBuddy AI 国际客户端'}>
            <MonitorCheck size={13} /> CodeBuddy AI已安装
          </Badge>
        ) : (
          <Badge tone="red">
            <MonitorX size={13} /> CodeBuddy AI未检测到
          </Badge>
        )}
        {certInstalled ? (
          <Badge tone="green">
            <ShieldCheck size={13} /> 证书已信任
          </Badge>
        ) : (
          <Badge tone="amber">
            <ShieldAlert size={13} /> 证书未信任
          </Badge>
        )}
        <Badge tone={proxy.running ? 'blue' : 'slate'}>
          <Wifi size={13} /> {proxy.running ? `代理运行中 :${proxy.port}` : '代理未启动'}
        </Badge>
        <Badge tone={apiStatus?.running ? 'green' : 'slate'}>
          <Server size={13} /> {apiStatus?.running ? `API网关运行中 :${apiStatus.port}` : 'API网关未启动'}
        </Badge>
      </div>
      <div className="flex items-center gap-2">
        <button onClick={() => void launchApp('wb')} className="btn-outline" disabled={launching != null}>
          {launching === 'wb' ? <Loader2 size={15} className="animate-spin" /> : <ExternalLink size={15} />} 打开WorkBuddy AI
        </button>
        <button onClick={() => void launchApp('cb')} className="btn-outline" disabled={launching != null}>
          {launching === 'cb' ? <Loader2 size={15} className="animate-spin" /> : <ExternalLink size={15} />} 打开 CodeBuddy AI
        </button>
        {proxy.running ? (
          <button onClick={stopProxy} className="btn-outline">
            <PowerOff size={15} /> 停止代理
          </button>
        ) : (
          <button onClick={startProxy} className="btn-outline">
            <Power size={15} /> 启动代理
          </button>
        )}
        <GatewayButton />
      </div>
    </>
  );
}

/**
 * CodeArts 专区顶栏：证书/代理/API 网关状态 + 启停代理 / 启停网关。
 * CodeArts 为云服务（无本地客户端），不含安装徽标与「打开应用」按钮。
 */
function CodeArtsTopBar() {
  const certInstalled = useAppStore((s) => s.certInstalled);
  const proxy = useAppStore((s) => s.proxy);
  const apiStatus = useAppStore((s) => s.apiStatus);
  const startProxy = useAppStore((s) => s.startProxy);
  const stopProxy = useAppStore((s) => s.stopProxy);

  return (
    <>
      <div className="flex items-center gap-2">
        {certInstalled ? (
          <Badge tone="green">
            <ShieldCheck size={13} /> 证书已信任
          </Badge>
        ) : (
          <Badge tone="amber">
            <ShieldAlert size={13} /> 证书未安装
          </Badge>
        )}
        <Badge tone={proxy.running ? 'blue' : 'slate'}>
          <Wifi size={13} /> {proxy.running ? `代理运行中 :${proxy.port}` : '代理未启动'}
        </Badge>
        <Badge tone={apiStatus?.running ? 'green' : 'slate'}>
          <Server size={13} /> {apiStatus?.running ? `API网关运行中 :${apiStatus.port}` : 'API网关未启动'}
        </Badge>
      </div>
      <div className="flex items-center gap-2">
        {proxy.running ? (
          <button onClick={stopProxy} className="btn-outline">
            <PowerOff size={15} /> 停止代理
          </button>
        ) : (
          <button onClick={startProxy} className="btn-outline">
            <Power size={15} /> 启动代理
          </button>
        )}
        <GatewayButton />
      </div>
    </>
  );
}

/** APIFULI 渠道顶栏：占位空白页只展示渠道名，不探测本地客户端、不发起请求 */
function ApifuliTopBar() {
  return <span className="text-sm font-medium text-slate-600 dark:text-zinc-300">APIFULI</span>;
}

export default function TopBar() {
  const activeApp = useAppStore((s) => s.activeApp);
  return (
    <div className="flex h-12 shrink-0 items-center justify-between border-b border-slate-200 bg-white px-4 dark:border-zinc-800 dark:bg-zinc-950">
      {activeApp === 'doubao' ? (
        <DoubaoTopBar />
      ) : activeApp === 'codearts' ? (
        <CodeArtsTopBar />
      ) : activeApp === 'buddy-ai' ? (
        <BuddyAiTopBar />
      ) : (
        <ApifuliTopBar />
      )}
    </div>
  );
}
