import { describe, expect, it } from 'vitest';

import type { Settings } from '../types';

import {
  ALL_APPS,
  DEFAULT_PINNED_APP,
  getOrderedApps,
  getPinnedApp,
  isPoolVisible,
} from './appVisibility';

/** 仅含 app_order 的最小 Settings（getOrderedApps 不读其他字段） */
const s = (app_order: unknown[]): Settings => ({ app_order }) as unknown as Settings;

describe('getOrderedApps', () => {
  it('null settings / 空 app_order 返回全默认顺序', () => {
    expect(getOrderedApps(null)).toEqual(ALL_APPS);
    expect(getOrderedApps(s([]))).toEqual(['apifuli', 'codearts', 'doubao', 'buddy-ai']);
  });

  it('自定义顺序按 app_order 存储顺序输出，未提及项默认补尾', () => {
    expect(getOrderedApps(s(['doubao', 'apifuli']))).toEqual([
      'doubao',
      'apifuli',
      'codearts',
      'buddy-ai',
    ]);
  });

  it('非法 key 与已移除渠道 key 丢弃，不影响其余排序', () => {
    expect(getOrderedApps(s(['qoder', 'trae', 'unknown', 'doubao', 'buddy']))).toEqual([
      'doubao',
      'apifuli',
      'codearts',
      'buddy-ai',
    ]);
  });

  it('重复 key 保序去重（后端归一化的前端二次防御）', () => {
    expect(getOrderedApps(s(['doubao', 'apifuli', 'doubao', 'apifuli']))).toEqual([
      'doubao',
      'apifuli',
      'codearts',
      'buddy-ai',
    ]);
  });

  it('老配置只含部分应用时按默认顺序补尾（新版本新增应用兼容）', () => {
    expect(getOrderedApps(s(['doubao']))).toEqual(['doubao', 'apifuli', 'codearts', 'buddy-ai']);
  });
});

describe('渠道移除与 APIFULI 默认渠道', () => {
  it('默认固定应用为 apifuli，旧配置的已移除渠道回退 apifuli', () => {
    expect(DEFAULT_PINNED_APP).toBe('apifuli');
    expect(getPinnedApp(null)).toBe('apifuli');
    expect(getPinnedApp({ pinned_app: 'trae' } as unknown as Settings)).toBe('apifuli');
    expect(getPinnedApp({ pinned_app: 'qoder' } as unknown as Settings)).toBe('apifuli');
    expect(getPinnedApp({ pinned_app: 'buddy' } as unknown as Settings)).toBe('apifuli');
    expect(getPinnedApp({ pinned_app: 'doubao' } as unknown as Settings)).toBe('doubao');
  });

  it('已移除渠道的资源池不再可见，custom 与未知（如 apifuli）仍可见', () => {
    expect(isPoolVisible(null, 'trae')).toBe(false);
    expect(isPoolVisible(null, 'buddy')).toBe(false);
    expect(isPoolVisible(null, 'qoder')).toBe(false);
    expect(isPoolVisible(null, 'custom')).toBe(true);
    expect(isPoolVisible(null, 'apifuli')).toBe(true);
  });
});
