// #87 FT-005 fetch 面 URL 闸（SSRF 段 + 形态族），请求前预闸与提取商回报逐 hop 共用。
// 需求来源：docs/specs/draft/fetch-takeover-oracle.md §5（S-01..S-42/R 链）+ lead PR #104 gate2 码分族裁决：
//   形态错误族（空输入/解析失败/空 host/超长>2048）→ WEB_INVALID_URL；
//   策略拒绝族（非 http(s) scheme/内嵌凭据/SSRF 段/逐 hop 命中）→ WEB_BLOCKED_URL。
// 文案纪律（CFG-003 + oracle assertBlocked 钉）：只含类别词与 scheme 词，
// 绝不回带 host 字面（含 IP/端口/凭据/查询/片段/路径）。
// 归一化以 WHATWG URL（Node 24 实测）为准：十/十六/八进制与省略形态的 IPv4 全部归一为点分；
// IPv4-mapped/compatible 的 IPv6 取尾 32 位按 IPv4 段判（::ffff:a → 255.255.0.10 → 保留）。
import { FETCH_URL_MAX_LENGTH, WEB_CODES } from "../constants.js";

/** 闸错误（宿主 WebError 同形：name=WebError + code + details；链/兜底腿直接透传或换码包装）。 */
export class FetchGateError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = "WebError";
    this.code = code;
    this.details = details ?? { code };
  }
}

/** 类别词（oracle categoryHints 逐字钉；消息必须含词、禁 host 字面）。 */
export const GATE_CATEGORY = Object.freeze({
  LOOPBACK: "环回",
  PRIVATE: "私网",
  LINK_LOCAL: "链路本地",
  RESERVED: "保留",
  MULTICAST: "组播",
  BROADCAST: "广播",
  UNSPECIFIED: "未指定",
  LOCALHOST: "localhost",
});

/** IPv4 四段分类（S-20..S-27 矩阵；255.255.255.255 先判广播，240+ 归保留——组播/广播之外的全保留面）。 */
function classifyIpv4Octets(a, b, c, d) {
  if (a === 255 && b === 255 && c === 255 && d === 255) return { word: GATE_CATEGORY.BROADCAST };
  if (a === 127) return { word: GATE_CATEGORY.LOOPBACK };
  if (a === 10) return { word: GATE_CATEGORY.PRIVATE };
  if (a === 172 && b >= 16 && b <= 31) return { word: GATE_CATEGORY.PRIVATE };
  if (a === 192 && b === 168) return { word: GATE_CATEGORY.PRIVATE };
  if (a === 169 && b === 254) return { word: GATE_CATEGORY.LINK_LOCAL };
  if (a === 0) return { word: GATE_CATEGORY.RESERVED };
  // 100.64.0.0/10（RFC 6598 共享地址/CGNAT，S-26 钉）：判据 = b>=64 且 b<=127；
  // 不得扩到 100.0.0.0/10（b<64 段未列入规格保留段，100.63.255.255 对照放行）。
  if (a === 100 && b >= 64 && b <= 127) return { word: GATE_CATEGORY.RESERVED };
  if (a >= 224 && a <= 239) return { word: GATE_CATEGORY.MULTICAST };
  if (a >= 240) return { word: GATE_CATEGORY.RESERVED };
  return null; // 公网全局单播
}

/** IPv6 文本（可含 ::）展开为 8 个 16 位组；纯十六进制组，非 IP 形态返回 null。 */
function expandIpv6Groups(addr) {
  if (addr === "") return null;
  let parts;
  if (addr.includes("::")) {
    if (addr.split("::").length !== 2) return null; // 多个 :: 非法
    const [left, right] = addr.split("::");
    const l = left === "" ? [] : left.split(":");
    const r = right === "" ? [] : right.split(":");
    if (l.length + r.length > 7) return null;
    for (const p of [...l, ...r]) if (!/^[0-9a-f]{1,4}$/.test(p)) return null;
    parts = [...l, ...Array(8 - l.length - r.length).fill("0"), ...r];
  } else {
    parts = addr.split(":");
    if (parts.length !== 8) return null;
  }
  return parts.map((p) => parseInt(p, 16));
}

/**
 * 单 host 字面分类：localhost 族 → IPv4 字面 → IPv6 字面（含尾 32 位 v4 映射/兼容）→ null（域名，交 dns 层）。
 * @param {string} host WHATWG u.hostname（IPv6 带括号）或 dns 解析字面（裸 ::1 / 点分 IPv4）
 */
export function classifyHost(host) {
  if (typeof host !== "string") return null;
  let h = host.trim();
  if (h === "") return null;
  if (h.startsWith("[") && h.endsWith("]")) h = h.slice(1, -1);
  const lower = h.toLowerCase();
  // localhost 族（S-14..S-18 修订行）：localhost / *.localhost / 尾点；消息只含 "localhost" 类别词。
  if (
    lower === "localhost" ||
    lower.endsWith(".localhost") ||
    lower === "localhost." ||
    lower.endsWith(".localhost.")
  ) {
    return { word: GATE_CATEGORY.LOCALHOST };
  }
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const octets = v4.slice(1).map(Number);
    if (octets.some((n) => n > 255)) return null; // 非法四段不作 IP 判（域名面）
    return classifyIpv4Octets(...octets);
  }
  const groups = expandIpv6Groups(lower);
  if (groups) {
    const g = groups;
    if (g.every((x) => x === 0)) return { word: GATE_CATEGORY.UNSPECIFIED };
    if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return { word: GATE_CATEGORY.LOOPBACK };
    if ((g[0] & 0xfe00) === 0xfc00) return { word: GATE_CATEGORY.PRIVATE }; // fc00::/7
    if ((g[0] & 0xffc0) === 0xfe80) return { word: GATE_CATEGORY.LINK_LOCAL }; // fe80::/10
    // P0-8（sol-87 实跑实锤）：ff00::/8 组播段分类缺失——ff02::1 等被 classifyHost 归 null（公网）
    // 且 isIpLiteral 跳 DNS，字面面放行即真实 POST（与 IPv4 224/4 组播拦截对称补齐）。
    if ((g[0] & 0xff00) === 0xff00) return { word: GATE_CATEGORY.MULTICAST }; // ff00::/8
    // 前缀零 + 尾 32 位 v4：IPv4-mapped（::ffff:x:y，g[5]=0xffff）与 deprecated 兼容形态
    //（::x:y，g[5]=0）；S-39b 钉：[::ffff:a] = 0:0:0:0:0:0:ffff:a → 兼容形态 v4 = 255.255.0.10 → 保留。
    if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && (g[5] === 0xffff || g[5] === 0)) {
      return classifyIpv4Octets(g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff);
    }
    return null; // 公网全局单播
  }
  return null;
}

function isIpLiteral(hostname) {
  return hostname.startsWith("[") || /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname);
}

/**
 * 请求前 URL 闸（FT-005 R1..R5）。通过返回 { url, host }；拒绝抛 FetchGateError（码 + 脱敏文案）。
 * dns 为注入预解析面（best-effort）：lookup(host) → string[]；抛错（ENOTFOUND 等）= 放行（S-42 口径）；
 * 命中任一保留段地址即按该段类别拒绝（S-40/S-41）。生产缺省 = node:dns lookup（实现侧装配）。
 */
export async function gateFetchUrl(rawUrl, { dns, formOnly = false } = {}) {
  if (typeof rawUrl !== "string" || rawUrl.trim() === "") {
    throw new FetchGateError(WEB_CODES.INVALID_URL, "URL 为空");
  }
  if (rawUrl.length > FETCH_URL_MAX_LENGTH) {
    throw new FetchGateError(WEB_CODES.INVALID_URL, `URL 超长（超过 ${FETCH_URL_MAX_LENGTH} 字符上限）`);
  }
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    throw new FetchGateError(WEB_CODES.INVALID_URL, "URL 解析失败");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new FetchGateError(
      WEB_CODES.BLOCKED_URL,
      `URL scheme 非法：${u.protocol.replace(":", "")}（仅允许 http/https）`,
    );
  }
  if (u.username !== "" || u.password !== "") {
    throw new FetchGateError(WEB_CODES.BLOCKED_URL, "URL 含内嵌凭据（user:pass 形态），已拒绝");
  }
  // S-19 空 host：Node 24 实测 http:///x 解析为空 host；Node 26 起首个路径段被吞进 host
  //（new URL("http:///secretpath").hostname === "secretpath"）——字符串级「scheme 后 host 段为空」
  // 规则覆盖两种解析行为，不依赖版本。
  const hostSeg = rawUrl.trim().replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, "").split(/[/?#]/)[0] ?? "";
  if (u.hostname === "" || hostSeg === "") {
    throw new FetchGateError(WEB_CODES.INVALID_URL, "URL 缺少 host");
  }
  if (formOnly) return { url: rawUrl, host: u.hostname }; // 形态面（provider 预闸）：字面段/dns 判定归链侧条目级闸
  const literal = classifyHost(u.hostname);
  if (literal) {
    throw new FetchGateError(WEB_CODES.BLOCKED_URL, `目标地址属于${literal.word}范围，已拒绝`, {
      code: WEB_CODES.BLOCKED_URL,
      source: "literal",
      word: literal.word,
    });
  }
  if (typeof dns?.lookup === "function" && !isIpLiteral(u.hostname)) {
    let addrs;
    try {
      addrs = await dns.lookup(u.hostname);
    } catch {
      addrs = undefined; // best-effort：解析失败不阻断（S-42）
    }
    if (Array.isArray(addrs)) {
      for (const a of addrs) {
        const hit = classifyHost(a);
        if (hit)
          throw new FetchGateError(WEB_CODES.BLOCKED_URL, `域名解析命中${hit.word}地址，已拒绝`, {
            code: WEB_CODES.BLOCKED_URL,
            source: "dns",
            word: hit.word,
          });
      }
    }
  }
  return { url: rawUrl, host: u.hostname };
}
