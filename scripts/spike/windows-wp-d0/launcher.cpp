// WP-D0 (#357) Windows AppContainer 探针 launcher。
//
// 一次性 spike 工具，不是生产实现。它做四件事：
//   1. CreateAppContainerProfile 建临时 AppContainer profile/SID（结束 DeleteAppContainerProfile）。
//   2. Job Object：ActiveProcessLimit=1 + JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE（不设 PROCESS_MEMORY 限制）。
//   3. CreateProcessW + PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES（零 capability）直接启动 worker
//      （CREATE_SUSPENDED → AssignProcessToJobObject → ResumeThread），不引入 wrapper 进程。
//   4. 三个继承的匿名命名管道句柄（stdin/stdout/stderr；PROC_THREAD_ATTRIBUTE_HANDLE_LIST 白名单）
//      做最小 IPC：stdin 写入一份配置 JSON，stdout/stderr 落盘。
//
// 用法（见 run.mjs）：
//   wp-d0-launcher.exe --name NAME --exe EXE --cwd DIR --stdin FILE --stdout FILE --stderr FILE
//     --meta FILE --timeout-ms N [--env K=V]... [--arg A]... [--close-job-after-ready] [--no-job]
//
// --close-job-after-ready：读到子进程 stdout 中的 WP_D0_READY_FOR_JOB_CLOSE 后关闭 job 句柄，
// 验证 KILL_ON_JOB_CLOSE 强杀；--no-job：不建 Job 的正向对照（只用于证明 Job 的因果性）。

#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#endif
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <userenv.h>
#include <sddl.h>
#include <aclapi.h>

#include <string>
#include <vector>
#include <thread>
#include <atomic>
#include <chrono>
#include <sstream>
#include <fstream>
#include <algorithm>
#include <cstdio>
#include <cstdint>
#include <cstdlib>
#include <cwchar>

using namespace std::chrono;

static std::string toUtf8(const std::wstring& w) {
  if (w.empty()) return std::string();
  int n = WideCharToMultiByte(CP_UTF8, 0, w.data(), (int)w.size(), nullptr, 0, nullptr, nullptr);
  if (n <= 0) return std::string();
  std::string s((size_t)n, '\0');
  WideCharToMultiByte(CP_UTF8, 0, w.data(), (int)w.size(), &s[0], n, nullptr, nullptr);
  return s;
}

static std::wstring gl(LPCWSTR what) {
  wchar_t buf[512] = {0};
  swprintf_s(buf, L"%s err=%lu", what, GetLastError());
  return std::wstring(buf);
}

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

static std::string J(const std::string& s) { return "\"" + jsonEsc(s) + "\""; }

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

static std::string readFile(const std::wstring& path, bool& ok) {
  ok = false;
  std::ifstream f(path.c_str(), std::ios::binary);
  if (!f) return std::string();
  std::ostringstream ss;
  ss << f.rdbuf();
  ok = true;
  return ss.str();
}

static bool writeFile(const std::wstring& path, const std::string& data) {
  std::ofstream f(path.c_str(), std::ios::binary | std::ios::trunc);
  if (!f) return false;
  f.write(data.data(), (std::streamsize)data.size());
  return f.good();
}

static bool writeFileW(const std::wstring& path, const std::wstring& data) {
  return writeFile(path, toUtf8(data));
}

static std::wstring sidToStringW(PSID sid) {
  LPWSTR tmp = nullptr;
  std::wstring out;
  if (sid && ConvertSidToStringSidW(sid, &tmp)) {
    out = tmp;
    LocalFree(tmp);
  }
  return out;
}

static void appendSidArray(std::string& arr, DWORD count, SID_AND_ATTRIBUTES* items) {
  arr += "[";
  for (DWORD i = 0; i < count; i++) {
    if (i) arr += ",";
    arr += J(toUtf8(sidToStringW(items[i].Sid)));
  }
  arr += "]";
}

static std::string hex32(unsigned long v) {
  char b[24];
  snprintf(b, sizeof(b), "0x%08lX", v);
  return b;
}

static std::string readDaclSddl(const std::wstring& path) {
  PSECURITY_DESCRIPTOR sd = nullptr;
  PACL dacl = nullptr;
  DWORD rc = GetNamedSecurityInfoW(path.c_str(), SE_FILE_OBJECT, DACL_SECURITY_INFORMATION,
                                   nullptr, nullptr, &dacl, nullptr, &sd);
  if (rc != ERROR_SUCCESS) return std::string("ERR:") + std::to_string(rc);
  LPWSTR s = nullptr;
  BOOL ok = ConvertSecurityDescriptorToStringSecurityDescriptorW(sd, SDDL_REVISION_1,
                                                                 DACL_SECURITY_INFORMATION, &s, nullptr);
  std::string out = ok && s ? toUtf8(s) : std::string("ERR:convert");
  if (s) LocalFree(s);
  if (sd) LocalFree(sd);
  return out;
}

static bool pathExists(const std::wstring& p) {
  return GetFileAttributesW(p.c_str()) != INVALID_FILE_ATTRIBUTES;
}

static std::wstring getEnvW(const wchar_t* name) {
  wchar_t buf[32768];
  DWORD n = GetEnvironmentVariableW(name, buf, 32768);
  if (n == 0 || n >= 32768) return L"";
  return std::wstring(buf, n);
}

struct Opts {
  std::wstring name, exe, cwd, stdinPath, stdoutPath, stderrPath, metaPath;
  int timeoutMs = 30000;
  std::vector<std::wstring> env;
  std::vector<std::wstring> childArgs;
  bool closeJobAfterReady = false;
  bool noJob = false;
};

int wmain(int argc, wchar_t** argv) {
  Opts o;
  std::wstring usageError;
  for (int i = 1; i < argc; i++) {
    std::wstring a = argv[i];
    auto need = [&](const wchar_t* what) -> std::wstring {
      if (i + 1 >= argc) { usageError = std::wstring(L"missing value for ") + what; return L""; }
      return argv[++i];
    };
    if (a == L"--name") o.name = need(L"--name");
    else if (a == L"--exe") o.exe = need(L"--exe");
    else if (a == L"--cwd") o.cwd = need(L"--cwd");
    else if (a == L"--stdin") o.stdinPath = need(L"--stdin");
    else if (a == L"--stdout") o.stdoutPath = need(L"--stdout");
    else if (a == L"--stderr") o.stderrPath = need(L"--stderr");
    else if (a == L"--meta") o.metaPath = need(L"--meta");
    else if (a == L"--timeout-ms") { std::wstring v = need(L"--timeout-ms"); o.timeoutMs = _wtoi(v.c_str()); }
    else if (a == L"--env") o.env.push_back(need(L"--env"));
    else if (a == L"--arg") o.childArgs.push_back(need(L"--arg"));
    else if (a == L"--close-job-after-ready") o.closeJobAfterReady = true;
    else if (a == L"--no-job") o.noJob = true;
    else { usageError = L"unknown arg: " + a; }
  }
  if (!usageError.empty() || o.name.empty() || o.exe.empty() || o.stdinPath.empty() ||
      o.stdoutPath.empty() || o.stderrPath.empty() || o.metaPath.empty()) {
    std::wstring msg = L"usage error: " + usageError + L"\n";
    fwprintf(stderr, L"%ls", msg.c_str());
    return 2;
  }
  if (o.cwd.empty()) o.cwd = L".";
  if (o.timeoutMs <= 0) o.timeoutMs = 30000;

  auto t0 = steady_clock::now();
  auto msSince = [&](steady_clock::time_point a) -> long long {
    return (long long)duration_cast<milliseconds>(steady_clock::now() - a).count();
  };

  // Meta accumulator (single-line JSON written on every exit path).
  std::ostringstream m;
  bool metaHasField = false;
  auto field = [&](const char* k, const std::string& raw) {
    if (metaHasField) m << ",";
    metaHasField = true;
    m << J(k) << ":" << raw;
  };
  auto fieldStr = [&](const char* k, const std::string& v) { field(k, J(v)); };
  auto fieldNum = [&](const char* k, long long v) { field(k, std::to_string(v)); };
  auto fieldBool = [&](const char* k, bool v) { field(k, v ? "true" : "false"); };
  auto fieldNull = [&](const char* k) { field(k, "null"); };
  std::vector<std::string> errors;
  auto addErr = [&](const std::string& e) { errors.push_back(e); };

  fieldStr("name", toUtf8(o.name));
  fieldStr("exe", toUtf8(o.exe));
  fieldStr("cwd", toUtf8(o.cwd));
  fieldNum("timeoutMs", o.timeoutMs);
  fieldBool("noJob", o.noJob);
  fieldBool("closeJobAfterReady", o.closeJobAfterReady);

  auto finish = [&](int rc) -> int {
    if (!errors.empty()) {
      std::string arr = "[";
      for (size_t i = 0; i < errors.size(); i++) { if (i) arr += ","; arr += J(errors[i]); }
      arr += "]";
      field("errors", arr);
    }
    fieldNum("launcherRc", rc);
    fieldNum("totalMs", msSince(t0));
    writeFile(o.metaPath, "{" + m.str() + "}\n");
    return rc;
  };

  // ---- 参数与输入 ----
  bool stdinOk = false;
  std::string stdinData = readFile(o.stdinPath, stdinOk);
  if (!stdinOk) { addErr("cannot read stdin file"); return finish(3); }
  fieldNum("stdinBytes", (long long)stdinData.size());

  // ---- AppContainer profile ----
  PSID sid = nullptr;
  HRESULT hrCreate = CreateAppContainerProfile(o.name.c_str(), o.name.c_str(),
                                               L"WP-D0 #357 AppContainer probe", nullptr, 0, &sid);
  fieldStr("profileCreateHr", hex32((unsigned long)hrCreate));
  fieldBool("profileCreateOk", hrCreate >= 0 && sid != nullptr);
  if (hrCreate < 0 || !sid) {
    addErr("CreateAppContainerProfile failed");
    return finish(4);
  }
  {
    LPWSTR sidStr = nullptr;
    if (ConvertSidToStringSidW(sid, &sidStr)) fieldStr("sid", toUtf8(sidStr));
    if (sidStr) LocalFree(sidStr);
  }

  std::wstring acFolder;
  // GetAppContainerFolderPath needs the SID string.
  {
    LPWSTR sidStr = nullptr;
    if (ConvertSidToStringSidW(sid, &sidStr)) {
      PWSTR folder = nullptr;
      HRESULT hrFolder = GetAppContainerFolderPath(sidStr, &folder);
      fieldStr("getAcFolderHr", hex32((unsigned long)hrFolder));
      if (hrFolder >= 0 && folder) acFolder = folder;
      if (folder) CoTaskMemFree(folder);
      LocalFree(sidStr);
    }
  }
  std::wstring packageFolder = getEnvW(L"LOCALAPPDATA") + L"\\Packages\\" + o.name;
  if (acFolder.empty()) acFolder = packageFolder + L"\\AC";
  fieldStr("acFolder", toUtf8(acFolder));
  fieldStr("packageFolder", toUtf8(packageFolder));
  fieldBool("acFolderExists", pathExists(acFolder));
  fieldBool("packageFolderExists", pathExists(packageFolder));
  fieldStr("acFolderDacl", readDaclSddl(acFolder));
  fieldStr("packageFolderDacl", readDaclSddl(packageFolder));

  // ---- Job Object ----
  HANDLE job = nullptr;
  bool jobSetOk = false, jobQueryOk = false;
  DWORD jobSetErr = 0, jobQueryErr = 0;
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION jobQuery{};
  if (!o.noJob) {
    job = CreateJobObjectW(nullptr, nullptr);
    if (!job) {
      addErr("CreateJobObject failed");
      return finish(5);
    }
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION jeli{};
    jeli.BasicLimitInformation.LimitFlags =
        JOB_OBJECT_LIMIT_ACTIVE_PROCESS | JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    jeli.BasicLimitInformation.ActiveProcessLimit = 1;
    // 明确不设 JOB_OBJECT_LIMIT_PROCESS_MEMORY / JOB_OBJECT_LIMIT_JOB_MEMORY。
    jeli.ProcessMemoryLimit = 0;
    jeli.JobMemoryLimit = 0;
    jobSetOk = SetInformationJobObject(job, JobObjectExtendedLimitInformation, &jeli,
                                       sizeof(jeli)) != 0;
    jobSetErr = jobSetOk ? 0 : GetLastError();
    fieldBool("jobSetOk", jobSetOk);
    if (!jobSetOk) { fieldNum("jobSetError", (long long)jobSetErr); addErr("SetInformationJobObject failed"); return finish(6); }
    jobQueryOk = QueryInformationJobObject(job, JobObjectExtendedLimitInformation, &jobQuery,
                                           sizeof(jobQuery), nullptr) != 0;
    jobQueryErr = jobQueryOk ? 0 : GetLastError();
    fieldBool("jobQueryOk", jobQueryOk);
    if (jobQueryOk) {
      fieldStr("jobLimitFlags", hex32(jobQuery.BasicLimitInformation.LimitFlags));
      fieldNum("jobActiveProcessLimit", (long long)jobQuery.BasicLimitInformation.ActiveProcessLimit);
      fieldNum("jobProcessMemoryLimitBytes", (long long)jobQuery.ProcessMemoryLimit);
      fieldNum("jobJobMemoryLimitBytes", (long long)jobQuery.JobMemoryLimit);
      fieldNum("jobPeakProcessMemoryUsed", (long long)jobQuery.PeakProcessMemoryUsed);
      fieldNum("jobPeakJobMemoryUsed", (long long)jobQuery.PeakJobMemoryUsed);
    } else {
      fieldNum("jobQueryError", (long long)jobQueryErr);
    }
  } else {
    fieldNull("jobLimitFlags");
  }

  // ---- Inheritable pipes (anonymous named-pipe objects) ----
  SECURITY_ATTRIBUTES sa{};
  sa.nLength = sizeof(sa);
  sa.bInheritHandle = TRUE;
  HANDLE inR = nullptr, inW = nullptr, outR = nullptr, outW = nullptr, errR = nullptr, errW = nullptr;
  auto closeAll = [&]() {
    if (inR) { CloseHandle(inR); inR = nullptr; }
    if (inW) { CloseHandle(inW); inW = nullptr; }
    if (outR) { CloseHandle(outR); outR = nullptr; }
    if (outW) { CloseHandle(outW); outW = nullptr; }
    if (errR) { CloseHandle(errR); errR = nullptr; }
    if (errW) { CloseHandle(errW); errW = nullptr; }
  };
  if (!CreatePipe(&inR, &inW, &sa, 0) || !CreatePipe(&outR, &outW, &sa, 0) ||
      !CreatePipe(&errR, &errW, &sa, 0)) {
    addErr("CreatePipe failed");
    closeAll();
    return finish(7);
  }
  // 只有子进程端保持可继承；父进程端显式去掉继承位（HandleList 再限一次白名单）。
  SetHandleInformation(inW, HANDLE_FLAG_INHERIT, 0);
  SetHandleInformation(outR, HANDLE_FLAG_INHERIT, 0);
  SetHandleInformation(errR, HANDLE_FLAG_INHERIT, 0);

  // ---- Environment block（受控、排序）----
  std::vector<std::pair<std::wstring, std::wstring>> envPairs;
  auto addEnv = [&](const std::wstring& name, const std::wstring& value) {
    std::wstring n = name, v = value;
    for (auto& p : envPairs) {
      if (_wcsicmp(p.first.c_str(), n.c_str()) == 0) { p.second = v; return; }
    }
    envPairs.emplace_back(n, v);
  };
  for (const auto& e : o.env) {
    size_t eq = e.find(L'=');
    if (eq == std::wstring::npos) continue;
    addEnv(e.substr(0, eq), e.substr(eq + 1));
  }
  if (getEnvW(L"SystemRoot").empty()) addEnv(L"SystemRoot", L"C:\\Windows");
  addEnv(L"windir", getEnvW(L"SystemRoot").empty() ? L"C:\\Windows" : getEnvW(L"SystemRoot"));
  // Fallbacks; run.mjs passes full explicit env, these only guard manual runs.
  std::wstring exeDir = o.exe;
  size_t slash = exeDir.find_last_of(L"\\/");
  if (slash != std::wstring::npos) exeDir = exeDir.substr(0, slash); else exeDir = L".";
  bool hasPath = false, hasTemp = false;
  for (const auto& p : envPairs) {
    if (_wcsicmp(p.first.c_str(), L"PATH") == 0) hasPath = true;
    if (_wcsicmp(p.first.c_str(), L"TEMP") == 0) hasTemp = true;
  }
  if (!hasPath) addEnv(L"PATH", exeDir + L";" + getEnvW(L"SystemRoot") + L"\\System32");
  if (!hasTemp) { addEnv(L"TEMP", getEnvW(L"SystemRoot") + L"\\Temp"); addEnv(L"TMP", getEnvW(L"SystemRoot") + L"\\Temp"); }
  std::sort(envPairs.begin(), envPairs.end(), [](const auto& a, const auto& b) {
    return _wcsicmp(a.first.c_str(), b.first.c_str()) < 0;
  });
  std::wstring envBlock;
  for (const auto& p : envPairs) { envBlock += p.first; envBlock.push_back(L'='); envBlock += p.second; envBlock.push_back(L'\0'); }
  envBlock.push_back(L'\0');

  // ---- STARTUPINFOEX + attributes ----
  SIZE_T attrSize = 0;
  InitializeProcThreadAttributeList(nullptr, 2, 0, &attrSize);
  LPPROC_THREAD_ATTRIBUTE_LIST attrList =
      (LPPROC_THREAD_ATTRIBUTE_LIST)HeapAlloc(GetProcessHeap(), 0, attrSize);
  if (!attrList) { addErr("HeapAlloc attrList failed"); closeAll(); return finish(8); }
  if (!InitializeProcThreadAttributeList(attrList, 2, 0, &attrSize)) {
    addErr("InitializeProcThreadAttributeList failed");
    HeapFree(GetProcessHeap(), 0, attrList);
    closeAll();
    return finish(8);
  }
  SECURITY_CAPABILITIES secCaps{};
  secCaps.AppContainerSid = sid;
  secCaps.Capabilities = nullptr;
  secCaps.CapabilityCount = 0;
  secCaps.Reserved = 0;
  BOOL attrOk = UpdateProcThreadAttribute(attrList, 0, PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,
                                          &secCaps, sizeof(secCaps), nullptr, nullptr);
  HANDLE inheritList[3] = {inR, outW, errW};
  if (attrOk) {
    attrOk = UpdateProcThreadAttribute(attrList, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
                                       inheritList, sizeof(inheritList), nullptr, nullptr);
  }
  if (!attrOk) {
    addErr("UpdateProcThreadAttribute failed err=" + std::to_string(GetLastError()));
    DeleteProcThreadAttributeList(attrList);
    HeapFree(GetProcessHeap(), 0, attrList);
    closeAll();
    return finish(8);
  }

  STARTUPINFOEXW six{};
  six.StartupInfo.cb = sizeof(STARTUPINFOEXW);
  six.StartupInfo.dwFlags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW;
  six.StartupInfo.wShowWindow = SW_HIDE;
  six.StartupInfo.hStdInput = inR;
  six.StartupInfo.hStdOutput = outW;
  six.StartupInfo.hStdError = errW;
  six.lpAttributeList = attrList;
  fieldNum("capabilityCount", 0);
  fieldStr("securityCapabilitiesAttribute", "PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES");
  fieldBool("handleListWhitelist", true);

  std::wstring cmd = quoteArg(o.exe);
  for (const auto& a : o.childArgs) { cmd.push_back(L' '); cmd += quoteArg(a); }
  fieldStr("commandLine", toUtf8(cmd));
  std::string argsJson = "[";
  for (size_t i = 0; i < o.childArgs.size(); i++) { if (i) argsJson += ","; argsJson += J(toUtf8(o.childArgs[i])); }
  argsJson += "]";
  field("args", argsJson);
  std::string envNames = "[";
  for (size_t i = 0; i < envPairs.size(); i++) { if (i) envNames += ","; envNames += J(toUtf8(envPairs[i].first)); }
  envNames += "]";
  field("envNames", envNames);

  DWORD flags = EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT | CREATE_NO_WINDOW |
                (o.noJob ? 0 : CREATE_SUSPENDED);
  if (o.noJob) flags &= ~CREATE_SUSPENDED;
  PROCESS_INFORMATION pi{};
  auto tCreate = steady_clock::now();
  BOOL created = CreateProcessW(o.exe.c_str(), cmd.data(), nullptr, nullptr, TRUE, flags,
                                envBlock.data(), o.cwd.c_str(), &six.StartupInfo, &pi);
  DWORD createErr = created ? 0 : GetLastError();
  fieldBool("createProcessOk", created != 0);
  fieldNum("createProcessMs", msSince(tCreate));
  if (!created) {
    fieldNum("createProcessError", (long long)createErr);
    addErr("CreateProcessW failed err=" + std::to_string(createErr));
    DeleteProcThreadAttributeList(attrList);
    HeapFree(GetProcessHeap(), 0, attrList);
    closeAll();
    return finish(9);
  }
  fieldNum("pid", (long long)pi.dwProcessId);
  fieldNum("tid", (long long)pi.dwThreadId);

  // ---- token 自省：权威确认子进程确为 AppContainer（而非只加了 Low IL）----
  HANDLE token = nullptr;
  if (OpenProcessToken(pi.hProcess, TOKEN_QUERY, &token)) {
    fieldBool("tokenOpenOk", true);
    auto queryToken = [&](TOKEN_INFORMATION_CLASS cls, std::vector<BYTE>& out) -> bool {
      DWORD size = 0;
      GetTokenInformation(token, cls, nullptr, 0, &size);
      if (size == 0) return false;
      out.resize(size);
      return GetTokenInformation(token, cls, out.data(), (DWORD)out.size(), &size) != 0;
    };
    {
      DWORD isAC = 0, len = 0;
      BOOL ok = GetTokenInformation(token, TokenIsAppContainer, &isAC, sizeof(isAC), &len);
      fieldBool("tokenIsAppContainer", ok && isAC != 0);
    }
    {
      std::vector<BYTE> b;
      if (queryToken(TokenAppContainerSid, b)) {
        auto* info = reinterpret_cast<TOKEN_APPCONTAINER_INFORMATION*>(b.data());
        if (info->TokenAppContainer) fieldStr("tokenAppContainerSid", toUtf8(sidToStringW(info->TokenAppContainer)));
        else fieldNull("tokenAppContainerSid");
      } else {
        fieldNull("tokenAppContainerSid");
      }
    }
    {
      std::vector<BYTE> b;
      if (queryToken(TokenCapabilities, b)) {
        auto* tg = reinterpret_cast<TOKEN_GROUPS*>(b.data());
        fieldNum("tokenCapabilityCount", (long long)tg->GroupCount);
        std::string arr;
        appendSidArray(arr, tg->GroupCount, reinterpret_cast<SID_AND_ATTRIBUTES*>(tg->Groups));
        field("tokenCapabilitySids", arr);
      } else {
        fieldNull("tokenCapabilityCount");
      }
    }
    {
      std::vector<BYTE> b;
      if (queryToken(TokenGroups, b)) {
        auto* tg = reinterpret_cast<TOKEN_GROUPS*>(b.data());
        fieldNum("tokenGroupCount", (long long)tg->GroupCount);
        std::string arr;
        appendSidArray(arr, tg->GroupCount, reinterpret_cast<SID_AND_ATTRIBUTES*>(tg->Groups));
        field("tokenGroupSids", arr);
      } else {
        fieldNull("tokenGroupCount");
      }
    }
    {
      std::vector<BYTE> b;
      if (queryToken(TokenPrivileges, b)) {
        auto* tp = reinterpret_cast<TOKEN_PRIVILEGES*>(b.data());
        fieldNum("tokenPrivilegeCount", (long long)tp->PrivilegeCount);
        std::string arr = "[";
        for (DWORD i = 0; i < tp->PrivilegeCount; i++) {
          wchar_t pname[256]; DWORD pn = 256;
          pname[0] = 0;
          LookupPrivilegeNameW(nullptr, &tp->Privileges[i].Luid, pname, &pn);
          if (i) arr += ",";
          arr += J(toUtf8(pname));
        }
        arr += "]";
        field("tokenPrivilegeNames", arr);
      } else {
        fieldNull("tokenPrivilegeCount");
      }
    }
    {
      std::vector<BYTE> b;
      if (queryToken(TokenIntegrityLevel, b)) {
        auto* ml = reinterpret_cast<TOKEN_MANDATORY_LABEL*>(b.data());
        fieldStr("tokenIntegritySid", toUtf8(sidToStringW(ml->Label.Sid)));
      } else {
        fieldNull("tokenIntegritySid");
      }
    }
    CloseHandle(token);
  } else {
    fieldBool("tokenOpenOk", false);
  }

  // 父进程里的子进程端副本可关掉；随后读端自然 EOF。
  CloseHandle(inR); inR = nullptr;
  CloseHandle(outW); outW = nullptr;
  CloseHandle(errW); errW = nullptr;
  DeleteProcThreadAttributeList(attrList);
  HeapFree(GetProcessHeap(), 0, attrList);

  bool assignedBeforeResume = false;
  DWORD assignErr = 0;
  if (!o.noJob) {
    assignedBeforeResume = AssignProcessToJobObject(job, pi.hProcess) != 0;
    if (!assignedBeforeResume) assignErr = GetLastError();
    fieldBool("assignOk", assignedBeforeResume);
    if (!assignedBeforeResume) fieldNum("assignError", (long long)assignErr);
    if (!assignedBeforeResume) {
      addErr("AssignProcessToJobObject failed err=" + std::to_string(assignErr));
      TerminateProcess(pi.hProcess, 1);
      WaitForSingleObject(pi.hProcess, 2000);
      CloseHandle(pi.hThread);
      CloseHandle(pi.hProcess);
      closeAll();
      return finish(10);
    }
    fieldBool("assignedBeforeResume", true);
    fieldNum("assignMs", msSince(tCreate));
  }

  DWORD resumeErr = 0;
  bool resumeOk = ResumeThread(pi.hThread) != (DWORD)-1;
  if (!resumeOk) resumeErr = GetLastError();
  fieldBool("resumeOk", resumeOk);
  if (!resumeOk) fieldNum("resumeError", (long long)resumeErr);
  CloseHandle(pi.hThread);

  // ---- stdio 线程：stdin 写配置；stdout/stderr 落盘 ----
  std::string outBuf, errBuf;
  std::atomic<bool> readySeen{false};
  std::atomic<long long> readyAtMs{-1};
  auto readPipe = [&](HANDLE h, std::string* dst) {
    char buf[8192];
    DWORD n = 0;
    while (ReadFile(h, buf, sizeof(buf), &n, nullptr) && n > 0) {
      dst->append(buf, n);
      if (dst->find("WP_D0_READY_FOR_JOB_CLOSE") != std::string::npos && !readySeen.load()) {
        readySeen.store(true);
        readyAtMs.store(msSince(tCreate));
      }
    }
  };
  std::thread tOut(readPipe, outR, &outBuf);
  std::thread tErr(readPipe, errR, &errBuf);
  std::thread tIn([&]() {
    size_t off = 0;
    while (off < stdinData.size()) {
      DWORD chunk = (DWORD)std::min<size_t>(32768, stdinData.size() - off);
      DWORD wrote = 0;
      if (!WriteFile(inW, stdinData.data() + off, chunk, &wrote, nullptr)) break;
      off += wrote;
      if (wrote == 0) break;
    }
    CloseHandle(inW); inW = nullptr;
  });

  // ---- Wait（含 ready→close job 的强杀试验）----
  bool timeoutHit = false;
  bool jobCloseTriggered = false;
  long long timeToExitAfterJobCloseMs = -1;
  auto tWait = steady_clock::now();
  for (;;) {
    if (jobCloseTriggered && timeToExitAfterJobCloseMs < 0) { /* placeholder */ }
    long long elapsed = msSince(tCreate);
    if (elapsed >= o.timeoutMs) { timeoutHit = true; break; }
    DWORD remaining = (DWORD)std::min<long long>(o.timeoutMs - elapsed, 50);
    DWORD wr = WaitForSingleObject(pi.hProcess, remaining);
    if (wr == WAIT_OBJECT_0) break;
    if (o.closeJobAfterReady && !jobCloseTriggered && job && readySeen.load()) {
      auto tClose = steady_clock::now();
      BOOL closed = CloseHandle(job);
      job = nullptr;
      jobCloseTriggered = closed != 0;
      if (closed) {
        DWORD w2 = WaitForSingleObject(pi.hProcess, 5000);
        timeToExitAfterJobCloseMs = (long long)duration_cast<milliseconds>(steady_clock::now() - tClose).count();
        if (w2 == WAIT_OBJECT_0) break;
        if (w2 == WAIT_TIMEOUT) { timeoutHit = true; break; }
      }
    }
  }
  fieldBool("timeoutHit", timeoutHit);
  fieldBool("jobCloseTriggered", jobCloseTriggered);
  if (jobCloseTriggered) {
    fieldNum("readySeenAtMs", readyAtMs.load());
    fieldNum("timeToExitAfterJobCloseMs", timeToExitAfterJobCloseMs);
  }
  fieldNum("waitMs", msSince(tWait));
  if (timeoutHit) {
    TerminateProcess(pi.hProcess, 137);
    WaitForSingleObject(pi.hProcess, 3000);
    fieldBool("terminatedOnTimeout", true);
  } else {
    fieldBool("terminatedOnTimeout", false);
  }
  DWORD exitCode = 0;
  GetExitCodeProcess(pi.hProcess, &exitCode);
  fieldNum("exitCode", (long long)exitCode);
  fieldBool("exitCodeIsZero", exitCode == 0);

  // 关闭 job（若仍在）会按 KILL_ON_JOB_CLOSE 清掉可能残留的子进程；正常路径进程已退出。
  if (job) { CloseHandle(job); job = nullptr; }
  CloseHandle(pi.hProcess); pi.hProcess = nullptr;

  tOut.join(); tErr.join(); tIn.join();
  closeAll();
  fieldNum("stdoutBytes", (long long)outBuf.size());
  fieldNum("stderrBytes", (long long)errBuf.size());
  writeFile(o.stdoutPath, outBuf);
  writeFile(o.stderrPath, errBuf);

  // ---- 清理 profile ----
  HRESULT hrDelete = DeleteAppContainerProfile(o.name.c_str());
  fieldStr("profileDeleteHr", hex32((unsigned long)hrDelete));
  fieldBool("profileDeleteOk", hrDelete >= 0);
  fieldBool("acFolderExistsAfterDelete", pathExists(acFolder));
  fieldBool("packageFolderExistsAfterDelete", pathExists(packageFolder));
  if (hrDelete < 0) addErr("DeleteAppContainerProfile failed");

  return finish(0);
}
