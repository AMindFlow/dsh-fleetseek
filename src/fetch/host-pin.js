// #245（Refs #221，DR-2/D-FT9，fetch-takeover.md FT-003 修订注）：宿主 web 行 fetchProvider
// 钉死判定器——fetch provider available() 的新判据源。
// 行形状实证（dsh-config-editor configuration() 契约，0.2.2-rc.5；同 src/index.js liveOwnConfig
// 行读家族）：返回行数组 [{entry, inherited, override}]，行身份 = entry.options.id（宿主 Entry
// 顶层 id 带 include: 前缀，不可用于匹配）；有效值 = inherited ⊕ override（override 覆盖同名键）。
// 语义（DR-2）：仅同步判定「web 行有效 fetchProvider === search-chain」；行缺失、源缺失、
// configuration() 抛错、非数组、行形态非法一律降级 false（fail-closed：读不到判据绝不私自
// 接管出站）；零网络、零写盘、零抛穿。环境变量 DSH_WEB_FETCH_PROVIDER 钉死形态不经本判定器
// （宿主 env 层不入 configEditor 行读）——该残余格口径见 fetch-takeover.md 开放问题 7（文档披露）。
import { PROVIDER_ID } from "../constants.js";

/** 宿主 web 能力路由行的身份 id（宿主自带行，非本插件行；与 PROVIDER_ID 分属两概念）。 */
const WEB_ROW_ID = "web";

/**
 * 构造同步钉死判定器。注入面三形（宿主 ctx 或直注，均 live 现读不缓存）：
 *   - configuration 函数直注：() => rows；
 *   - 宿主 ctx 形：ctx.configEditor.configuration()；
 *   - 自带 configuration 端口形：{ configuration }。
 * @param {(() => unknown) | { configEditor?: { configuration?: unknown }, configuration?: unknown }} [source]
 * @returns {() => boolean} 每次调用读一次 configuration()；任何异常降级 false，绝不抛出。
 */
export function createHostFetchPinChecker(source) {
  return () => {
    try {
      const configuration =
        typeof source === "function"
          ? source
          : typeof source?.configEditor?.configuration === "function"
            ? () => source.configEditor.configuration()
            : typeof source?.configuration === "function"
              ? () => source.configuration()
              : null;
      if (configuration === null) return false;
      const rows = configuration();
      if (!Array.isArray(rows)) return false;
      // 畸形行（null 项、entry/options 缺失）经可选链跳过后继续找命中行，不得抛穿。
      const row = rows.find((r) => r?.entry?.options?.id === WEB_ROW_ID);
      if (!row) return false;
      const effective = { ...(row.inherited ?? {}), ...(row.override ?? {}) };
      return effective.fetchProvider === PROVIDER_ID;
    } catch {
      // 读失败降级 false（与现行 available() 降级同构，DR-2④）：隐身比误接管安全。
      return false;
    }
  };
}
