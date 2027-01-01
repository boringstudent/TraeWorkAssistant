import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Coins,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LogIn,
  Plus,
  Power,
  PowerOff,
  RefreshCw,
  Search,
  Trash2,
  Users,
} from 'lucide-react';
import PageHeader from '../../components/PageHeader';
import { Badge, EmptyState, Modal, Spinner, StatCard } from '../../components/ui';
import { api } from '../../lib/tauri';
import { copyText } from '../../lib/clipboard';
import { useAppStore } from '../../store';
import type { ApifuliAccountView, ApifuliKeyView } from '../../types';

const STATE_LABEL: Record<string, string> = {
  logged_in: '已登录',
  pending: '待登录',
  login_failed: '登录失败',
  expired: '登录已过期',
  error: '同步异常',
};

function stateTone(state: string): 'green' | 'amber' | 'red' | 'slate' {
  if (state === 'logged_in') return 'green';
  if (state === 'pending') return 'amber';
  if (state === 'login_failed' || state === 'error' || state === 'expired') return 'red';
  return 'slate';
}

function fmtNum(n: number): string {
  return Number(n || 0).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

function fmtQuota(k: Pick<ApifuliKeyView, 'quota' | 'quota_used'>): string {
  return k.quota > 0 ? `${fmtNum(k.quota_used)} / ${fmtNum(k.quota)}` : `已用 ${fmtNum(k.quota_used)}`;
}

function fmtTime(ms: number | null | undefined): string {
  if (!ms || ms <= 0) return '从未同步';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('zh-CN', { hour12: false });
}

type FlatKey = ApifuliKeyView & { accountId: string; accountEmail: string };

/** 统一 Key 表格：账户卡片内（显示所属账户）与「全部 Key 汇总」共用 */
function KeyTable({
  keys,
  showAccount,
  busyKey,
  onReveal,
  onCopy,
  onToggleStatus,
  onDeleteKey,
}: {
  keys: FlatKey[];
  showAccount?: boolean;
  busyKey: string | null;
  onReveal: (accountId: string, keyId: string) => void;
  onCopy: (accountId: string, keyId: string) => void;
  onToggleStatus: (accountId: string, key: ApifuliKeyView) => void;
  onDeleteKey: (accountId: string, key: ApifuliKeyView) => void;
}) {
  if (!keys.length) {
    return (
      <div className="rounded-lg border border-dashed border-slate-200 px-3 py-4 text-center text-xs text-slate-400 dark:border-zinc-700 dark:text-zinc-500">
        该账户下暂未同步到 Key
      </div>
    );
  }
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-zinc-800">
      <table className="w-full min-w-[760px] text-left text-xs">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-400">
            {showAccount ? <th className="px-3 py-2 font-medium">所属账户</th> : null}
            <th className="px-3 py-2 font-medium">Key 名称</th>
            <th className="px-3 py-2 font-medium">Key（掩码）</th>
            <th className="px-3 py-2 font-medium">分组</th>
            <th className="px-3 py-2 font-medium">状态</th>
            <th className="px-3 py-2 font-medium">额度（已用 / 总额）</th>
            <th className="px-3 py-2 text-right font-medium">操作</th>
          </tr>
        </thead>
        <tbody>
          {keys.map((k) => {
            const rowBusy = busyKey === `${k.accountId}:${k.id}`;
            const active = k.status === 'active';
            return (
              <tr
                key={`${k.accountId}:${k.id}`}
                className="border-b border-slate-100 text-slate-700 last:border-0 dark:border-zinc-800/80 dark:text-zinc-200"
              >
                {showAccount ? (
                  <td className="max-w-[190px] truncate px-3 py-2" title={k.accountEmail}>
                    {k.accountEmail}
                  </td>
                ) : null}
                <td className="max-w-[200px] px-3 py-2">
                  <div className="truncate font-medium" title={k.name}>
                    {k.name || `Key #${k.id}`}
                  </div>
                  <div className="truncate text-[11px] text-slate-400" title={k.id}>
                    ID {k.id}
                  </div>
                </td>
                <td className="px-3 py-2">
                  <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600 dark:bg-zinc-800 dark:text-zinc-300">
                    {k.masked || (k.has_secret ? '已缓存（未掩码）' : '未返回明文')}
                  </code>
                </td>
                <td className="max-w-[140px] truncate px-3 py-2" title={k.group_name}>
                  {k.group_name || '未分组'}
                </td>
                <td className="px-3 py-2">
                  <Badge tone={active ? 'green' : 'slate'}>{active ? '启用' : '停用'}</Badge>
                </td>
                <td className="whitespace-nowrap px-3 py-2 tabular-nums">{fmtQuota(k)}</td>
                <td className="px-3 py-2">
                  <div className="flex items-center justify-end gap-1">
                    {rowBusy ? (
                      <Spinner className="mx-2 h-3.5 w-3.5 text-slate-400" />
                    ) : (
                      <>
                        <button
                          type="button"
                          className="btn-ghost !px-2 !py-1 text-[11px]"
                          title="显示完整 Key（仅按需从本机加密保险库读取）"
                          disabled={!k.has_secret}
                          onClick={() => onReveal(k.accountId, k.id)}
                        >
                          <Eye size={13} /> 显示
                        </button>
                        <button
                          type="button"
                          className="btn-ghost !px-2 !py-1 text-[11px]"
                          title="读取并复制完整 Key"
                          disabled={!k.has_secret}
                          onClick={() => onCopy(k.accountId, k.id)}
                        >
                          <Copy size={13} /> 复制
                        </button>
                        <button
                          type="button"
                          className="btn-ghost !px-2 !py-1 text-[11px]"
                          title={active ? '停用该 Key' : '启用该 Key'}
                          onClick={() => onToggleStatus(k.accountId, k)}
                        >
                          {active ? <PowerOff size={13} /> : <Power size={13} />}
                          {active ? '停用' : '启用'}
                        </button>
                        <button
                          type="button"
                          className="btn-ghost !px-2 !py-1 text-[11px] !text-rose-600 hover:!bg-rose-50 dark:!text-rose-400 dark:hover:!bg-rose-950/30"
                          title="删除上游 Key"
                          onClick={() => onDeleteKey(k.accountId, k)}
                        >
                          <Trash2 size={13} /> 删除
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * APIFULI 渠道统一管理页（apifuli.com）。
 * - 统一账户管理：添加并登录、重新登录、同步、移除本机账户；
 * - 账户下的 Key 按账户汇总，并提供「全部 Key 汇总」总表；
 * - 列表只拿掩码，显示/复制完整 Key 才按需读取。
 */
export default function ApifuliPage() {
  const pushToast = useAppStore((s) => s.pushToast);
  const [accounts, setAccounts] = useState<ApifuliAccountView[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [syncingAll, setSyncingAll] = useState(false);
  const [busyAccounts, setBusyAccounts] = useState<Set<string>>(new Set());
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');

  const [addOpen, setAddOpen] = useState(false);
  const [addEmail, setAddEmail] = useState('');
  const [addPassword, setAddPassword] = useState('');
  const [addNote, setAddNote] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [adding, setAdding] = useState(false);

  const [reveal, setReveal] = useState<{
    accountId: string;
    keyId: string;
    email: string;
    name: string;
    value: string;
  } | null>(null);
  const [deleteKeyTarget, setDeleteKeyTarget] = useState<{
    accountId: string;
    key: ApifuliKeyView;
  } | null>(null);
  const [removeAccountTarget, setRemoveAccountTarget] = useState<ApifuliAccountView | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const replaceAccount = useCallback((next: ApifuliAccountView) => {
    setAccounts((prev) => prev.map((a) => (a.id === next.id ? next : a)));
  }, []);

  const loadAccounts = useCallback(
    async (manual = false) => {
      if (manual) setRefreshing(true);
      try {
        const list = await api.apifuli.listAccounts();
        setAccounts(list);
      } catch (err) {
        pushToast('error', `读取 APIFULI 账户失败：${String(err)}`);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [pushToast],
  );

  useEffect(() => {
    void loadAccounts();
  }, [loadAccounts]);

  const markAccountBusy = (id: string, busy: boolean) => {
    setBusyAccounts((prev) => {
      const next = new Set(prev);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const submitAdd = async () => {
    const email = addEmail.trim();
    if (!email || !addPassword.trim()) {
      pushToast('warn', '请填写邮箱和密码');
      return;
    }
    setAdding(true);
    try {
      const acct = await api.apifuli.addAccount(email, addPassword, addNote.trim() || undefined);
      setAccounts((prev) => [...prev.filter((a) => a.id !== acct.id), acct]);
      setExpanded((prev) => new Set(prev).add(acct.id));
      pushToast('success', `已添加并登录 ${acct.email}，同步到 ${acct.keys.length} 个 Key`);
      setAddOpen(false);
      setAddEmail('');
      setAddPassword('');
      setAddNote('');
      setShowPassword(false);
    } catch (err) {
      pushToast('error', `添加账户失败：${String(err)}`);
    } finally {
      setAdding(false);
    }
  };

  const syncAccount = async (id: string, label: string, silent = false) => {
    markAccountBusy(id, true);
    try {
      const next = await api.apifuli.syncAccount(id);
      replaceAccount(next);
      if (!silent) {
        pushToast('success', `${label} 同步完成（${next.keys.length} 个 Key）`);
      }
      return true;
    } catch (err) {
      if (!silent) pushToast('error', `${label} 同步失败：${String(err)}`);
      // 同步失败时后端已记录错误状态，重新拉取以展示
      void loadAccounts();
      return false;
    } finally {
      markAccountBusy(id, false);
    }
  };

  const syncAll = async () => {
    if (!accounts.length || syncingAll) return;
    setSyncingAll(true);
    let ok = 0;
    for (const account of accounts) {
      const done = await syncAccount(account.id, account.email, true);
      if (done) ok += 1;
    }
    await loadAccounts();
    setSyncingAll(false);
    if (ok === accounts.length) {
      pushToast('success', `全部同步完成：${ok}/${accounts.length} 个账户`);
    } else {
      pushToast('warn', `同步完成 ${ok}/${accounts.length} 个账户，失败账户见列表错误信息`);
    }
  };

  const loginAccount = async (account: ApifuliAccountView) => {
    markAccountBusy(account.id, true);
    try {
      const next = await api.apifuli.loginAccount(account.id);
      replaceAccount(next);
      pushToast('success', `${next.email} 已重新登录，同步到 ${next.keys.length} 个 Key`);
    } catch (err) {
      pushToast('error', `${account.email} 登录失败：${String(err)}`);
      void loadAccounts();
    } finally {
      markAccountBusy(account.id, false);
    }
  };

  const removeAccount = async () => {
    const target = removeAccountTarget;
    if (!target) return;
    setConfirmBusy(true);
    try {
      await api.apifuli.removeAccount(target.id);
      setAccounts((prev) => prev.filter((a) => a.id !== target.id));
      pushToast('success', `已从本机移除 ${target.email}（不影响 APIFULI 上游账户）`);
      setRemoveAccountTarget(null);
    } catch (err) {
      pushToast('error', `移除账户失败：${String(err)}`);
    } finally {
      setConfirmBusy(false);
    }
  };

  const revealKey = async (accountId: string, keyId: string) => {
    const account = accounts.find((a) => a.id === accountId);
    const key = account?.keys.find((k) => k.id === keyId);
    setBusyKey(`${accountId}:${keyId}`);
    try {
      const value = await api.apifuli.revealKey(accountId, keyId);
      setReveal({
        accountId,
        keyId,
        email: account?.email ?? '',
        name: key?.name || `Key #${keyId}`,
        value,
      });
    } catch (err) {
      pushToast('error', `读取完整 Key 失败：${String(err)}`);
    } finally {
      setBusyKey(null);
    }
  };

  const copyKey = async (accountId: string, keyId: string) => {
    setBusyKey(`${accountId}:${keyId}`);
    try {
      const value = await api.apifuli.revealKey(accountId, keyId);
      const ok = await copyText(value);
      if (ok) pushToast('success', '完整 Key 已复制到剪贴板');
      else pushToast('error', '复制失败，请点击「显示」后手动复制');
    } catch (err) {
      pushToast('error', `读取完整 Key 失败：${String(err)}`);
    } finally {
      setBusyKey(null);
    }
  };

  const toggleKeyStatus = async (accountId: string, key: ApifuliKeyView) => {
    const nextStatus = key.status === 'active' ? 'inactive' : 'active';
    setBusyKey(`${accountId}:${key.id}`);
    try {
      const next = await api.apifuli.setKeyStatus(accountId, key.id, nextStatus);
      replaceAccount(next);
      pushToast('success', `Key「${key.name || key.id}」已${nextStatus === 'active' ? '启用' : '停用'}`);
    } catch (err) {
      pushToast('error', `修改 Key 状态失败：${String(err)}`);
    } finally {
      setBusyKey(null);
    }
  };

  const deleteKey = async () => {
    const target = deleteKeyTarget;
    if (!target) return;
    setConfirmBusy(true);
    setBusyKey(`${target.accountId}:${target.key.id}`);
    try {
      const next = await api.apifuli.deleteKey(target.accountId, target.key.id);
      replaceAccount(next);
      pushToast('success', `Key「${target.key.name || target.key.id}」已删除`);
      setDeleteKeyTarget(null);
    } catch (err) {
      pushToast('error', `删除 Key 失败：${String(err)}`);
    } finally {
      setConfirmBusy(false);
      setBusyKey(null);
    }
  };

  const toggleExpanded = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allKeys: FlatKey[] = useMemo(
    () =>
      accounts.flatMap((a) =>
        a.keys.map((k) => ({ ...k, accountId: a.id, accountEmail: a.email })),
      ),
    [accounts],
  );

  const filteredKeys = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allKeys;
    return allKeys.filter((k) =>
      [k.accountEmail, k.name, k.group_name, k.masked, k.id, k.status].some((v) =>
        String(v || '').toLowerCase().includes(q),
      ),
    );
  }, [allKeys, search]);

  const totals = useMemo(() => {
    const loggedIn = accounts.filter((a) => a.logged_in).length;
    const activeKeys = allKeys.filter((k) => k.status === 'active').length;
    const quotaUsed = allKeys.reduce((s, k) => s + (k.quota_used || 0), 0);
    const quotaTotal = allKeys.reduce((s, k) => s + (k.quota || 0), 0);
    const balance = accounts.reduce((s, a) => s + (a.balance ?? 0), 0);
    return { loggedIn, activeKeys, quotaUsed, quotaTotal, balance };
  }, [accounts, allKeys]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="APIFULI 统一管理"
        desc="apifuli.com 渠道：账户登录与 Key 汇总（按账户展示全部 Key）"
        actions={
          <>
            <button
              type="button"
              className="btn-outline"
              onClick={() => void loadAccounts(true)}
              disabled={refreshing}
              title="重新读取本机账户与 Key 快照"
            >
              <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} /> 刷新
            </button>
            <button
              type="button"
              className="btn-outline"
              onClick={() => void syncAll()}
              disabled={syncingAll || !accounts.length}
              title="按顺序同步全部账户的分组与 Key"
            >
              {syncingAll ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
              全部同步
            </button>
            <button type="button" className="btn-primary" onClick={() => setAddOpen(true)}>
              <Plus size={15} /> 添加账户
            </button>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="账户总数"
          value={accounts.length}
          hint={`已登录 ${totals.loggedIn} 个`}
          tone="blue"
        />
        <StatCard
          label="Key 汇总"
          value={allKeys.length}
          hint={`启用中 ${totals.activeKeys} 个`}
          tone="violet"
        />
        <StatCard
          label="Key 额度已用 / 总额"
          value={`${fmtNum(totals.quotaUsed)}${totals.quotaTotal > 0 ? ` / ${fmtNum(totals.quotaTotal)}` : ''}`}
          hint="账户下全部 Key 汇总（0 额度表示未设置总额）"
          tone="amber"
        />
        <StatCard
          label="账户余额合计"
          value={fmtNum(totals.balance)}
          hint="来自 APIFULI 账户信息"
          tone="green"
        />
      </div>

      <div className="card p-4">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-zinc-200">
            <Users size={16} /> 账户与 Key
          </h3>
          <span className="text-xs text-slate-400">
            共 {accounts.length} 个账户 · {allKeys.length} 个 Key
          </span>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500">
            <Spinner /> 正在读取 APIFULI 账户…
          </div>
        ) : !accounts.length ? (
          <EmptyState
            icon={<KeyRound size={24} />}
            title="还没有 APIFULI 账户"
            hint="点击上方「添加账户」，输入 apifuli.com 的邮箱和密码登录；登录后会自动同步该账户下的全部 Key 并汇总展示。"
          >
            <button type="button" className="btn-primary" onClick={() => setAddOpen(true)}>
              <Plus size={15} /> 添加第一个账户
            </button>
          </EmptyState>
        ) : (
          <div className="space-y-2">
            {accounts.map((a) => {
              const isOpen = expanded.has(a.id);
              const accountBusy = busyAccounts.has(a.id);
              return (
                <div
                  key={a.id}
                  className="rounded-xl border border-slate-200 dark:border-zinc-800"
                >
                  <div className="flex flex-wrap items-center gap-3 px-3 py-3">
                    <button
                      type="button"
                      className="btn-ghost !h-8 !w-8 !p-0"
                      title={isOpen ? '收起 Key 列表' : '展开 Key 列表'}
                      aria-label={isOpen ? '收起 Key 列表' : '展开 Key 列表'}
                      onClick={() => toggleExpanded(a.id)}
                    >
                      {isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                    </button>
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-sm font-semibold text-white dark:bg-zinc-100 dark:text-zinc-900">
                      {(a.email || '?').slice(0, 1).toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-semibold text-slate-800 dark:text-zinc-100">
                          {a.email}
                        </span>
                        <Badge tone={stateTone(a.state)}>{STATE_LABEL[a.state] ?? a.state ?? '未知'}</Badge>
                        {a.note ? (
                          <span className="truncate text-xs text-slate-400" title={a.note}>
                            {a.note}
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-zinc-400">
                        <span className="inline-flex items-center gap-1">
                          <Coins size={12} /> 余额 {a.balance == null ? '—' : fmtNum(a.balance)}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <KeyRound size={12} /> Key {a.key_count} 个
                        </span>
                        <span>
                          额度 {fmtNum(a.total_quota_used)}
                          {a.total_quota > 0 ? ` / ${fmtNum(a.total_quota)}` : '（未设总额）'}
                        </span>
                        <span title={`上次登录：${fmtTime(a.last_login_at)}`}>
                          同步 {fmtTime(a.last_refresh_at)}
                        </span>
                      </div>
                      {a.error ? (
                        <div className="mt-1 flex items-start gap-1 text-xs text-rose-600 dark:text-rose-400">
                          <AlertCircle size={13} className="mt-0.5 shrink-0" />
                          <span className="break-all">{a.error}</span>
                        </div>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        className="btn-outline !px-2.5 !py-1.5 text-xs"
                        disabled={accountBusy || !a.has_password}
                        title={a.has_password ? '使用保存的密码重新登录并同步' : '缺少密码，请重新添加账户'}
                        onClick={() => void loginAccount(a)}
                      >
                        {accountBusy ? <Loader2 size={13} className="animate-spin" /> : <LogIn size={13} />}
                        登录
                      </button>
                      <button
                        type="button"
                        className="btn-outline !px-2.5 !py-1.5 text-xs"
                        disabled={accountBusy}
                        title="刷新令牌并同步分组与 Key"
                        onClick={() => void syncAccount(a.id, a.email)}
                      >
                        {accountBusy ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                        同步
                      </button>
                      <button
                        type="button"
                        className="btn-ghost !px-2 !py-1.5 text-xs !text-rose-600 hover:!bg-rose-50 dark:!text-rose-400 dark:hover:!bg-rose-950/30"
                        title="仅从本机移除账户，不影响 APIFULI 上游"
                        onClick={() => setRemoveAccountTarget(a)}
                      >
                        <Trash2 size={13} /> 移除
                      </button>
                    </div>
                  </div>
                  {isOpen ? (
                    <div className="border-t border-slate-100 p-3 dark:border-zinc-800">
                      <KeyTable
                        keys={a.keys.map((k) => ({ ...k, accountId: a.id, accountEmail: a.email }))}
                        busyKey={busyKey}
                        onReveal={(aid, kid) => void revealKey(aid, kid)}
                        onCopy={(aid, kid) => void copyKey(aid, kid)}
                        onToggleStatus={(aid, key) => void toggleKeyStatus(aid, key)}
                        onDeleteKey={(aid, key) => setDeleteKeyTarget({ accountId: aid, key })}
                      />
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="card p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-zinc-200">
            <KeyRound size={16} /> 全部 Key 汇总
          </h3>
          <div className="relative">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="按账户 / 名称 / 分组 / 掩码搜索"
              className="input !h-8 !w-64 !pl-8 text-xs"
            />
          </div>
        </div>
        <KeyTable
          keys={filteredKeys}
          showAccount
          busyKey={busyKey}
          onReveal={(aid, kid) => void revealKey(aid, kid)}
          onCopy={(aid, kid) => void copyKey(aid, kid)}
          onToggleStatus={(aid, key) => void toggleKeyStatus(aid, key)}
          onDeleteKey={(aid, key) => setDeleteKeyTarget({ accountId: aid, key })}
        />
        <p className="mt-2 text-[11px] text-slate-400 dark:text-zinc-500">
          列表只显示掩码；点击「显示」「复制」才会按需读取本机加密存储中的完整 Key。账户密码、令牌与 Key 快照保存在本机 DPAPI 加密文件，不会通过账户列表返回。
        </p>
      </div>

      {/* 添加账户 */}
      <Modal
        open={addOpen}
        onClose={() => {
          if (!adding) setAddOpen(false);
        }}
        title="添加 APIFULI 账户"
        size="lg"
        footer={
          <>
            <button
              type="button"
              className="btn-outline"
              disabled={adding}
              onClick={() => setAddOpen(false)}
            >
              取消
            </button>
            <button type="button" className="btn-primary" disabled={adding} onClick={() => void submitAdd()}>
              {adding ? <Loader2 size={15} className="animate-spin" /> : <LogIn size={15} />}
              {adding ? '正在登录并同步…' : '添加并登录'}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="label" htmlFor="apifuli-email">
              账户邮箱
            </label>
            <input
              id="apifuli-email"
              type="email"
              className="input"
              value={addEmail}
              autoComplete="off"
              placeholder="name@example.com"
              onChange={(e) => setAddEmail(e.target.value)}
            />
          </div>
          <div>
            <label className="label" htmlFor="apifuli-password">
              密码
            </label>
            <div className="relative">
              <input
                id="apifuli-password"
                type={showPassword ? 'text' : 'password'}
                className="input pr-10"
                value={addPassword}
                autoComplete="new-password"
                placeholder="apifuli.com 登录密码"
                onChange={(e) => setAddPassword(e.target.value)}
              />
              <button
                type="button"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                title={showPassword ? '隐藏密码' : '显示密码'}
                onClick={() => setShowPassword((v) => !v)}
              >
                {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </div>
          <div>
            <label className="label" htmlFor="apifuli-note">
              备注（可选）
            </label>
            <input
              id="apifuli-note"
              className="input"
              value={addNote}
              maxLength={120}
              placeholder="例如：主力账户"
              onChange={(e) => setAddNote(e.target.value)}
            />
          </div>
          <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-500 dark:bg-zinc-800/50 dark:text-zinc-400">
            将向 <code>https://apifuli.com</code> 登录并自动同步分组、余额与全部 Key。密码与同步到的 Key 只保存在本机 DPAPI 加密文件；启用两步验证的账户需先在网站完成验证。
          </div>
        </div>
      </Modal>

      {/* 显示完整 Key */}
      <Modal
        open={!!reveal}
        onClose={() => setReveal(null)}
        title="Access Key"
        widthClass="max-w-2xl"
        footer={
          <>
            <button type="button" className="btn-outline" onClick={() => setReveal(null)}>
              关闭
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={async () => {
                if (!reveal) return;
                const ok = await copyText(reveal.value);
                pushToast(ok ? 'success' : 'error', ok ? '完整 Key 已复制' : '复制失败，请手动复制');
              }}
            >
              <Copy size={15} /> 复制 Key
            </button>
          </>
        }
      >
        {reveal ? (
          <div className="space-y-2">
            <div className="text-xs text-slate-500 dark:text-zinc-400">
              账户：{reveal.email} · Key：{reveal.name}
            </div>
            <code className="block break-all rounded-lg bg-slate-100 p-3 font-mono text-xs text-slate-700 dark:bg-zinc-800 dark:text-zinc-200">
              {reveal.value}
            </code>
            <p className="text-[11px] text-slate-400">请妥善保管该 Key，不要分享给不可信的人。</p>
          </div>
        ) : null}
      </Modal>

      {/* 删除 Key 确认 */}
      <Modal
        open={!!deleteKeyTarget}
        onClose={() => {
          if (!confirmBusy) setDeleteKeyTarget(null);
        }}
        title="确认删除这个 Key？"
        size="lg"
        footer={
          <>
            <button
              type="button"
              className="btn-outline"
              disabled={confirmBusy}
              onClick={() => setDeleteKeyTarget(null)}
            >
              取消
            </button>
            <button
              type="button"
              className="btn-danger"
              disabled={confirmBusy}
              onClick={() => void deleteKey()}
            >
              {confirmBusy ? '正在删除…' : '确认删除'}
            </button>
          </>
        }
      >
        <p>
          将从 APIFULI 上游删除账户{' '}
          <span className="font-medium">{deleteKeyTarget?.accountId ? accounts.find((a) => a.id === deleteKeyTarget.accountId)?.email : ''}</span>{' '}
          下的 Key「{deleteKeyTarget?.key.name || deleteKeyTarget?.key.id}」。仅影响所选 Key，不影响账户或其他 Key；删除后不可恢复。
        </p>
      </Modal>

      {/* 移除本机账户确认 */}
      <Modal
        open={!!removeAccountTarget}
        onClose={() => {
          if (!confirmBusy) setRemoveAccountTarget(null);
        }}
        title="确认移除本机账户？"
        size="lg"
        footer={
          <>
            <button
              type="button"
              className="btn-outline"
              disabled={confirmBusy}
              onClick={() => setRemoveAccountTarget(null)}
            >
              取消
            </button>
            <button
              type="button"
              className="btn-danger"
              disabled={confirmBusy}
              onClick={() => void removeAccount()}
            >
              {confirmBusy ? '正在移除…' : '确认移除'}
            </button>
          </>
        }
      >
        <p>
          仅从本机移除 <span className="font-medium">{removeAccountTarget?.email}</span> 及其已缓存的 Key 快照，不会删除 APIFULI 上游账户或 Key。
        </p>
      </Modal>
    </div>
  );
}
