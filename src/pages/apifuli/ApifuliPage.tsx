/**
 * APIFULI 渠道空白页（占位）。
 *
 * 当前只保留渠道入口：不请求任何接口、不渲染业务内容。
 * 后续接入账号、Key、模型与调度能力时，在本组件内实现。
 */
export default function ApifuliPage() {
  return <div className="h-full w-full" data-channel="apifuli" aria-label="APIFULI" />;
}
