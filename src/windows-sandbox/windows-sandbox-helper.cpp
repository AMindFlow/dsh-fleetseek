// WP-D1 (#335 / Refs #153) — Windows AppContainer PAC worker 原生 launcher helper（生产版）。
//
// 由演化基线：scripts/spike/windows-wp-d0/launcher.cpp（WP-D0 #357 阶段 0 探针，687 行）。
// 生产差异（WP-D-335-PLAN.md §D2/§D3 绑定契约）：
//   - 配置不再走 argv/落盘，改 env FLEETSEEK_WPD_CONFIG = base64(UTF-8 JSON)：
//       {"mode":"launch"|"wait","exe":"<绝对路径>","argv":[...],"profileName":"fsk<unixMs>r<rand>","timeoutMs":<仅 wait>,
//        "deliveryMarker":<可选，launch 模式交付门标记文件绝对路径——#335 交付门，见下>}
//   - stdout 零字节（stdout 是 worker 协议流，helper 一个字节都不写）；控制面全在 stderr，
//     最后一条必须是单行 JSON ack（诊断行前缀 [windows-sandbox-helper]，非 JSON，JS 只认 JSON 行）。
//     launch 模式另含一条 pre-resume note 行（Refs #372，CreateProcessW 成功后、AssignProcessToJobObject
//     之前写出，此刻 worker 仍挂起）：{"preResume":true,"mode":"launch","pid":<worker PID>,"helper":"<版本>"}
//     ——非 ack（无 ok/sid 字段，成功/失败 ack 字节形态零改动），供父侧 shim 在 helper 无 ack 终态时
//     直接 TerminateProcess 挂起 worker；契约与位置硬约束见 notePreResume 调用点注释。wait 模式不写。
//   - Job 句柄 DuplicateHandle 置 inheritable 并放入 PROC_THREAD_ATTRIBUTE_HANDLE_LIST
//     （handle list = [stdin, stdout, stderr, job]）→ worker 成为 Job 句柄最后持有者：
//     worker 退出 → 句柄随进程销毁 → Job 即散（防任何残留）；KILL_ON_JOB_CLOSE 为兜底。
//   - helper launch 模式为 launch-and-delivery-gated-exit（#335 交付门，精化自「写 ack 即退」）：
//     写 ack 后等待父侧「请求帧全部推入内核管道」交付标记（5ms 轮询、3s 上限），见标记删标记
//     再退；无 deliveryMarker 配置保持旧行为（ack 后即退）。动机与判据见 awaitDeliveryMarker 注释。
//     wait 模式只用于能力探针与测试。
//
// 红线（不得为过验收放宽）：
//   - 零 capability、零 restricted SID（SECURITY_CAPABILITIES 仅 AppContainerSid）。
//   - 无包装壳：child.pid 语义由父侧 shim 对齐 worker PID；helper 不转发任何运行期字节
//     （stdio 句柄直通 worker，helper 不在字节路径）、无可交互循环、交付门驻留有界 ≤3s。
//   - 句柄白名单：worker 只继承 [stdin, stdout, stderr, job] 四个句柄（PROC_THREAD_ATTRIBUTE_HANDLE_LIST）。
//   - Job 句柄归属 worker：helper 在 CreateProcessW 后释放自己的 job 副本，launch ack 后关闭自身 job 句柄。
//   - Job flags = 0x00002008（JOB_OBJECT_LIMIT_ACTIVE_PROCESS|JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE）、
//     ActiveProcessLimit=1、绝不设任何内存限制（PROCESS_MEMORY/JOB_MEMORY 保持 0）。
//   - worker env 一律 lpEnvironment=NULL（继承宿主环境）；hDirectory 不设（继承 helper 当前目录）。
//
// 用法：
//   helper                       生产 spawn 形态（宿主 JS spawn，不带 argv）；配置经 env。
//   helper --version             独立诊断模式：仅当 argv[1]=="--version" 时向 stdout 打印 1.0.0
//                                并 exit 0（这是唯一允许写 stdout 的路径）。
//   其他 argv（如 PLAN §D3 的 versionTag）一律忽略——helper 只认 env 配置。
//
// 退出码：0=成功（wait 模式映射 worker 退出码，见 mapWorkerExitCode）；1=任何失败（先写失败 ack）。
// 失败 ack stage 枚举：config|profile|job|create|assign|resume|timeout（见 README 映射表）。
//
// 构建：scripts/build-windows-helper.ps1（MSVC x64，/MT 静态链接，/Brepro 决定论重建）。
// 供应链：预编译产物随包入库（helper-win32-x64.exe + SHA256SUMS，由 CI 产物回提），
//         CI 从本源码重建并逐字节/逐 sha256 校验（同 Linux 选项 A）。

#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#endif
#ifndef WINVER
#define WINVER 0x0A00
#endif
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <userenv.h>   // CreateAppContainerProfile / DeleteAppContainerProfile
// 注意：此 API 族为单宽字符入口（文档签名 PCWSTR，无 A/W 宏对）——userenv.h 不导出
// CreateAppContainerProfileW/DeleteAppContainerProfileW 标识符（显式 W 后缀会 C3861，
// CI run 50338716939 实证）；无后缀调用即宽字符版（UNICODE 已定义）。
#include <sddl.h>      // ConvertSidToStringSidW
// 注：FreeSid 声明于 securitybaseapi.h（经 windows.h 已包含），库为 advapi32.lib。
// CreateAppContainerProfile 返回的 SID 须用 FreeSid 释放（官方文档口径）。

#include <string>
#include <vector>
#include <memory>
#include <utility>
#include <cstdio>
#include <cstdint>
#include <cwchar>

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

static const char kVersionA[] = "1.0.0";            // ack 与 --version 用的版本号（ASCII）
// --version 输出行必须与 kVersionA 保持一致（单一事实来源：改版本时两处同改）。

// 配置 JSON 解码后的字节上限。Windows 单个环境变量值上限 32767 字符
// （GetEnvironmentVariableW 文档），base64 膨胀 4/3，24 KiB 解码上限与之自洽，
// 兼作路径上的 DoS 防御。
static const size_t kMaxConfigBytes = 24 * 1024;

// stale profile 清理窗口：名字时间戳早于 1 小时才算 stale。
static const __int64 kStaleAgeMs = 3600000LL;

// wait 模式 timeoutMs 的防御上限（契约用法为 2000 ms；helper 不接受 >1 小时的等待）。
static const long long kMaxTimeoutMs = 3600000LL;

// 递归删除 stale 目录的深度上限（防御性；AC 目录树实际极浅）。
static const int kMaxRemoveDepth = 32;

// ---------------------------------------------------------------------------
// 基础工具（与 spike launcher.cpp 对等实现，保持同风格）
// ---------------------------------------------------------------------------

// 宽字符 → UTF-8。空串安全；转换失败返回空串（诊断用途可接受）。
static std::string toUtf8(const std::wstring& w) {
  if (w.empty()) return std::string();
  int n = WideCharToMultiByte(CP_UTF8, 0, w.data(), (int)w.size(), nullptr, 0, nullptr, nullptr);
  if (n <= 0) return std::string();
  std::string s((size_t)n, '\0');
  WideCharToMultiByte(CP_UTF8, 0, w.data(), (int)w.size(), &s[0], n, nullptr, nullptr);
  return s;
}

// JSON 字符串转义（spike jsonEsc 同款）：引号/反斜杠/控制字符 → \uXXXX，其余原样（UTF-8 字节直通）。
static std::string jsonEsc(const std::string& s) {
  std::string o;
  o.reserve(s.size() + 8);
  for (unsigned char c : s) {
    switch (c) {
      case '"': o += "\\\""; break;
      case '\\': o += "\\\\"; break;
      case '\n': o += "\\n"; break;
      case '\r': o += "\\r"; break;
      case '\t': o += "\\t"; break;
      default:
        if (c < 0x20) {
          char b[8];
          snprintf(b, sizeof(b), "\\u%04x", (unsigned)c);
          o += b;
        } else {
          o += (char)c;
        }
    }
  }
  return o;
}

// CreateProcessW 命令行参数引用（spike quoteArg 同款，Windows CommandLineToArgvW 规则）。
static std::wstring quoteArg(const std::wstring& arg) {
  if (arg.empty()) return L"\"\"";
  bool need = arg.find_first_of(L" \t\n\v\"") != std::wstring::npos;
  if (!need) return arg;
  std::wstring out = L"\"";
  size_t bs = 0;
  for (wchar_t c : arg) {
    if (c == L'\\') { bs++; }
    else if (c == L'"') { out.append(bs * 2 + 1, L'\\'); out.push_back(L'"'); bs = 0; }
    else { out.append(bs, L'\\'); bs = 0; out.push_back(c); }
  }
  out.append(bs * 2, L'\\');
  out.push_back(L'"');
  return out;
}

// SID → "S-1-15-2-..." 字符串（ConvertSidToStringSidW，LocalFree 释放）。失败返回空串。
static std::wstring sidToStringW(PSID sid) {
  LPWSTR tmp = nullptr;
  std::wstring out;
  if (sid && ConvertSidToStringSidW(sid, &tmp)) {
    out = tmp;
    LocalFree(tmp);
  }
  return out;
}

// 读环境变量（宽字符）。未设置或超长（>= 缓冲）返回空串。
static std::wstring getEnvW(const wchar_t* name) {
  wchar_t buf[32768];
  DWORD n = GetEnvironmentVariableW(name, buf, 32768);
  if (n == 0 || n >= 32768) return std::wstring();
  return std::wstring(buf, n);
}

// 当前 Unix 毫秒（FILETIME 1601 纪元换算）。stale 清理用。
static __int64 nowUnixMs() {
  FILETIME ft;
  GetSystemTimeAsFileTime(&ft);
  __int64 t = ((__int64)ft.dwHighDateTime << 32) | (unsigned long)ft.dwLowDateTime; // 100ns since 1601
  t -= 116444736000000000LL; // 1601-01-01 → 1970-01-01 的 100ns 间隔数
  return t / 10000LL;
}

// DWORD → 十进制字符串（ack 数字字段用）。
static std::string u32Str(unsigned long v) {
  char b[16];
  snprintf(b, sizeof(b), "%lu", v);
  return std::string(b);
}

// worker 退出码 DWORD → helper 自身退出码（0/1 映射；WH-W2 契约见
// test/windows-helper-335.test.js：worker exit 0 → helper 0，worker 非 0 → helper 1）：
//   不再用低字节保留——worker exit 256/512/… 经 &0xFF 得 0 会使 helper 误 exit 0，
//   D5 探针「exit 0 即通过」会把失败 worker 判为成功（假阳性，一并消除）。
//   真机 WH-W2 红根因：worker process.exit(3) 时 helper 必须 exit 1（映射），而非透传 3。
//   ack 的 exitCode 字段仍为真值透传（ackWaitOk 调用点不受影响，测试断言 exitCode===3 成立）。
static UINT mapWorkerExitCode(DWORD code) {
  return code == 0 ? 0 : 1;
}

// ---------------------------------------------------------------------------
// base64 解码（严格＋规范形式：仅 [A-Za-z0-9+/=]，'=' 只允许在末组且为 1 或 2 个，
// 末组未用低位必须为 0——拒绝非规范编码；JS Buffer.toString('base64') 输出恒满足）
// ---------------------------------------------------------------------------

static int b64val(char c) {
  if (c >= 'A' && c <= 'Z') return c - 'A';
  if (c >= 'a' && c <= 'z') return c - 'a' + 26;
  if (c >= '0' && c <= '9') return c - '0' + 52;
  if (c == '+') return 62;
  if (c == '/') return 63;
  return -1;
}

static bool base64Decode(const std::string& in, std::string& out) {
  out.clear();
  size_t len = in.size();
  if (len == 0) return true;          // 空输入 → 空输出（调用方随后按空配置拒绝）
  if (len % 4 != 0) return false;     // base64 组对齐
  for (size_t i = 0; i < len; i += 4) {
    int v[4] = {0, 0, 0, 0};
    int eq = 0;
    for (int j = 0; j < 4; j++) {
      char c = in[i + (size_t)j];
      if (c == '=') {
        eq++;
      } else {
        int d = b64val(c);
        if (d < 0) return false;      // 非法字符（含空白/换行）一律拒绝
        v[j] = d;
      }
    }
    if (eq == 0) {
      out.push_back((char)((v[0] << 2) | (v[1] >> 4)));
      out.push_back((char)(((v[1] & 0x0F) << 4) | (v[2] >> 2)));
      out.push_back((char)(((v[2] & 0x03) << 6) | v[3]));
    } else {
      if (i + 4 != len) return false; // '=' 只允许出现在最后一组
      if (eq == 1) {
        // 规范形式 "XYZ="：'=' 必须在末位；v[2] 低 2 位必须为 0
        if (in[i + 3] != '=') return false;
        if ((v[2] & 0x03) != 0) return false;
        out.push_back((char)((v[0] << 2) | (v[1] >> 4)));
        out.push_back((char)(((v[1] & 0x0F) << 4) | (v[2] >> 2)));
      } else if (eq == 2) {
        // 规范形式 "XY=="：'=' 必须在末两位；v[1] 低 4 位必须为 0
        if (in[i + 2] != '=' || in[i + 3] != '=') return false;
        if ((v[1] & 0x0F) != 0) return false;
        out.push_back((char)((v[0] << 2) | (v[1] >> 4)));
      } else {
        return false;                 // "===x"/"====" 等非法填充
      }
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// 最小 JSON 解析器（递归下降；输入为已验证 UTF-8 转出的宽字符串；
// 深度上限 16；字符串转义含 \uXXXX 与代理对（UTF-16 双 wchar_t 表示）；
// 数字按 JSON 语法校验并保留原 token；对象重复键后见覆盖前见（与 JSON.parse 一致）。
// 仅用于解析已知小型配置，不求通用性/性能。）
// ---------------------------------------------------------------------------

struct JValue {
  enum Type { T_NULL, T_BOOL, T_NUMBER, T_STRING, T_ARRAY, T_OBJECT };
  Type type = T_NULL;
  bool boolean = false;
  std::wstring number;  // 原始数字 token（提取时再做整数/范围校验）
  std::wstring str;
  // 用 shared_ptr 承载子节点：JValue 自引用安全（C++11 起 shared_ptr 支持不完整类型）。
  std::vector<std::shared_ptr<JValue>> items;                          // T_ARRAY 元素
  std::vector<std::pair<std::wstring, std::shared_ptr<JValue>>> members; // T_OBJECT 键值（保序）
};

class JsonParser {
public:
  explicit JsonParser(const std::wstring& text) : t_(text) {}

  bool parse(std::shared_ptr<JValue>& out, std::wstring& err) {
    if (!parseValue(out, 0, err)) return false;
    skipWs();
    if (pos_ != t_.size()) { err = L"trailing characters after top-level value"; return false; }
    return true;
  }

private:
  static const size_t kMaxDepth = 16;

  const std::wstring& t_;
  size_t pos_ = 0;

  bool eof() const { return pos_ >= t_.size(); }
  wchar_t cur() const { return t_[pos_]; }

  void skipWs() {
    while (!eof()) {
      wchar_t c = cur();
      if (c == L' ' || c == L'\t' || c == L'\n' || c == L'\r') pos_++;
      else break;
    }
  }

  bool literal(const wchar_t* lit, std::wstring& err) {
    size_t n = 0;
    while (lit[n]) n++;
    if (t_.compare(pos_, n, lit) != 0) { err = L"invalid literal"; return false; }
    pos_ += n;
    return true;
  }

  bool parseValue(std::shared_ptr<JValue>& out, size_t depth, std::wstring& err) {
    if (depth > kMaxDepth) { err = L"nesting too deep"; return false; }
    if (eof()) { err = L"unexpected end of input"; return false; }
    wchar_t c = cur();
    if (c == L'{') return parseObject(out, depth, err);
    if (c == L'[') return parseArray(out, depth, err);
    if (c == L'"') {
      std::shared_ptr<JValue> v(new JValue());
      v->type = JValue::T_STRING;
      if (!parseString(v->str, err)) return false;
      out = v;
      return true;
    }
    if (c == L't') {
      std::wstring e;
      if (!literal(L"true", e)) { err = e; return false; }
      std::shared_ptr<JValue> v(new JValue());
      v->type = JValue::T_BOOL;
      v->boolean = true;
      out = v;
      return true;
    }
    if (c == L'f') {
      std::wstring e;
      if (!literal(L"false", e)) { err = e; return false; }
      std::shared_ptr<JValue> v(new JValue());
      v->type = JValue::T_BOOL;
      v->boolean = false;
      out = v;
      return true;
    }
    if (c == L'n') {
      std::wstring e;
      if (!literal(L"null", e)) { err = e; return false; }
      std::shared_ptr<JValue> v(new JValue());
      v->type = JValue::T_NULL;
      out = v;
      return true;
    }
    if (c == L'-' || (c >= L'0' && c <= L'9')) return parseNumber(out, err);
    err = L"unexpected character";
    return false;
  }

  // JSON 数字语法：-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?
  bool parseNumber(std::shared_ptr<JValue>& out, std::wstring& err) {
    size_t start = pos_;
    if (!eof() && cur() == L'-') pos_++;
    if (eof()) { err = L"invalid number"; return false; }
    if (cur() == L'0') {
      pos_++;
    } else if (cur() >= L'1' && cur() <= L'9') {
      while (!eof() && cur() >= L'0' && cur() <= L'9') pos_++;
    } else {
      err = L"invalid number";
      return false;
    }
    if (!eof() && cur() == L'.') {
      pos_++;
      if (eof() || cur() < L'0' || cur() > L'9') { err = L"invalid number fraction"; return false; }
      while (!eof() && cur() >= L'0' && cur() <= L'9') pos_++;
    }
    if (!eof() && (cur() == L'e' || cur() == L'E')) {
      pos_++;
      if (!eof() && (cur() == L'+' || cur() == L'-')) pos_++;
      if (eof() || cur() < L'0' || cur() > L'9') { err = L"invalid number exponent"; return false; }
      while (!eof() && cur() >= L'0' && cur() <= L'9') pos_++;
    }
    std::shared_ptr<JValue> v(new JValue());
    v->type = JValue::T_NUMBER;
    v->number = t_.substr(start, pos_ - start);
    out = v;
    return true;
  }

  bool parseString(std::wstring& out, std::wstring& err) {
    if (eof() || cur() != L'"') { err = L"expected string"; return false; }
    pos_++;
    std::wstring s;
    for (;;) {
      if (eof()) { err = L"unterminated string"; return false; }
      wchar_t c = cur();
      if (c == L'"') { pos_++; out = s; return true; }
      if (c == L'\\') {
        pos_++;
        if (eof()) { err = L"unterminated escape"; return false; }
        wchar_t e = cur();
        pos_++;
        switch (e) {
          case L'"': s.push_back(L'"'); break;
          case L'\\': s.push_back(L'\\'); break;
          case L'/': s.push_back(L'/'); break;
          case L'b': s.push_back(L'\b'); break;
          case L'f': s.push_back(L'\f'); break;
          case L'n': s.push_back(L'\n'); break;
          case L'r': s.push_back(L'\r'); break;
          case L't': s.push_back(L'\t'); break;
          case L'u': {
            int hi = 0;
            if (!parseHex4(hi, err)) return false;
            if (hi >= 0xD800 && hi <= 0xDBFF) {
              // 高代理：必须后随 \uDC00-\uDFFF 低代理（组合为一个 UTF-16 代理对）
              if (eof() || cur() != L'\\' || pos_ + 1 >= t_.size() || t_[pos_ + 1] != L'u') {
                err = L"lone high surrogate";
                return false;
              }
              pos_ += 2; // 跳过 "\u"
              int lo = 0;
              if (!parseHex4(lo, err)) return false;
              if (lo < 0xDC00 || lo > 0xDFFF) { err = L"invalid low surrogate"; return false; }
              s.push_back((wchar_t)hi);
              s.push_back((wchar_t)lo);
            } else if (hi >= 0xDC00 && hi <= 0xDFFF) {
              err = L"lone low surrogate";
              return false;
            } else {
              s.push_back((wchar_t)hi);
            }
            break;
          }
          default:
            err = L"invalid escape";
            return false;
        }
        continue;
      }
      // #335 WS-W2：判完整 wchar_t，不得截断低 8 位——原 (unsigned char)c 会把低字节 <0x20 的
      // 非 ASCII 字符（真逃逸码中文注释，如 包 U+5305 低字节 0x05、有 U+6709 低字节 0x09、（ U+FF08
      // 低字节 0x08）误判为「control character」。JSON.stringify 对非 ASCII 原样输出 UTF-8（合法
      // JSON），utf8StrictToWide 本就为 UTF-8 设计，helper 必须接受；此处仍拒绝裸控制字符 0x00-0x1F
      // （语义不变，非放宽）。win32 wchar_t 为 unsigned short（0x0000-0xFFFF），c<0x20 恰为控制符区。
      if (c < 0x20) { err = L"control character in string"; return false; }
      s.push_back(c);
      pos_++;
    }
  }

  bool parseHex4(int& out, std::wstring& err) {
    if (pos_ + 4 > t_.size()) { err = L"short \\u escape"; return false; }
    int v = 0;
    for (int i = 0; i < 4; i++) {
      wchar_t c = t_[pos_ + (size_t)i];
      int d;
      if (c >= L'0' && c <= L'9') d = c - L'0';
      else if (c >= L'a' && c <= L'f') d = c - L'a' + 10;
      else if (c >= L'A' && c <= L'F') d = c - L'A' + 10;
      else { err = L"invalid \\u escape"; return false; }
      v = v * 16 + d;
    }
    pos_ += 4;
    out = v;
    return true;
  }

  bool parseArray(std::shared_ptr<JValue>& out, size_t depth, std::wstring& err) {
    pos_++; // '['
    std::shared_ptr<JValue> v(new JValue());
    v->type = JValue::T_ARRAY;
    skipWs();
    if (!eof() && cur() == L']') { pos_++; out = v; return true; }
    for (;;) {
      skipWs();
      std::shared_ptr<JValue> item;
      if (!parseValue(item, depth + 1, err)) return false;
      v->items.push_back(item);
      skipWs();
      if (eof()) { err = L"unterminated array"; return false; }
      if (cur() == L',') { pos_++; continue; }
      if (cur() == L']') { pos_++; break; }
      err = L"expected ',' or ']'";
      return false;
    }
    out = v;
    return true;
  }

  bool parseObject(std::shared_ptr<JValue>& out, size_t depth, std::wstring& err) {
    pos_++; // '{'
    std::shared_ptr<JValue> v(new JValue());
    v->type = JValue::T_OBJECT;
    skipWs();
    if (!eof() && cur() == L'}') { pos_++; out = v; return true; }
    for (;;) {
      skipWs();
      std::wstring key;
      if (!parseString(key, err)) return false;
      skipWs();
      if (eof() || cur() != L':') { err = L"expected ':'"; return false; }
      pos_++;
      skipWs();
      std::shared_ptr<JValue> val;
      if (!parseValue(val, depth + 1, err)) return false;
      // 重复键：覆盖旧值（后见为准，与 JSON.parse 语义一致）
      bool replaced = false;
      for (auto& kv : v->members) {
        if (kv.first == key) { kv.second = val; replaced = true; break; }
      }
      if (!replaced) v->members.push_back(std::make_pair(key, val));
      skipWs();
      if (eof()) { err = L"unterminated object"; return false; }
      if (cur() == L',') { pos_++; continue; }
      if (cur() == L'}') { pos_++; break; }
      err = L"expected ',' or '}'";
      return false;
    }
    out = v;
    return true;
  }
};

// 对象成员查找（后见覆盖语义：倒序扫描取第一个命中）。
// 按值返回 shared_ptr（未找到＝空）：调用方以 shared_ptr 值持有，成员访问经
// shared_ptr::operator-> 合法。修复「指向 shared_ptr 的指针被 v->member 访问」
// 的 C2039 类错误（CI run 50338716939）。members 向量在解析完成后不再变更，
// 复制 shared_ptr（引用计数 +1）安全，指向的 JValue 不变——查找语义零变化。
static std::shared_ptr<JValue> jsonFind(const std::shared_ptr<JValue>& obj, const std::wstring& key) {
  if (!obj || obj->type != JValue::T_OBJECT) return std::shared_ptr<JValue>();
  for (auto it = obj->members.rbegin(); it != obj->members.rend(); ++it) {
    if (it->first == key) return it->second;
  }
  return std::shared_ptr<JValue>();
}

// ---------------------------------------------------------------------------
// 配置：env FLEETSEEK_WPD_CONFIG = base64(UTF-8 JSON) → 解析 → 校验
// ---------------------------------------------------------------------------

struct WpdConfig {
  std::wstring mode;                  // L"launch" | L"wait"
  std::wstring exe;                   // 绝对路径
  std::vector<std::wstring> argv;     // worker 参数（不含 argv[0]；命令行首 token 为 exe）
  std::wstring profileName;           // fsk<unixMs>r<rand>（OS 约束：≤64 字符且仅 [-\_. A-Za-z0-9]）
  long long timeoutMs = 0;            // 仅 wait 模式；1..3600000
  // #335 交付门（launch-and-delivery-gated-exit）：父侧「请求帧全部推入内核管道」标记文件
  // 绝对路径。可选：缺省/空＝旧行为（ack 后即退，向后兼容旧父侧）；非空＝launch 模式
  // ack 后进入有界交付门（见 awaitDeliveryMarker）。wait 模式忽略。
  std::wstring deliveryMarker;
};

// UTF-8（严格，拒绝非法序列与内嵌 NUL）→ 宽字符串。
static bool utf8StrictToWide(const std::string& utf8, std::wstring& out) {
  out.clear();
  if (utf8.empty()) return true; // 空输入由调用方按“空配置”拒绝
  for (unsigned char c : utf8) {
    if (c == 0) return false;    // 内嵌 NUL：Win32 字符串边界隐患，直接拒绝
  }
  int n = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, utf8.data(), (int)utf8.size(), nullptr, 0);
  if (n <= 0) return false;      // 非法 UTF-8
  out.resize((size_t)n);
  n = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, utf8.data(), (int)utf8.size(), &out[0], n);
  if (n <= 0) return false;
  out.resize((size_t)n);
  return true;
}

// 字符串字段不得含 NUL（JSON 可经 \u0000 编码出 NUL；Win32 API 以 NUL 截断，必须拒绝）。
static bool hasNul(const std::wstring& s) { return s.find(L'\0') != std::wstring::npos; }

// 绝对路径判定：盘符根（X:\ 或 X:/）或 UNC（\\server\share）。
static bool isAbsolutePathW(const std::wstring& s) {
  if (s.size() >= 3) {
    wchar_t c0 = s[0], c1 = s[1], c2 = s[2];
    if (((c0 >= L'A' && c0 <= L'Z') || (c0 >= L'a' && c0 <= L'z')) &&
        c1 == L':' && (c2 == L'\\' || c2 == L'/')) {
      return true;
    }
  }
  return s.size() >= 2 && s[0] == L'\\' && s[1] == L'\\';
}

// profileName 校验：与 CreateAppContainerProfile 的 OS 约束一致
// （≤64 字符、仅 [-\_. A-Za-z0-9]；文档正则 "[-\_. A-Za-z0-9]+"），尽早落 stage=config
// 而不是让 OS 回 E_INVALIDARG 落 stage=profile。
// 在 OS 字符类基础上额外拒绝路径分隔符 '\' 与 '/'（比 OS 更严）：名字会用作
// %LOCALAPPDATA%\Packages 下的目录名，拒绝分隔符防路径逃逸（stale 清理的路径拼装亦受益）。
static bool validProfileNameW(const std::wstring& s) {
  if (s.empty() || s.size() > 64) return false;
  for (wchar_t c : s) {
    bool ok = (c >= L'A' && c <= L'Z') || (c >= L'a' && c <= L'z') || (c >= L'0' && c <= L'9') ||
              c == L'-' || c == L'_' || c == L'.' || c == L' ';
    if (!ok) return false;
  }
  return true;
}

// 从已解析的 JSON 树提取并校验配置。失败时 err 为可读诊断（ASCII/UTF-8 安全）。
static bool extractConfig(const std::shared_ptr<JValue>& root, WpdConfig& out, std::wstring& err) {
  if (!root || root->type != JValue::T_OBJECT) { err = L"config root must be a JSON object"; return false; }

  std::shared_ptr<JValue> v; // shared_ptr 值（未找到＝空）；v->member 经 operator-> 合法

  v = jsonFind(root, L"mode");
  if (!v || v->type != JValue::T_STRING) { err = L"config: missing or non-string 'mode'"; return false; }
  if (v->str != L"launch" && v->str != L"wait") { err = L"config: 'mode' must be 'launch' or 'wait'"; return false; }
  out.mode = v->str;

  v = jsonFind(root, L"exe");
  if (!v || v->type != JValue::T_STRING) { err = L"config: missing or non-string 'exe'"; return false; }
  if (v->str.empty() || hasNul(v->str)) { err = L"config: 'exe' must be a non-empty string without NUL"; return false; }
  if (!isAbsolutePathW(v->str)) { err = L"config: 'exe' must be an absolute path"; return false; }
  out.exe = v->str;

  v = jsonFind(root, L"argv");
  if (!v || v->type != JValue::T_ARRAY) { err = L"config: missing or non-array 'argv'"; return false; }
  out.argv.clear();
  out.argv.reserve(v->items.size());
  for (const auto& item : v->items) {
    if (!item || item->type != JValue::T_STRING) { err = L"config: 'argv' must contain only strings"; return false; }
    if (hasNul(item->str)) { err = L"config: 'argv' strings must not contain NUL"; return false; }
    out.argv.push_back(item->str);
  }

  v = jsonFind(root, L"profileName");
  if (!v || v->type != JValue::T_STRING) { err = L"config: missing or non-string 'profileName'"; return false; }
  if (!validProfileNameW(v->str)) {
    err = L"config: 'profileName' must be 1..64 chars of [-_. A-Za-z0-9] (CreateAppContainerProfile constraint)";
    return false;
  }
  out.profileName = v->str;

  // deliveryMarker（可选；#335 交付门）：存在即严格校验（非字符串/NUL/相对路径一律 stage=config
  // 拒绝，与其余路径字段同口径）；缺省或空串＝未启用交付门（旧行为）。
  v = jsonFind(root, L"deliveryMarker");
  out.deliveryMarker.clear();
  if (v && v->type != JValue::T_NULL) {
    if (v->type != JValue::T_STRING) { err = L"config: 'deliveryMarker' must be a string"; return false; }
    if (hasNul(v->str)) { err = L"config: 'deliveryMarker' must not contain NUL"; return false; }
    if (!v->str.empty() && !isAbsolutePathW(v->str)) {
      err = L"config: 'deliveryMarker' must be an absolute path";
      return false;
    }
    out.deliveryMarker = v->str;
  }

  if (out.mode == L"wait") {
    v = jsonFind(root, L"timeoutMs");
    if (!v || v->type != JValue::T_NUMBER) { err = L"config: wait mode requires numeric 'timeoutMs'"; return false; }
    // 整数形式校验（JSON 数字语法已由解析器保证；这里要求纯整数 token：无 '.'/'e'/'E'）
    const std::wstring& n = v->number;
    bool allDigits = !n.empty();
    for (wchar_t c : n) {
      if (c < L'0' || c > L'9') { allDigits = false; break; }
    }
    if (!allDigits) { err = L"config: 'timeoutMs' must be an integer"; return false; }
    __int64 ms = 0;
    for (wchar_t c : n) {
      ms = ms * 10 + (c - L'0');
      if (ms > kMaxTimeoutMs) break; // 防溢出早停
    }
    if (ms < 1 || ms > kMaxTimeoutMs) {
      err = L"config: 'timeoutMs' out of range (1..3600000)";
      return false;
    }
    out.timeoutMs = (long long)ms;
  } else {
    out.timeoutMs = 0; // launch 模式忽略 timeoutMs（若存在）
  }
  return true;
}

// env → base64 → UTF-8（严格）→ 宽字符 → JSON 解析 → 校验。
static bool loadConfig(WpdConfig& out, std::wstring& err) {
  std::wstring envVal = getEnvW(L"FLEETSEEK_WPD_CONFIG");
  if (envVal.empty()) { err = L"env FLEETSEEK_WPD_CONFIG is missing or empty"; return false; }

  // env 值应为纯 ASCII base64；先做无损宽→窄转换检查（含非 ASCII 字符即拒绝）。
  std::string envA;
  envA.reserve(envVal.size());
  for (wchar_t c : envVal) {
    if (c > 0x7F) { err = L"env FLEETSEEK_WPD_CONFIG contains non-ASCII characters"; return false; }
    envA.push_back((char)c);
  }
  if (envA.size() > kMaxConfigBytes * 2) { err = L"env FLEETSEEK_WPD_CONFIG too long"; return false; }

  std::string decoded;
  if (!base64Decode(envA, decoded)) { err = L"env FLEETSEEK_WPD_CONFIG is not valid base64"; return false; }
  if (decoded.empty()) { err = L"decoded config is empty"; return false; }
  if (decoded.size() > kMaxConfigBytes) { err = L"decoded config exceeds size limit"; return false; }

  std::wstring json;
  if (!utf8StrictToWide(decoded, json)) { err = L"decoded config is not valid UTF-8"; return false; }
  if (json.empty()) { err = L"decoded config is empty"; return false; }

  JsonParser parser(json);
  std::shared_ptr<JValue> root;
  std::wstring perr;
  if (!parser.parse(root, perr)) { err = L"config JSON parse error: " + perr; return false; }

  if (!extractConfig(root, out, err)) return false;
  return true;
}

// ---------------------------------------------------------------------------
// 控制面输出（stderr）：诊断行 + 最后一行 JSON ack。stdout 永不触碰（--version 除外）。
// ---------------------------------------------------------------------------

struct ControlPlane {
  HANDLE hErr = nullptr; // GetStdHandle(STD_ERROR_HANDLE)；可能为 NULL（此时所有写出静默失败）

  void diag(const std::string& line) {
    if (hErr == nullptr || hErr == INVALID_HANDLE_VALUE) return;
    std::string s = line;
    s.push_back('\n');
    DWORD written = 0;
    WriteFile(hErr, s.data(), (DWORD)s.size(), &written, nullptr); // 单次同步写；失败静默（best-effort）
  }

  // 成功 ack。字段顺序与契约示例一致。
  void ackLaunchOk(DWORD pid, const std::string& sid) {
    std::string j = "{\"ok\":true,\"mode\":\"launch\",\"pid\":" + u32Str(pid) +
                    ",\"sid\":\"" + jsonEsc(sid) + "\",\"helper\":\"" + kVersionA + "\"}\n";
    writeLine(j);
  }

  void ackWaitOk(DWORD pid, DWORD exitCode, const std::string& sid) {
    std::string j = "{\"ok\":true,\"mode\":\"wait\",\"pid\":" + u32Str(pid) +
                    ",\"exitCode\":" + u32Str(exitCode) +
                    ",\"sid\":\"" + jsonEsc(sid) + "\",\"helper\":\"" + kVersionA + "\"}\n";
    writeLine(j);
  }

  // 失败 ack。stage ∈ config|profile|job|create|assign|resume|timeout。
  void ackFail(const char* stage, DWORD win32Error) {
    std::string j = "{\"ok\":false,\"stage\":\"" + jsonEsc(stage) +
                    "\",\"win32Error\":" + u32Str(win32Error) +
                    ",\"helper\":\"" + kVersionA + "\"}\n";
    writeLine(j);
  }

  // #372 pre-resume note（Refs #372；launch 模式；非 ack）：CreateProcessW(CREATE_SUSPENDED) 成功、
  // ResumeThread 之前把 worker pid 发布给父侧（stderr JSON-lines 控制面同流）。竞态＝helper 于
  // CreateProcessW→ResumeThread 窗内被强杀时：挂起 worker 已继承 Job 句柄 → KILL_ON_JOB_CLOSE 等不到
  // （句柄计数未归零）；worker 没机会运行 JS 层 stdin-EOF 自救；成功 ack（携 pid）在 resume 之后才写
  // → 父侧不知 pid → 挂起 worker 无人收尸。本行让 pid 在 resume 前可达——写点先于 worker 恢复执行，
  // FIFO 管道 ⇒ 真 note 必先到，父侧 first-wins 可信；helper 无成功 ack 终态时父侧直接
  // TerminateProcess 挂起 worker（进程终止对挂起进程同样有效）。零新攻击面：仅复用既有 stderr
  // 控制面一行，无新句柄/无新通道/零特权变化。字段＝preResume/mode/pid/helper，刻意无 ok/sid
  // （成功/失败 ack 字节形态零改动，WH-W6 锁）。wait 模式不写：探针/测试专用、spawnSync 同步生命周期
  // 且父侧无 shim 回收路——其同窗＝main 既有面，本包不变（详见调用点注释与 #372 交付记录）。
  void notePreResume(DWORD pid) {
    std::string j = "{\"preResume\":true,\"mode\":\"launch\",\"pid\":" + u32Str(pid) +
                    ",\"helper\":\"" + kVersionA + "\"}\n";
    writeLine(j);
  }

private:
  void writeLine(const std::string& s) {
    if (hErr == nullptr || hErr == INVALID_HANDLE_VALUE) return;
    DWORD written = 0;
    WriteFile(hErr, s.data(), (DWORD)s.size(), &written, nullptr);
  }
};

// ---------------------------------------------------------------------------
// ack 构造辅助（失败诊断行用）
// ---------------------------------------------------------------------------

static std::string hex32(unsigned long v) {
  char b[24];
  snprintf(b, sizeof(b), "0x%08lX", v);
  return std::string(b);
}

// ---------------------------------------------------------------------------
// stale profile 清理（best-effort；绝不删本次 profile；绝不删不匹配前缀的目录）
//
// 规则（PLAN §D3 / 任务契约）：
//   - 枚举 %LOCALAPPDATA%\Packages 下目录；
//   - 目录名匹配 ^fsk\d{13}r（fsk + 13 位 Unix 毫秒 + 'r'）且名字时间戳早于 1 小时；
//   - 且名字 != 本次 profileName（大小写不敏感比较）；
//   - DeleteAppContainerProfile + 尽力递归删除其 Packages 目录（清 AC 残留）；
//   - 任何失败静默忽略。两遍扫描：先收集候选名（避免枚举中删除的边界问题），再处理。
// ---------------------------------------------------------------------------

static bool isStaleFskProfileDirName(const std::wstring& name, __int64 nowMs) {
  // ^fsk\d{13}r ＋ 时间戳早于 1 小时（未来时间戳不算 stale）
  if (name.size() < 17) return false;
  if (name[0] != L'f' || name[1] != L's' || name[2] != L'k') return false;
  __int64 ts = 0;
  for (int i = 3; i < 16; i++) {
    if (name[i] < L'0' || name[i] > L'9') return false;
    ts = ts * 10 + (name[i] - L'0');
  }
  if (name[16] != L'r') return false;
  if (ts > nowMs) return false;              // 未来时间戳（时钟偏移）：不动
  return (nowMs - ts) > kStaleAgeMs;         // 早于 1 小时
}

// 尽力递归删除目录树：跳过 reparse point（不跟随链接）；只读文件先清属性；深度封顶。
// 返回是否删净（仅用于诊断计数；调用方不据此做任何决策）。
static bool removeDirTreeBestEffort(const std::wstring& path, int depth) {
  if (depth > kMaxRemoveDepth) return false;
  // 顶层守卫：目标目录本身是 reparse point（junction 等）时一律不动——
  // FindFirstFileW("path\*") 会枚举链接目标内容，必须先在此拒绝（防跟随链接外删）。
  DWORD topAttrs = GetFileAttributesW(path.c_str());
  if (topAttrs == INVALID_FILE_ATTRIBUTES || (topAttrs & FILE_ATTRIBUTE_REPARSE_POINT) != 0) {
    return false;
  }
  bool allOk = true;
  std::wstring pattern = path + L"\\*";
  WIN32_FIND_DATAW fd;
  ZeroMemory(&fd, sizeof(fd));
  HANDLE h = FindFirstFileW(pattern.c_str(), &fd);
  if (h == INVALID_HANDLE_VALUE) {
    // 空目录或不可进入：直接尝试删除目录本身
    return RemoveDirectoryW(path.c_str()) != 0;
  }
  do {
    std::wstring name = fd.cFileName;
    if (name == L"." || name == L"..") continue;
    std::wstring child = path + L"\\" + name;
    bool isDir = (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0;
    bool isReparse = (fd.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0;
    if (isReparse) {
      // 不跟随链接。文件类 reparse point 可安全删除链接本身；目录类 reparse point
      // （junction 等）跳过——其父目录删除会失败，整体 best-effort 静默忽略。
      if (!isDir) {
        if (!DeleteFileW(child.c_str())) allOk = false;
      } else {
        allOk = false; // junction 保留：父目录 RemoveDirectoryW 将失败（预期内）
      }
      continue;
    }
    if (isDir) {
      if (!removeDirTreeBestEffort(child, depth + 1)) allOk = false;
    } else {
      if ((fd.dwFileAttributes & FILE_ATTRIBUTE_READONLY) != 0) {
        SetFileAttributesW(child.c_str(), fd.dwFileAttributes & ~FILE_ATTRIBUTE_READONLY);
      }
      if (!DeleteFileW(child.c_str())) allOk = false;
    }
  } while (FindNextFileW(h, &fd));
  FindClose(h);
  if (!RemoveDirectoryW(path.c_str())) allOk = false;
  return allOk;
}

static void cleanupStaleProfiles(const std::wstring& currentProfileName, ControlPlane& cp) {
  std::wstring localAppData = getEnvW(L"LOCALAPPDATA");
  if (localAppData.empty()) return; // 无 LOCALAPPDATA：跳过（best-effort）
  std::wstring packages = localAppData + L"\\Packages";

  // 第一遍：收集候选目录名（不在此处做任何删除/系统调用副作用之外的操作）。
  std::vector<std::wstring> candidates;
  {
    std::wstring pattern = packages + L"\\*";
    WIN32_FIND_DATAW fd;
    ZeroMemory(&fd, sizeof(fd));
    HANDLE h = FindFirstFileW(pattern.c_str(), &fd);
    if (h == INVALID_HANDLE_VALUE) return;
    __int64 nowMs = nowUnixMs();
    do {
      std::wstring name = fd.cFileName;
      if (name == L"." || name == L"..") continue;
      if (!(fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) continue;
      if (!isStaleFskProfileDirName(name, nowMs)) continue;
      if (!_wcsicmp(name.c_str(), currentProfileName.c_str())) continue; // 绝不删本次 profile
      candidates.push_back(name);
    } while (FindNextFileW(h, &fd));
    FindClose(h);
  }

  // 第二遍：逐个 DeleteAppContainerProfile + 尽力删除 Packages 目录。全部静默忽略失败。
  int processed = 0;
  for (const std::wstring& name : candidates) {
    DeleteAppContainerProfile(name.c_str()); // best-effort（注册表 profile + AC 文件夹）
    removeDirTreeBestEffort(packages + L"\\" + name, 0); // 清残留（含 AC 内文件）
    processed++;
  }
  if (!candidates.empty()) {
    cp.diag("[windows-sandbox-helper] stale profile cleanup: candidates=" + std::to_string(candidates.size()) +
            " processed=" + std::to_string(processed));
  }
}

// FILETIME（100ns，1601 纪元）→ 是否早于 nowMs 龄期 ageMs。stale 标记清理用。
static bool fileTimeOlderThanMs(const FILETIME& ft, __int64 nowMs, __int64 ageMs) {
  __int64 t = ((__int64)ft.dwHighDateTime << 32) | ft.dwLowDateTime; // 100ns since 1601
  __int64 fileUnixMs = (t - 116444736000000000LL) / 10000LL;
  return nowMs - fileUnixMs > ageMs;
}

// #335 交付门配套：%TEMP% 下残留交付标记（fleetseek-335-dlv-*）的 stale 清理。
// 正常路径：helper 见标记即删（awaitDeliveryMarker）。残留形态：标记在 helper 上限退出之后才由
// 父侧写入（病态慢速排空 >3s），或父侧写标记时 helper 已因上限退出——1 小时窗口清扫兜底
// （与 stale profile 同窗 kStaleAgeMs）。best-effort：全部失败静默忽略；本次标记必然新鲜
// （父侧在 ack 前后才写），绝不误删。
static void cleanupStaleDeliveryMarkers(__int64 nowMs, ControlPlane& cp) {
  std::wstring temp = getEnvW(L"TEMP");
  if (temp.empty()) temp = getEnvW(L"TMP");
  if (temp.empty()) return; // 无 TEMP：跳过（best-effort）
  std::wstring pattern = temp + L"\\fleetseek-335-dlv-*";
  WIN32_FIND_DATAW fd;
  ZeroMemory(&fd, sizeof(fd));
  HANDLE h = FindFirstFileW(pattern.c_str(), &fd);
  if (h == INVALID_HANDLE_VALUE) return;
  int deleted = 0;
  do {
    std::wstring name = fd.cFileName;
    if (name == L"." || name == L"..") continue;
    if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) continue;
    if (!fileTimeOlderThanMs(fd.ftLastWriteTime, nowMs, kStaleAgeMs)) continue;
    if (DeleteFileW((temp + L"\\" + name).c_str())) deleted++;
  } while (FindNextFileW(h, &fd));
  FindClose(h);
  if (deleted > 0) {
    cp.diag("[windows-sandbox-helper] stale delivery marker cleanup: deleted=" + std::to_string(deleted));
  }
}

// ---------------------------------------------------------------------------
// #335 交付门（launch-and-delivery-gated-exit；契约 PLAN §D1/OSB-006 修订注 [Refs #335]）。
//
// 根因（win32 CI run 50344030248，P2 LCG 3000 行格 108.5ms/outcome-null 签名）：
// Node ChildProcess 在子进程退出瞬间关闭父侧 child.stdin 写流——丢弃未决写队列并关闭写端。
// helper「写 ack 即退」必然早于 worker 首次读（node 启动 ~75ms+），于是任何大于管道缓冲的
// 请求帧，其超出缓冲的部分在 helper 退出瞬间随父侧队列丢弃——worker 收到半帧 fail-closed，
// 父侧退化为 EVAL_FAILED（「PAC 脚本求值失败」）。小帧（≤缓冲）整帧入内核管道，不受影响。
//
// 交付门的确定性判据：父侧 write 回调＝请求帧全部字节推入内核管道；内核缓冲中的字节在写端
// 关闭后仍可被 worker 读取（截断实验反证：worker 确实取到了写端关闭后的缓冲数据）。因此
// 父侧在 write 回调写交付标记；helper 见标记即可安全退出（剩余字节已在内核，worker 经继承
// 读端取全帧）。正确性不依赖管道缓冲值（darwin 64KB 实测；win32 值未知但 CI 证据 ∈ [2.5KB,
// 109KB)——交付门对两者皆成立）。
//
// 有界性：5ms 轮询、3s 上限。上限到达（worker 坏路径/父侧磁盘错误致标记缺失）同样退出——
// 请求退化为 EVAL_FAILED，与 worker 坏路径同型（裁决接受）。helper 仍不转发任何运行期字节
// （stdio 句柄直通 worker）、无可交互循环——不构成包装壳红线保持。
// ---------------------------------------------------------------------------
static const __int64 kDeliveryGatePollMs = 5;
static const __int64 kDeliveryGateCapMs = 3000;

static void awaitDeliveryMarker(const std::wstring& markerPath, ControlPlane& cp) {
  if (markerPath.empty()) return; // 无标记配置：旧行为（ack 后即退，向后兼容旧父侧）
  const __int64 deadline = nowUnixMs() + kDeliveryGateCapMs;
  for (;;) {
    if (GetFileAttributesW(markerPath.c_str()) != INVALID_FILE_ATTRIBUTES) {
      DeleteFileW(markerPath.c_str()); // best-effort；残留兜底＝stale 标记清扫
      cp.diag("[windows-sandbox-helper] delivery marker seen, gated exit");
      return;
    }
    if (nowUnixMs() >= deadline) {
      cp.diag("[windows-sandbox-helper] delivery marker cap reached (3000ms), gated exit without marker");
      return;
    }
    Sleep((DWORD)kDeliveryGatePollMs);
  }
}

// ---------------------------------------------------------------------------
// DuplicateHandle 辅助：同进程复制并置 inheritable。
// ---------------------------------------------------------------------------

static bool dupHandleInheritable(HANDLE src, LPHANDLE dup) {
  return DuplicateHandle(GetCurrentProcess(), src, GetCurrentProcess(), dup, 0,
                        TRUE /*bInheritHandle*/, DUPLICATE_SAME_ACCESS) != 0;
}

// m2 加固（2026-12-19 主会话深审）：为 worker 复制 Job 句柄时改用「仅活句柄」——
// dwDesiredAccess=0 且不用 DUPLICATE_SAME_ACCESS。原因：同访问复制会把
// CreateJobObjectW 的 JOB_OBJECT_ALL_ACCESS 传给不可信 worker，理论上 worker 可经
// SetInformationJobObject 抬升 ActiveProcessLimit 或摘除 KILL_ON_JOB_CLOSE——
// 「禁子进程」机制不应由被禁者持有可变副本。零访问句柄合法：Job 保活与
// KILL_ON_JOB_CLOSE 均只依赖句柄存在/关闭，与访问权无关（worker 亦无法查询/修改
// Job）；变更 Job 限制的能力留在 helper 进程内且随其退出消失。
static bool dupHandleLifetimeOnly(HANDLE src, LPHANDLE dup) {
  return DuplicateHandle(GetCurrentProcess(), src, GetCurrentProcess(), dup,
                        0 /*dwDesiredAccess：零访问，仅活句柄*/,
                        TRUE /*bInheritHandle*/, 0 /*dwOptions：不用 DUPLICATE_SAME_ACCESS*/) != 0;
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

int wmain(int argc, wchar_t** argv) {
  // ---- 0) --version 独立诊断模式（唯一允许写 stdout 的路径；生产 spawn 不带 argv）----
  // PLAN §D3 的 spawn 形态可能携带 versionTag 等 argv——一律忽略（helper 只认 env 配置），
  // 仅 "--version" 触发本诊断分支。
  if (argc >= 2 && argv[1] != nullptr && wcscmp(argv[1], L"--version") == 0) {
    HANDLE hOut = GetStdHandle(STD_OUTPUT_HANDLE);
    if (hOut != nullptr && hOut != INVALID_HANDLE_VALUE) {
      static const char kVersionLine[] = "1.0.0\n";
      DWORD written = 0;
      WriteFile(hOut, kVersionLine, (DWORD)(sizeof(kVersionLine) - 1), &written, nullptr);
    }
    return 0;
  }

  // ---- 控制面（stderr）----
  HANDLE hErr = GetStdHandle(STD_ERROR_HANDLE);
  ControlPlane cp;
  cp.hErr = hErr;

  // ---- 1) 配置（stage=config）----
  WpdConfig cfg;
  std::wstring cfgErr;
  if (!loadConfig(cfg, cfgErr)) {
    cp.diag("[windows-sandbox-helper] fail stage=config: " + toUtf8(cfgErr));
    cp.ackFail("config", ERROR_INVALID_PARAMETER); // 配置类失败无 OS 错误码，约定 87
    return 1;
  }
  const bool waitMode = (cfg.mode == L"wait");
  cp.diag(std::string("[windows-sandbox-helper] ") + kVersionA +
          " start pid=" + u32Str(GetCurrentProcessId()) +
          " mode=" + (waitMode ? "wait" : "launch"));

  // ---- 2) 三个 stdio 句柄（红线：worker stdio = helper 自身三件 GetStdHandle；缺任一件 → config）----
  HANDLE hStdIn = GetStdHandle(STD_INPUT_HANDLE);
  HANDLE hStdOut = GetStdHandle(STD_OUTPUT_HANDLE);
  HANDLE hStdErr = GetStdHandle(STD_ERROR_HANDLE);
  if (hStdIn == nullptr || hStdIn == INVALID_HANDLE_VALUE ||
      hStdOut == nullptr || hStdOut == INVALID_HANDLE_VALUE ||
      hStdErr == nullptr || hStdErr == INVALID_HANDLE_VALUE) {
    cp.diag("[windows-sandbox-helper] fail stage=config: stdio handle missing (spawn must provide three pipes)");
    cp.ackFail("config", ERROR_INVALID_PARAMETER);
    return 1;
  }

  // 复制为 inheritable 副本（worker 的 stdio）。原件保持非继承，helper 自身不再外传。
  HANDLE dupIn = nullptr, dupOut = nullptr, dupErr = nullptr;
  // 三件 stdio 副本句柄的统一清理入口（后续所有失败路径共用；关闭后置空，幂等）。
  auto closeStdioDups = [&]() {
    if (dupIn) CloseHandle(dupIn);
    if (dupOut) CloseHandle(dupOut);
    if (dupErr) CloseHandle(dupErr);
    dupIn = dupOut = dupErr = nullptr;
  };
  if (!dupHandleInheritable(hStdIn, &dupIn) ||
      !dupHandleInheritable(hStdOut, &dupOut) ||
      !dupHandleInheritable(hStdErr, &dupErr)) {
    DWORD e = GetLastError();
    closeStdioDups();
    cp.diag("[windows-sandbox-helper] fail stage=create: DuplicateHandle(stdio) err=" + std::to_string(e));
    cp.ackFail("create", e);
    return 1;
  }

  // ---- 3) stale profile 清理（best-effort；绝不删本次 profile）----
  cleanupStaleProfiles(cfg.profileName, cp);
  // #335 交付门配套：残留交付标记 stale 清扫（best-effort；本次标记必然新鲜，绝不误删）
  cleanupStaleDeliveryMarkers(nowUnixMs(), cp);

  // ---- 4) AppContainer profile（零 capability、零 restricted SID）----
  PSID sid = nullptr;
  HRESULT hr = CreateAppContainerProfile(cfg.profileName.c_str(),  // displayName 也用 profileName（契约）
                                          cfg.profileName.c_str(),
                                          L"fleetseek PAC sandbox worker (WP-D #335)",
                                          nullptr,  // pCapabilities：零 capability（红线）
                                          0,       // dwCapabilityCount
                                          &sid);
  if (FAILED(hr) || sid == nullptr) {
    cp.diag("[windows-sandbox-helper] fail stage=profile: CreateAppContainerProfile hr=" +
            hex32((unsigned long)hr));
    cp.ackFail("profile", (DWORD)hr);
    closeStdioDups();
    if (sid != nullptr) FreeSid(sid); // 防御：失败路径上若系统已写入 SID 指针，仍按文档释放
    return 1;
  }
  std::string sidStr = toUtf8(sidToStringW(sid)); // ack 用 SID 字符串（SID 对象随后仍需寿命，见下）
  cp.diag("[windows-sandbox-helper] profile=" + toUtf8(cfg.profileName) + " sid=" + sidStr);

  // ---- 5) Job Object（0x00002008；ActiveProcessLimit=1；绝不设任何内存限制）----
  HANDLE job = CreateJobObjectW(nullptr, nullptr);
  if (job == nullptr) {
    DWORD e = GetLastError();
    cp.diag("[windows-sandbox-helper] fail stage=job: CreateJobObjectW err=" + std::to_string(e));
    cp.ackFail("job", e);
    closeStdioDups();
    DeleteAppContainerProfile(cfg.profileName.c_str()); // 回滚本次 profile
    FreeSid(sid);
    return 1;
  }
  {
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION jeli;
    ZeroMemory(&jeli, sizeof(jeli));
    jeli.BasicLimitInformation.LimitFlags =
        JOB_OBJECT_LIMIT_ACTIVE_PROCESS | JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE; // 0x00002008
    jeli.BasicLimitInformation.ActiveProcessLimit = 1;
    // 红线：明确不设 JOB_OBJECT_LIMIT_PROCESS_MEMORY / JOB_OBJECT_LIMIT_JOB_MEMORY（两项保持 0）。
    jeli.ProcessMemoryLimit = 0;
    jeli.JobMemoryLimit = 0;
    if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, &jeli, sizeof(jeli))) {
      DWORD e = GetLastError();
      cp.diag("[windows-sandbox-helper] fail stage=job: SetInformationJobObject err=" + std::to_string(e));
      cp.ackFail("job", e);
      closeStdioDups();
      CloseHandle(job);
      DeleteAppContainerProfile(cfg.profileName.c_str());
      FreeSid(sid);
      return 1;
    }
  }

  // Job 句柄 → inheritable「仅活句柄」副本（零访问，见 dupHandleLifetimeOnly），进入
  // handle list（worker 成为 Job 句柄最后持有者：Job 保活与 KILL_ON_JOB_CLOSE 只依赖
  // 句柄存在/关闭；worker 无法查询/修改 Job 限制——变更能力留在 helper 进程内）。
  // 注意：继承 job 句柄 != 加入 Job；进程加入 Job 只经 AssignProcessToJobObject（挂起态可完成）。
  HANDLE jobDup = nullptr;
  if (!dupHandleLifetimeOnly(job, &jobDup)) {
    DWORD e = GetLastError();
    cp.diag("[windows-sandbox-helper] fail stage=job: DuplicateHandle(job) err=" + std::to_string(e));
    cp.ackFail("job", e);
    closeStdioDups();
    CloseHandle(job);
    DeleteAppContainerProfile(cfg.profileName.c_str());
    FreeSid(sid);
    return 1;
  }

  // ---- 6) 进程属性：SECURITY_CAPABILITIES（零 capability）＋ HANDLE_LIST=[stdin,stdout,stderr,job] ----
  // 两遍法初始化属性列表（第一遍仅取尺寸，返回 FALSE + ERROR_INSUFFICIENT_BUFFER 属预期）。
  // 寿命红线：secCaps/sid/handleList/各 dup 句柄必须活到 CreateProcessW 返回且属性列表删除之后
  // （属性列表仅复制字节，指针目标由调用方保活——官方文档口径）。
  SIZE_T attrSize = 0;
  InitializeProcThreadAttributeList(nullptr, 2, 0, &attrSize); // 预期失败（取尺寸）
  if (attrSize == 0) {
    DWORD e = GetLastError();
    cp.diag("[windows-sandbox-helper] fail stage=create: InitializeProcThreadAttributeList(size) err=" +
            std::to_string(e));
    cp.ackFail("create", e);
    closeStdioDups();
    CloseHandle(jobDup);
    CloseHandle(job);
    DeleteAppContainerProfile(cfg.profileName.c_str());
    FreeSid(sid);
    return 1;
  }
  LPPROC_THREAD_ATTRIBUTE_LIST attrList =
      (LPPROC_THREAD_ATTRIBUTE_LIST)HeapAlloc(GetProcessHeap(), 0, attrSize);
  if (attrList == nullptr) {
    DWORD e = GetLastError();
    cp.diag("[windows-sandbox-helper] fail stage=create: HeapAlloc(attrList) err=" + std::to_string(e));
    cp.ackFail("create", e);
    closeStdioDups();
    CloseHandle(jobDup);
    CloseHandle(job);
    DeleteAppContainerProfile(cfg.profileName.c_str());
    FreeSid(sid);
    return 1;
  }
  if (!InitializeProcThreadAttributeList(attrList, 2, 0, &attrSize)) {
    DWORD e = GetLastError();
    cp.diag("[windows-sandbox-helper] fail stage=create: InitializeProcThreadAttributeList err=" +
            std::to_string(e));
    cp.ackFail("create", e);
    closeStdioDups();
    HeapFree(GetProcessHeap(), 0, attrList);
    CloseHandle(jobDup);
    CloseHandle(job);
    DeleteAppContainerProfile(cfg.profileName.c_str());
    FreeSid(sid);
    return 1;
  }

  SECURITY_CAPABILITIES secCaps;
  ZeroMemory(&secCaps, sizeof(secCaps));
  secCaps.AppContainerSid = sid;      // 零 capability、零 restricted SID：仅 AppContainerSid
  secCaps.Capabilities = nullptr;
  secCaps.CapabilityCount = 0;
  secCaps.Reserved = 0;

  HANDLE handleList[4] = {dupIn, dupOut, dupErr, jobDup}; // 句柄白名单（红线）：恰好四件

  if (!UpdateProcThreadAttribute(attrList, 0, PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,
                                 &secCaps, sizeof(secCaps), nullptr, nullptr)) {
    DWORD e = GetLastError();
    cp.diag("[windows-sandbox-helper] fail stage=create: UpdateProcThreadAttribute(SECURITY_CAPABILITIES) err=" +
            std::to_string(e));
    cp.ackFail("create", e);
    closeStdioDups();
    DeleteProcThreadAttributeList(attrList);
    HeapFree(GetProcessHeap(), 0, attrList);
    CloseHandle(jobDup);
    CloseHandle(job);
    DeleteAppContainerProfile(cfg.profileName.c_str());
    FreeSid(sid);
    return 1;
  }
  if (!UpdateProcThreadAttribute(attrList, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
                                 handleList, sizeof(handleList), nullptr, nullptr)) {
    DWORD e = GetLastError();
    cp.diag("[windows-sandbox-helper] fail stage=create: UpdateProcThreadAttribute(HANDLE_LIST) err=" +
            std::to_string(e));
    cp.ackFail("create", e);
    closeStdioDups();
    DeleteProcThreadAttributeList(attrList);
    HeapFree(GetProcessHeap(), 0, attrList);
    CloseHandle(jobDup);
    CloseHandle(job);
    DeleteAppContainerProfile(cfg.profileName.c_str());
    FreeSid(sid);
    return 1;
  }

  // ---- 7) CreateProcessW（EXTENDED_STARTUPINFO_PRESENT|CREATE_SUSPENDED|CREATE_NO_WINDOW）----
  // lpEnvironment=NULL → 继承宿主环境（ELECTRON_RUN_AS_NODE/FLEETSEEK_PAC_STDIO_IPC 随继承透传）。
  // lpCurrentDirectory=NULL → 不设工作目录（继承 helper 当前目录）。bInheritHandles=TRUE（HANDLE_LIST 必需）。
  std::wstring cmd = quoteArg(cfg.exe);
  for (const std::wstring& a : cfg.argv) {
    cmd.push_back(L' ');
    cmd += quoteArg(a);
  }

  STARTUPINFOEXW si;
  ZeroMemory(&si, sizeof(si));
  si.StartupInfo.cb = sizeof(STARTUPINFOEXW);
  si.StartupInfo.dwFlags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW;
  si.StartupInfo.wShowWindow = SW_HIDE;
  si.StartupInfo.hStdInput = dupIn;   // worker stdio = helper 自身 stdio 的 inheritable 副本
  si.StartupInfo.hStdOutput = dupOut;
  si.StartupInfo.hStdError = dupErr;
  si.lpAttributeList = attrList;

  PROCESS_INFORMATION pi;
  ZeroMemory(&pi, sizeof(pi));
  DWORD createFlags = EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED | CREATE_NO_WINDOW;
  BOOL created = CreateProcessW(cfg.exe.c_str(), &cmd[0], nullptr, nullptr, TRUE, createFlags,
                                nullptr, nullptr, &si.StartupInfo, &pi);
  if (!created) {
    DWORD e = GetLastError();
    cp.diag("[windows-sandbox-helper] fail stage=create: CreateProcessW err=" + std::to_string(e));
    cp.ackFail("create", e);
    DeleteProcThreadAttributeList(attrList);
    HeapFree(GetProcessHeap(), 0, attrList);
    closeStdioDups();
    CloseHandle(jobDup);
    CloseHandle(job);
    DeleteAppContainerProfile(cfg.profileName.c_str()); // 回滚本次 profile
    FreeSid(sid);
    return 1;
  }

  // CreateProcessW 已返回：属性列表与后备值使命完成，按寿命红线顺序释放。
  DeleteProcThreadAttributeList(attrList);
  HeapFree(GetProcessHeap(), 0, attrList);
  closeStdioDups();
  CloseHandle(jobDup); // helper 的 job 副本关闭；worker 持有的继承副本不受影响
  FreeSid(sid);        // 官方文档：CreateAppContainerProfile 返回的 SID 用 FreeSid 释放
  sid = nullptr;

  // #372 pre-resume note：pid 可用后最早可写点（先于 diag/assign/resume）。位置硬约束＝CreateProcessW
  // 成功后、ResumeThread 前，中间不得引入任何可阻塞操作（awaitDeliveryMarker/stdin 读回绝不可前移到
  // note 之前，否则被交付门 ≤3s 拖后使本行失效）。wait 模式不写（见 ControlPlane::notePreResume 注释：
  // 探针/测试专用、spawnSync 同步生命周期、父侧无 shim 消费路；其同窗＝main 既有面，本包不变）。
  if (!waitMode) cp.notePreResume(pi.dwProcessId);

  cp.diag("[windows-sandbox-helper] worker created pid=" + u32Str(pi.dwProcessId) + " (suspended)");

  // ---- 8) AssignProcessToJobObject（挂起态完成；继承 job 句柄不影响可分配性）----
  if (!AssignProcessToJobObject(job, pi.hProcess)) {
    DWORD e = GetLastError();
    cp.diag("[windows-sandbox-helper] fail stage=assign: AssignProcessToJobObject err=" + std::to_string(e));
    cp.ackFail("assign", e);
    TerminateProcess(pi.hProcess, 1);
    WaitForSingleObject(pi.hProcess, 2000);
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    CloseHandle(job);
    DeleteAppContainerProfile(cfg.profileName.c_str());
    return 1;
  }

  // ---- 9) ResumeThread ----
  DWORD resumePrev = ResumeThread(pi.hThread);
  if (resumePrev == (DWORD)-1) {
    DWORD e = GetLastError();
    cp.diag("[windows-sandbox-helper] fail stage=resume: ResumeThread err=" + std::to_string(e));
    cp.ackFail("resume", e);
    TerminateProcess(pi.hProcess, 1);
    WaitForSingleObject(pi.hProcess, 2000);
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    CloseHandle(job);
    DeleteAppContainerProfile(cfg.profileName.c_str());
    return 1;
  }
  CloseHandle(pi.hThread);

  // ---- 10) 双模式分叉 ----
  if (!waitMode) {
    // launch 模式：写 ack → 关闭自身 job/进程句柄（时点不变：Job 句柄 ack 后即关，worker 仍持
    // 继承副本 → KILL_ON_JOB_CLOSE 不触发；helper 退出后 worker 是 Job 句柄最后持有者）→
    // 交付门决定退出时点（#335 launch-and-delivery-gated-exit：有界 ≤3s；无标记配置即退）。
    cp.ackLaunchOk(pi.dwProcessId, sidStr);
    CloseHandle(job);
    CloseHandle(pi.hProcess);
    awaitDeliveryMarker(cfg.deliveryMarker, cp);
    return 0;
  }

  // wait 模式（仅能力探针与测试使用；绝不用于请求路径）：
  // ResumeThread 后不写任何 ack（pid ack 也不写），等待 worker 退出或超时。
  DWORD waitResult = WaitForSingleObject(pi.hProcess, (DWORD)cfg.timeoutMs);
  if (waitResult == WAIT_OBJECT_0) {
    DWORD exitCode = 0;
    // WAIT_OBJECT_0 保证进程已退出；GetExitCodeProcess 在有效进程句柄上不会失败，
    // 返回值此处不检查（防御性保持 exitCode=0 初值）。
    GetExitCodeProcess(pi.hProcess, &exitCode);
    cp.diag("[windows-sandbox-helper] worker exited pid=" + u32Str(pi.dwProcessId) +
            " exitCode=" + std::to_string((unsigned long)exitCode));
    cp.ackWaitOk(pi.dwProcessId, exitCode, sidStr);
    CloseHandle(job);    // wait 模式：helper 退出前关 job（worker 已退出，其句柄已随进程销毁）
    CloseHandle(pi.hProcess);
    return (int)mapWorkerExitCode(exitCode);
  }

  // WAIT_TIMEOUT（或 WAIT_FAILED 的防御分支）：杀 worker → 失败 ack stage=timeout → exit 1。
  if (waitResult == WAIT_TIMEOUT) {
    TerminateProcess(pi.hProcess, 1);
    WaitForSingleObject(pi.hProcess, 5000); // 给 TerminateProcess 一点收敛时间（best-effort）
  } else {
    // WAIT_FAILED：句柄理论上必然有效，此处仅防御；按 timeout 形态收尾（杀＋ack＋1）。
    DWORD e = GetLastError();
    cp.diag("[windows-sandbox-helper] wait failed unexpectedly err=" + std::to_string(e));
    TerminateProcess(pi.hProcess, 1);
    WaitForSingleObject(pi.hProcess, 5000);
  }
  cp.diag("[windows-sandbox-helper] fail stage=timeout: worker exceeded timeoutMs=" +
          std::to_string(cfg.timeoutMs));
  cp.ackFail("timeout", ERROR_TIMEOUT); // 1460：超时为 helper 主动判定，无 OS 失败码，约定 ERROR_TIMEOUT
  CloseHandle(job);
  CloseHandle(pi.hProcess);
  return 1;
}
