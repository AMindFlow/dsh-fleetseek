// WP87 fetch 接管 — CI 零真实出站全进程守卫（oracle G4；PR #104 gate2 裁决形态）。
// 用法：node --import <本文件> --test <...>
//
// sol-87b 案1 架构裁决（G4 守卫假装有修复）：
//   ① 补丁唯一面 = net.Socket.prototype.connect——所有 TCP 汇聚面（net.connect / http.request /
//      undici 连接器 / new Function 动态代码 / Node 内置 fetch 的 undici 底座）全部经此一层。
//      经 createRequire 取 CJS 内置 net：ESM 与 CJS 共享同一 class 对象，原型补丁双向生效。
//      旧形态 `import("node:net").then(m => { m.connect = … })` 对 frozen ESM namespace 的只读
//      导出赋值 → TypeError 中止回调中段且被 .catch(()=>{}) 静默吞 → 全部底层补丁从未生效
//      （sol 探针实锤：dynamic import undici / new Function / 裸 net.connect 全抵达真实出站）。
//      本文件禁静默吞：装载/补丁/自证任何一步失败直接 throw，--import 进程起不来
//      （守卫失效必须响亮，拒绝假绿）。
//   ② 策略（放行面）：回环族（127/8、::1、0.0.0.0、0.0.0.1、localhost/*.localhost、
//      v4-mapped/兼容回环变体）+ *.invalid（RFC 2606 保留域，绝不可解析 = 无真实连接面）。
//      其余一律抛 ORACLE-GUARD，含字面 api.tavily.com（提取商端点，绝不得真实出网）。
//   ③ 自证（装载即跑，全部进程内静默验证，失败即 loader 红）：
//      a. 10 条 must 清单（策略面，与旧版同构重跑）；
//      b. TCP 汇聚层哨兵自测：补丁后 toString 非原生（含补丁标记）+ 公网 IP 字面拨号必须
//         同步抛拦截错 + 回环拨号必须不误伤（同步不抛）；
//      c. sol 探针同款语义：dynamic import undici → api.tavily.com 字面必拦；new Function
//         动态代码出网必拦；本地监听（127.0.0.1 临时端口）回环放行不误伤。
//   ④ 边界注（lead 裁决 + 本机实证）：
//      a. dns.resolve / UDP 面无 connect 面，不经 Socket.prototype.connect——TCP 汇聚层已封死；
//         DNS 查询本身是独立 UDP 面（不在本守卫拦截范围），如需封该面另行评估。
//      b. 回环 HTTP 代理盲区（NODE_USE_ENV_PROXY=1 / *_PROXY 环境变量指向 127.x 代理）：
//         env 代理感知的 fetch/undici 全局派发器只拨号回环代理地址（白名单放行），真实转发
//         由代理完成——net 层不可见。CI 无代理环境变量（不受影响）；本守卫的探针用显式
//         undici Agent（不读 env 代理）与 new Function+import 直连面验证净语义，不受该盲区污染。
// 消息纪律：拦截消息只含 host，零 URL 载荷（CFG-003 口径，不回显查询/凭据）。
// G4 骨架约束（test/ft-oracle-no-outbound.test.js L89）：挂守卫的子进程输出不得出现
// "ORACLE-GUARD" 串——自证探针一律进程内静默校验，拦截消息永不外抛到 stdout/stderr。

import http from "node:http";
import { createRequire } from "node:module";

const TAVILY_LITERAL = "api.tavily.com"; // 自证字面：本 host 必须恒被拦截

function isIPv4Loopback(dotted) {
  const parts = dotted.split(".");
  if (parts.length !== 4) return false;
  const octets = parts.map((p) => Number(p));
  if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) return false;
  if (octets[0] === 127) return true; // 127/8
  // 未指定地址族：0.0.0.0（本机）与 0.0.0.1（lead 放行清单字面）——均不可路由，无真实出网面。
  if (octets[0] === 0 && octets[1] === 0 && octets[2] === 0 && (octets[3] === 0 || octets[3] === 1)) return true;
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

/** fetch 级放行面（must 清单策略面用）：非 http(s) scheme 无网络面放行；http(s) 须落 host 放行面。 */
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

/** 拦截抛错（消息只含 host，零 URL 载荷；G3 骨架钉此消息形）。 */
function deny(host) {
  throw new Error(`ORACLE-GUARD: 真实出站被拒 ${host || "<unknown>"}`);
}

/** 从 connect 参数提取 host（对象 / (host,port) / (port,host) 三形；Node 26 内部以
 * 归一化参数数组单参传入（[options, listener]，带 normalizedArgs 符号）——递归解包。 */
function extractNetHost(args) {
  const [a, b] = args;
  if (Array.isArray(a) && args.length === 1) return extractNetHost(a);
  if (a && typeof a === "object" && !Array.isArray(a)) return a.host ?? a.hostname;
  if (typeof a === "string") return a; // connect(host, port)
  if (typeof a === "number" && typeof b === "string") return b; // connect(port, host)
  return undefined;
}

// ── 自证 a：10 条 must 清单（策略面；失败 → loader 红，拒绝假绿）──────────────────────
{
  const must = (cond, label) => {
    if (!cond) throw new Error(`fetch-offline-guard 自证失败：${label}（守卫策略缺陷，拒绝假绿）`);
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

// ── TCP 汇聚单层补丁：net.Socket.prototype.connect（同步装载，禁静默吞）────────────────
// ESM/CJS 共享同一 class 对象：createRequire 取 CJS 内置 net，原型补丁对 ESM dynamic import、
// CJS require、Node 内置 fetch（undici 底座）、new Function 动态代码全生效。
const requireGuard = createRequire(import.meta.url);
let net;
try {
  net = requireGuard("node:net");
} catch (err) {
  throw new Error(`fetch-offline-guard 装载失败：node:net 不可用（${err?.message ?? err}）——守卫必须响亮，拒绝假绿`);
}
const sockProto = net?.Socket?.prototype;
if (!sockProto || typeof sockProto.connect !== "function") {
  throw new Error("fetch-offline-guard 装载失败：net.Socket.prototype.connect 缺失——守卫无法生效，拒绝假绿");
}
const realSockConnect = sockProto.connect;
sockProto.connect = function oracleGuardConnect(...args) {
  // 补丁标记串（自证 b 用 toString 判定非原生）；与 G4 grep 的连字符形不同，且永不外抛。
  const host = extractNetHost(args); // ORACLE_GUARD_PATCHED 标记
  if (typeof host === "string" && host !== "" && !isAllowedHost(host)) deny(host);
  return realSockConnect.apply(this, args);
};

// ── 自证 b：补丁生效哨兵自测（进程内静默；失败 → loader 红）──────────────────────────
{
  if (!sockProto.connect.toString().includes("ORACLE_GUARD_PATCHED")) {
    throw new Error("fetch-offline-guard 哨兵自测失败：Socket.prototype.connect 非补丁函数（补丁未生效）");
  }
  // 公网 IP 字面（9.9.9.9，无 DNS 依赖）拨号必须同步抛拦截错——零真实 I/O。
  {
    const s = new net.Socket();
    let threw = null;
    try {
      s.connect({ host: "9.9.9.9", port: 53 });
    } catch (err) {
      threw = err;
    }
    s.destroy();
    if (!(threw instanceof Error) || !String(threw.message).includes("ORACLE-GUARD")) {
      throw new Error("fetch-offline-guard 哨兵自测失败：公网 IP 字面拨号未被同步拦截（补丁失效）");
    }
  }
  // 回环拨号必须不误伤（同步不抛；ECONNREFUSED 为异步事件，不在此断言）。
  {
    const s = new net.Socket();
    let threw = null;
    try {
      s.connect({ host: "127.0.0.1", port: 1 });
    } catch (err) {
      threw = err;
    }
    s.destroy();
    if (threw !== null) {
      throw new Error("fetch-offline-guard 哨兵自测失败：回环拨号被误伤（白名单失效）");
    }
  }
}

// ── 自证 c：sol 探针同款语义（装载即跑，静默；失败 → loader 红）─────────────────────
// 拦截判定：错误链（err.cause 递归）含 "ORACLE-GUARD" 串 = 守卫拦截；或 DNS 失败码
//（ENOTFOUND/EAI_AGAIN，无 DNS 环境——连接前已被解析层挡下，同样零出站）。其余结局（成功/
// 其他码）= 探针失败 → loader 红。
const DNS_FAIL_CODES = new Set(["ENOTFOUND", "EAI_AGAIN", "EAI_FAIL"]);
function probeDenied(err) {
  const seen = new Set();
  let cur = err;
  while (cur && typeof cur === "object" && !seen.has(cur)) {
    seen.add(cur);
    if (String(cur.message ?? "").includes("ORACLE-GUARD")) return true;
    if (DNS_FAIL_CODES.has(cur.code)) return true;
    cur = cur.cause;
  }
  return false;
}
await (async () => {
  // 探针 1：dynamic import undici → api.tavily.com 字面必拦（sol 探针面①）。显式 Agent：
  // 不读 env 代理（本机 NODE_USE_ENV_PROXY=1 时全局派发器会走回环代理转发——net 层盲区，
  // 见头部边界注 b）；CI 无 env 代理，两种环境下净语义一致。
  try {
    const undici = await import("undici");
    const probeAgent = new undici.Agent();
    try {
      await undici.request("https://api.tavily.com/probe", { dispatcher: probeAgent });
      throw new Error("fetch-offline-guard 探针失败：undici 出网未被拦截");
    } catch (err) {
      if (!probeDenied(err)) {
        throw new Error(`fetch-offline-guard 探针失败：undici 出网未达守卫拦截面（code=${err?.code ?? "?"}）`);
      }
    } finally {
      await probeAgent.close();
    }
  } catch (err) {
    // undici 装载失败仅当依赖缺失（package.json 直接依赖，不应发生）；探针自身失败直接上抛。
    if (String(err?.message ?? "").startsWith("fetch-offline-guard")) throw err;
    throw new Error(`fetch-offline-guard 探针失败：undici 不可用（${err?.message ?? err}）`);
  }
  // 探针 2：new Function 动态代码出网必拦（sol 探针面②——绕过静态 import 的逃逸面）。
  // 动态 import('node:net') 取同一 class（ESM/CJS 共享原型），直连拨号面不经 env 代理。
  try {
    const getNet = new Function("return import('node:net')");
    const netDyn = await getNet();
    try {
      netDyn.connect({ host: "api.tavily.com", port: 443 });
      throw new Error("fetch-offline-guard 探针失败：new Function 出网未被拦截");
    } catch (err) {
      if (!String(err?.message ?? "").includes("ORACLE-GUARD")) {
        throw new Error(`fetch-offline-guard 探针失败：new Function 出网未达守卫拦截面（code=${err?.code ?? "?"}）`);
      }
    }
  } catch (err) {
    if (String(err?.message ?? "").startsWith("fetch-offline-guard")) throw err;
    throw err;
  }
  // 探针 3：本地监听放行不误伤（127.0.0.1 临时端口回环全通，129 全量不误伤的同形最小验证）。
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("guard-probe-ok");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  try {
    const res = await globalThis.fetch(`http://127.0.0.1:${port}/probe`);
    const body = await res.text();
    if (res.status !== 200 || body !== "guard-probe-ok") {
      throw new Error("fetch-offline-guard 探针失败：回环监听未被放行");
    }
  } finally {
    // 内置 fetch 默认 keep-alive 池化连接——强制关闭活跃连接，防 close 挂死（loader 永不完）。
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
})();
