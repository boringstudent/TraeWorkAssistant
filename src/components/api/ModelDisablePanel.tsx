import { useCallback, useEffect, useMemo, useState } from 'react';
import { Ban, RefreshCw, RotateCcw, Search } from 'lucide-react';
import { Badge, EmptyState, Spinner } from '../ui';
import { api } from '../../lib/tauri';
import { useAppStore } from '../../store';
import type { UnifiedModel } from '../../types';

/**
 * 全局模型禁用（黑名单）：
 * - 禁用后 `/v1/models` 不再列出该模型，且全部推理端点（OpenAI / Anthropic / Responses）返回 404；
 * - 与「模型白名单」同时启用时取交集，禁用优先；
 * - 命中按 canonical（trim + 小写）匹配，并覆盖池前缀 / -max 等后缀剥离后的基名。
 */
export default function ModelDisablePanel() {
  const pushToast = useAppStore((s) => s.pushToast);
  const [models, setModels] = useState<UnifiedModel[]>([]);
  const [disabled, setDisabled] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [list, banned] = await Promise.all([
        api.apiServer.unifiedModels().catch(() => [] as UnifiedModel[]),
        api.apiServer.modelDisabledGet().catch(() => [] as string[]),
      ]);
      setModels(Array.isArray(list) ? list : []);
      setDisabled(new Set((Array.isArray(banned) ? banned : []).map((s) => String(s).trim().toLowerCase())));
    } catch (err) {
      pushToast('error', `读取模型禁用配置失败：${String(err)}`);
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (next: Set<string>) => {
    setSaving(true);
    try {
      const saved = await api.apiServer.modelDisabledSet([...next]);
      setDisabled(new Set((Array.isArray(saved) ? saved : [...next]).map((s) => String(s).trim().toLowerCase())));
    } catch (err) {
      pushToast('error', `保存模型禁用配置失败：${String(err)}`);
      // 保存失败回读服务端真实状态，避免界面与生效配置不一致
      try {
        const banned = await api.apiServer.modelDisabledGet();
        setDisabled(new Set((Array.isArray(banned) ? banned : []).map((s) => String(s).trim().toLowerCase())));
      } catch {
        /* 回读失败保留现状，用户可手动刷新 */
      }
    } finally {
      setSaving(false);
    }
  };

  const toggle = (model: UnifiedModel) => {
    if (saving) return;
    const id = model.id.trim().toLowerCase();
    if (!id) return;
    const next = new Set(disabled);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setDisabled(next);
    void save(next).then(() => {
      pushToast(next.has(id) ? 'info' : 'success', `模型「${model.display || model.id}」已${next.has(id) ? '禁用' : '启用'}`);
    });
  };

  const enableAll = () => {
    if (saving || !disabled.size) return;
    setDisabled(new Set());
    void save(new Set()).then(() => pushToast('success', '已启用全部模型'));
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = [...models].sort((a, b) => a.id.localeCompare(b.id));
    if (!q) return list;
    return list.filter((m) =>
      [m.id, m.display, m.vendor].some((v) => String(v || '').toLowerCase().includes(q)),
    );
  }, [models, query]);

  // 已禁用但当前目录中不存在的模型（目录同步前/下架后仍保留生效）也要提示出来
  const knownIds = useMemo(() => new Set(models.map((m) => m.id.trim().toLowerCase())), [models]);
  const orphanDisabled = useMemo(
    () => [...disabled].filter((d) => d && !knownIds.has(d)).sort(),
    [disabled, knownIds],
  );

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-amber-300/70 bg-amber-50/80 px-3 py-2 text-xs text-amber-800 dark:border-amber-700/40 dark:bg-amber-900/10 dark:text-amber-200">
        <div className="flex items-center gap-2 font-medium">
          <Ban size={14} /> 全局模型禁用（{disabled.size} 个）
        </div>
        <p className="mt-1 leading-relaxed">
          被禁用的模型不会出现在 <code>GET /v1/models</code> 中，且所有推理端点（OpenAI / Anthropic / Responses）都会返回 404。
          与「模型白名单」同时启用时取交集；禁用以 canonical 名称（忽略首尾空格与大小写）匹配，并覆盖池前缀与 -max 等后缀剥离后的基名。修改即时生效，无需重启网关。
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            className="input !h-8 !w-64 !pl-8 text-xs"
            placeholder="搜索模型 ID / 名称 / 供应商"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <button type="button" className="btn-outline !py-1.5 text-xs" onClick={() => void load()} disabled={loading || saving}>
          {loading ? <Loader2Icon /> : <RefreshCw size={13} />} 刷新目录
        </button>
        <button
          type="button"
          className="btn-outline !py-1.5 text-xs"
          onClick={enableAll}
          disabled={saving || !disabled.size}
          title="清空禁用清单，启用全部模型"
        >
          <RotateCcw size={13} /> 全部启用
        </button>
        <span className="ml-auto text-xs text-slate-400">模型目录 {models.length} 个</span>
      </div>

      {orphanDisabled.length ? (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500 dark:border-zinc-700 dark:bg-zinc-800/40 dark:text-zinc-400">
          不在当前目录中但仍处于禁用状态的模型：
          <span className="ml-1 inline-flex flex-wrap gap-1">
            {orphanDisabled.map((id) => (
              <button
                key={id}
                type="button"
                className="btn-ghost !px-1.5 !py-0.5 font-mono text-[11px]"
                disabled={saving}
                title="点击解除禁用"
                onClick={() => {
                  if (saving) return;
                  const next = new Set(disabled);
                  next.delete(id);
                  setDisabled(next);
                  void save(next);
                }}
              >
                {id} ×
              </button>
            ))}
          </span>
        </div>
      ) : null}

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500">
          <Spinner /> 正在加载模型目录…
        </div>
      ) : !filtered.length ? (
        <EmptyState
          title={query ? '没有匹配的模型' : '当前模型目录为空'}
          hint={query ? '换个关键词试试' : '目录来自统一模型聚合；请先在 CodeArts / BuddyAI 等渠道同步官网模型或添加自定义模型。'}
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-zinc-800">
          <table className="w-full min-w-[620px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-400">
                <th className="px-3 py-2 font-medium">模型 ID</th>
                <th className="px-3 py-2 font-medium">名称 / 供应商</th>
                <th className="px-3 py-2 font-medium">来源</th>
                <th className="px-3 py-2 text-right font-medium">禁用</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((m) => {
                const id = m.id.trim().toLowerCase();
                const isDisabled = disabled.has(id);
                return (
                  <tr
                    key={m.id}
                    className={
                      'border-b border-slate-100 last:border-0 dark:border-zinc-800/80 ' +
                      (isDisabled ? 'bg-rose-50/40 dark:bg-rose-950/10' : '')
                    }
                  >
                    <td className="px-3 py-2">
                      <div className="break-all font-mono text-[11px] font-medium text-slate-700 dark:text-zinc-200">
                        {m.id}
                      </div>
                      {isDisabled ? (
                        <Badge tone="red" className="mt-1">
                          已禁用
                        </Badge>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-slate-600 dark:text-zinc-300">
                      <div className="truncate" title={m.display}>
                        {m.display || '—'}
                      </div>
                      <div className="truncate text-[11px] text-slate-400">{m.vendor || '未知供应商'}</div>
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap gap-1">
                        {(m.sources || [])
                          .filter((s) => s.enabled && !s.disabled)
                          .map((s) => (
                            <Badge key={s.pool} tone="slate" className="!px-1.5 !text-[10px]">
                              {s.pool}
                            </Badge>
                          ))}
                        {(m.sources || []).every((s) => !s.enabled || s.disabled) ? (
                          <span className="text-[11px] text-slate-400">无可用来源</span>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <label className="inline-flex cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          className="h-4 w-4"
                          checked={isDisabled}
                          disabled={saving}
                          onChange={() => toggle(m)}
                          title={isDisabled ? '点击启用该模型' : '点击禁用该模型'}
                        />
                        <span className={isDisabled ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500'}>
                          {isDisabled ? '已禁用' : '启用中'}
                        </span>
                      </label>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** 小型加载图标（复用的 Spinner 在按钮内尺寸更协调） */
function Loader2Icon() {
  return <Spinner className="h-3 w-3" />;
}
