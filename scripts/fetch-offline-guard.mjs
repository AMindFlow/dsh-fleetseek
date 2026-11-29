// WP87 fetch 接管 — CI 零真实出站全进程守卫（oracle G4；PR #104 gate2 裁决形态）。
// 用法：node --import <本文件> --test <...>
//
// P1-3（sol-87 实锤修订）：旧版只包 globalThis.fetch 且策略过宽（误伤回环变体/*.invalid →
// oracle 5 项假红 S16/S19/S33-35，lead 裁决为守卫策略缺陷而非测试缺陷）。本版：
//   ① 策略（放行面）：回环族（127/8、::1、0.0.0.0、localhost/*.localhost、v4-mapped/兼容回环）
//      + *.invalid（RFC 2606 保留域，绝不可解析 = 无真实连接面）；fetch 面另放行非 http(s) scheme
//      （data:/file: 等，无网络面）。其余一律拦截，含字面 api.tavily.com（提取商端点，绝不得真实出网）。
//   ② 面（拦截面）：不止 globalThis.fetch——覆盖 node:net connect / Socket.connect（裸 socket +
//      undici 默认及自定义 connect 的拨号前奏）、node:http/https request/get。dynamic import /
//      new Function 逃逸面由「补丁打在模块导出函数上（同实例，缓存命中）」+ G1 静态源扫
//      （禁 undici / 原始 http import）双重闭合；undici 自定义 {lookup} 仅做解析（不出站），
//      其拨号仍经 node:net（已打补丁）被拦。
//   ③ 自证：import 时断言 fetchAllowed(api.tavily.com)=false 且回环/*.invalid=allow、data:=allow——
//      守卫策略缺陷即 loader 立即失败（G4 子进程红），不得假绿。
// 消息纪律：拦截消息只含 host，零 URL 载荷（CFG-003 口径，不回显查询/凭据）。

const TAVILY_LITERAL = "api.tavily.com"; // 自证字面：本 host 必须恒被拦截

function isIPv4Loopback(dotted) {
  const parts = dotted.split(".");
  if (parts.length !== 4) return false;
  const octets = parts.map((p) => Number(p));
  if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) return false;
  if (octets[0] === 127) return true; // 127/8
  if (octets.every((o) => o === 0)) return true; // 0.0.0.0
  return false;
}

/** 回环族判定（含 v4-mapped/兼容回环变体；入参为已去方括号/尾点的原始 host）。 */
function isLoopbackHost(raw) {
  if (typeof raw !== "string") return false;
  const host = raw.trim().replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (host === "") return false;
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return isIPv4Loopback(host);
  if (host === "::1" || host === "0:0:0:0:0:0:0:1") return true;
  if (host === "::") return true; // 未指定（本机）
  // v4-mapped ::ffff:<v4> / 兼容 ::<v4>（点分十进制尾）
  const v4tail = host.match(/^::(?:ffff:)?(.+)$/);
  if (v4tail) {
    const tail = v4tail[1];
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(tail)) return isIPv4Loopback(tail);
    // 十六进制 v4 尾（7f00:1 = 127.0.0.1 族）：首组 7f（=127）即回环变体
    if (/^7f[0-9a-f]{2}(:[0-9a-f]{1,4}){1,2}$/.test(tail) || /^7f00:1$/.test(tail)) return true;
  }
  return false;
}

/** host 级放行面（TCP 面用）：回环族 + *.invalid（保留域，绝不可解析）。 */
function isAllowedHost(raw) {
  if (typeof raw !== "string") return false;
  const host = raw.trim().replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (host === "") return false;
  if (isLoopbackHost(host)) return true;
  if (host === "invalid" || host.endsWith(".invalid")) return true; // RFC 2606
  return false;
}

/** fetch 级放行面：非 http(s) scheme 无网络面放行；http(s) 须落 host 放行面。 */
function fetchAllowed(input) {
  let u;
  try {
    u = new URL(typeof input === "string" ? input : input?.url ?? String(input));
  } catch {
    return { allow: false, host: "" };
  }
  if (u.protocol && !/^https?:$/.test(u.protocol)) return { allow: true, host: "" };
  const host = (u.hostname || "").replace(/^\[|\]$/g, "").replace(/\.$/, "");
  return { allow: isAllowedHost(host), host };
}

/** 拦截抛错（消息只含 host）。 */
function deny(host) {
  throw new Error(`ORACLE-GUARD: 真实出站被拒 ${host || "<unknown>"}`);
}

// ── 自证：import 时验证守卫策略本身正确（失效即 loader 失败，G4 子进程红）──────────────────
{
  const must = (cond, label) => {
    if (!cond) throw new Error(`ORACLE-GUARD 自证失败：${label}（守卫策略缺陷，拒绝假绿）`);
  };
  must(fetchAllowed(`https://${TAVILY_LITERAL}/x`).allow === false, `${TAVILY_LITERAL} 必须被拦截`);
  must(fetchAllowed("https://10.0.0.1/x").allow === false, "私网 10.0.0.1 必须被拦截");
  must(fetchAllowed("https://example.com/x").allow === false, "公网 example.com 必须被拦截");
  must(fetchAllowed("http://127.0.0.1:9/x").allow === true, "回环 127.0.0.1 必须放行");
  must(fetchAllowed("http://localhost/x").allow === true, "localhost 必须放行");
  must(fetchAllowed("http://api.localhost/x").allow === true, "*.localhost 回环变体必须放行");
  must(fetchAllowed("http://[::1]/x").allow === true, "::1 必须放行");
  must(fetchAllowed("http://[::ffff:127.0.0.1]/x").allow === true, "v4-mapped 回环必须放行");
  must(fetchAllowed("http://a.invalid/x").allow === true, "*.invalid 保留域必须放行（绝不可解析）");
  must(fetchAllowed("data:text/plain,x").allow === true, "非 http scheme 无网络面须放行");
}

// ── 面 ①：globalThis.fetch ──────────────────────────────────────────────────────────────
const realFetch = globalThis.fetch?.bind(globalThis);
if (typeof realFetch === "function") {
  globalThis.fetch = (input, init) => {
    const d = fetchAllowed(input);
    if (!d.allow) deny(d.host);
    return realFetch(input, init);
  };
}

// ── 面 ②：node:net（裸 socket + undici 默认/自定义 connect 的拨号前奏）──────────────────
function extractNetHost(args) {
  const [a, b] = args;
  if (a && typeof a === "object" && !Array.isArray(a)) return a.host ?? a.hostname;
  if (typeof a === "string") return a; // connect(host, port)
  if (typeof a === "number" && typeof b === "string") return b; // connect(port, host)
  return undefined;
}

import("node:net").then((net) => {
  const realConnect = net.connect?.bind(net);
  if (typeof realConnect === "function") {
    net.connect = net.createConnection = function patchedConnect(...args) {
      const host = extractNetHost(args);
      if (host && !isAllowedHost(host)) deny(host);
      return realConnect(...args);
    };
  }
  const proto = net.Socket?.prototype;
  const realSockConnect = proto?.connect?.bind(proto);
  if (proto && typeof realSockConnect === "function") {
    proto.connect = function patchedSockConnect(...args) {
      const host = extractNetHost(args);
      if (host && !isAllowedHost(host)) deny(host);
      return realSockConnect.apply(this, args);
    };
  }
}).catch(() => {
  // node:net 不可用（极罕见）——不阻塞装载；fetch 面仍是主拦截。
});

// ── 面 ③：node:http / node:https request/get ────────────────────────────────────────────
for (const modName of ["node:http", "node:https"]) {
  import(modName).then((mod) => {
    for (const fn of ["request", "get"]) {
      const real = mod[fn]?.bind(mod);
      if (typeof real !== "function") continue;
      mod[fn] = function patchedRequest(url, ...rest) {
        const d = fetchAllowed(url);
        if (!d.allow) deny(d.host);
        return real(url, ...rest);
      };
    }
  }).catch(() => {});
}
