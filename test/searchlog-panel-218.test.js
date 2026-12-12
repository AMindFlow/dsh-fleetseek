// Refs #218 — 搜索记录面板、写域隔离与冲突重放测试（SRH-003/005/007）
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ROLE,
  SYNTH_KEY,
  fixtureEntries,
  makeSettingsState,
  withEnv,
  loadSection,
  settle,
  act,
  fire,
  one,
  byRole,
  allNodes,
  textOf,
  opsOf,
  applyOps,
  cardOrder,
  hoverHelpTip,
  openSearchLogList,
  SECTION_SLOT,
  importSelfRegister,
  makeLiveCtx,
} from "./helpers/settings-panel-v02.js";
import {
  ENTRY_CODES,
  CHAIN_CODES,
} from "./helpers/contract.js";
import {
  SEARCH_LOG_MAX,
  SEARCH_LOG_QUERY_MAX,
  SEARCH_LOG_CONFIG_KEYS,
  SKIPPED_MIN_BUDGET,
} from "../src/constants.js";
import {
  entrySource,
  helpConstantNames,
  helpConstantText,
  tooltipRegistryNames,
} from "./helpers/tooltip-copy-185.js";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const KEY_A = "sk-TEST-218-A";
const KEY_B = "sk-TEST-218-B";
const PROXY_URL_218 = "http://srh-user:srh-pass@proxy218.invalid:8080/secret-path?token=srh-token#srh-frag";
// #231（Refs #231）：结构层隐私负扫秘密集（原 STRUCT_SECRETS_226）随旧 O-SRH-005-10 格
// 迁至 test/searchlog-overlay-231.test.js（STRUCT_SECRETS_231，浮层渲染树负扫沿用同口径）。

let tagSeq = 0;

function sampleLogs() {
  return [
    {
      ts: 1_700_000_002_000,
      q: "第二次查询_池改道",
      end: "OK",
      ms: 35,
      hops: [
        {
          entryId: "tavily-a",
          name: "Tavily 主",
          type: "tavily",
          code: ENTRY_CODES.NETWORK,
          reason: "直连失败",
          out: 1,
          ms: 10,
          path: "直连",
        },
        {
          entryId: "pool-entry",
          name: "池条目",
          type: "openai",
          code: "OK",
          out: 3,
          ms: 25,
          path: "经全局代理",
          key: { index: 2, size: 3 },
        },
      ],
    },
    {
      ts: 1_700_000_001_000,
      q: "第一次查询_直连失败",
      end: CHAIN_CODES.UPSTREAM_FAILURES,
      ms: 14,
      hops: [
        {
          entryId: "bing-c",
          name: "Bing 公开",
          type: "bing",
          code: ENTRY_CODES.TIMEOUT,
          reason: "超时 14ms",
          out: 1,
          ms: 14,
          path: "直连",
        },
      ],
    },
  ];
}

function makeRichUser(overrides = {}) {
  return {
    entries: fixtureEntries(),
    useOfficialDeepSeekSearch: true,
    timeoutMs: 25000,
    handshakeTimeout: "relaxed",
    allowUnsandboxedPac: false,
    globalProxy: "SRH218_GLOBAL_PROXY_OLD",
    fetchTakeover: true,
    fetchEntries: [{ id: "fe-1", type: "tavily-extract", name: "Fetch 保留", enabled: true }],
    fetchOfficialFallback: true,
    unknownSentinel: { keep: 218 },
    searchLog: sampleLogs(),
    searchLogEnabled: false,
    ...overrides,
  };
}

async function openPanel(tag, state) {
  const view = await loadSection(`srh218-${tag}-${++tagSeq}`);
  const tree = await settle(view);
  return { view, tree };
}

function findModal(tree) {
  return allNodes(tree).find((n) => n?.props?.role === "alertdialog") ?? null;
}

function modalButtons(dlg) {
  return allNodes(dlg).filter((n) => n?.type === "button");
}

function leafLabel(n) {
  return typeof n?.children?.[0] === "string" ? n.children[0].trim() : textOf(n).trim();
}

function opTouchesSearchLog(op) {
  if (!op || !Array.isArray(op.path) || op.path.length === 0) return true;
  if (SEARCH_LOG_CONFIG_KEYS.includes(op.path[0])) return true;
  if (op.op === "set" && op.path.length === 1 && op.value && typeof op.value === "object") {
    if ("searchLog" in op.value || "searchLogEnabled" in op.value || "fetchLog" in op.value) return true;
  }
  return false;
}

function snapshotLogFields(state) {
  return {
    hasUserL: Object.hasOwn(state.user ?? {}, "searchLog"),
    userL: JSON.stringify(state.user?.searchLog),
    hasUserF: Object.hasOwn(state.user ?? {}, "fetchLog"),
    userF: JSON.stringify(state.user?.fetchLog),
    hasUserE: Object.hasOwn(state.user ?? {}, "searchLogEnabled"),
    userE: JSON.stringify(state.user?.searchLogEnabled),
    base: JSON.stringify(state.base ?? {}),
  };
}

function assertLogFieldsUnchanged(before, state, label) {
  assert.equal(Object.hasOwn(state.user ?? {}, "searchLog"), before.hasUserL, `${label}: user.searchLog 存在性不得改变`);
  assert.equal(JSON.stringify(state.user?.searchLog), before.userL, `${label}: user.searchLog 字节不得改变`);
  assert.equal(Object.hasOwn(state.user ?? {}, "fetchLog"), before.hasUserF, `${label}: user.fetchLog 存在性不得改变`);
  assert.equal(JSON.stringify(state.user?.fetchLog), before.userF, `${label}: user.fetchLog 字节不得改变`);
  assert.equal(Object.hasOwn(state.user ?? {}, "searchLogEnabled"), before.hasUserE, `${label}: user.searchLogEnabled 存在性不得改变`);
  assert.equal(JSON.stringify(state.user?.searchLogEnabled), before.userE, `${label}: user.searchLogEnabled 字节不得改变`);
  assert.equal(JSON.stringify(state.base ?? {}), before.base, `${label}: base 层字节不得改变`);
}

async function runSaveIsolationCase(name, state, runAction, { expectCredSet = false, verifySaved }) {
  const before = snapshotLogFields(state);
  await withEnv(state, async ({ fetchStub }) => {
    const { view, tree } = await openPanel(name, state);
    const mut0 = fetchStub.mutates().length;
    const cred0 = fetchStub.credentialSets().length;
    const afterTree = await runAction(view, tree, fetchStub);
    const newMutates = fetchStub.mutates().slice(mut0);
    const newCreds = fetchStub.credentialSets().slice(cred0);

    assert.equal(newMutates.length, 1, `${name}: 有效保存必须恰产生 1 次 mutate`);
    const ops = opsOf(newMutates[0]);
    assert.ok(ops.length >= 1, `${name}: ops 不得为空`);
    for (const op of ops) {
      assert.equal(opTouchesSearchLog(op), false, `${name}: ops 不得触碰 searchLog/searchLogEnabled，实得 ${JSON.stringify(op)}`);
    }

    if (expectCredSet) {
      assert.ok(newCreds.length >= 1, `${name}: 必须写入新凭据`);
      assert.ok(newCreds.at(-1).seq < newMutates[0].seq, `${name}: credentials/set 必须先于 settings/mutate`);
    } else {
      assert.equal(fetchStub.credentialCalls().length, 0, `${name}: 不得读写 credentials`);
    }

    assertLogFieldsUnchanged(before, state, name);
    verifySaved(state, afterTree, ops);
  });
}

// ═══════════════════════════════════════════════════════════════════════════════
// §3 SRH-003 容量上限、清理与开关（O-SRH-003-3 .. O-SRH-003-7）
// ═══════════════════════════════════════════════════════════════════════════════

test("O-SRH-003-3：点击清空记录 → 确认前零写；确认后 ops=[set searchLog [], set fetchLog []]、base 不复活、其他键逐字节不变（Refs #218/#273）", async () => {
  const baseLogs = [{ ts: 1_700_000_000_001, q: "继承旧记录", end: "OK", ms: 5, hops: [] }];
  const baseFetchLogs = [{ ts: 1_700_000_000_002, url: "https://fetch.example.test/base", end: "OK", leg: { kind: "official-direct" }, attempts: [{ leg: { kind: "official-direct" }, end: "OK", ms: 2 }], ms: 2, bodyBytes: 10 }];
  const userFetchLogs = [{ ts: 1_700_000_003_000, url: "https://fetch.example.test/user", end: "OK", leg: { kind: "official-direct" }, attempts: [{ leg: { kind: "official-direct" }, end: "OK", ms: 3 }], ms: 3, bodyBytes: 20 }];
  const state = makeSettingsState({
    base: { searchLog: structuredClone(baseLogs), fetchLog: structuredClone(baseFetchLogs), searchLogEnabled: true },
    user: makeRichUser({ searchLogEnabled: true, fetchLog: structuredClone(userFetchLogs) }),
  });
  const sentinelSnapshot = Object.fromEntries(
    Object.entries(state.user)
      .filter(([k]) => k !== "searchLog" && k !== "fetchLog")
      .map(([k, v]) => [k, JSON.stringify(v)]),
  );
  const baseSnapshot = JSON.stringify(state.base);

  await withEnv(state, async ({ fetchStub }) => {
    const { view, tree: tree0 } = await openPanel("003-3", state);
    const tree = await openSearchLogList(view, tree0); // ⑦a：调用记录控件已移入视图——先开层
    assert.equal(byRole(tree, ROLE.searchLogRow).length, 3, "初始应呈现 2 search + 1 fetch 共 3 条历史行");

    const clearBtn = one(tree, ROLE.searchLogClear);
    let t = await act(view, () => fire(clearBtn, "onClick"));
    const dlg = findModal(t);
    assert.ok(dlg, "点击清空记录后必须弹出确认框 role=alertdialog");
    assert.equal(dlg.props["aria-modal"], "true");
    assert.equal(fetchStub.mutates().length, 0, "确认前不得发送 mutate");
    assert.equal(state.user.searchLog.length, 2, "确认前 searchLog 不得改动");
    assert.equal(state.user.fetchLog.length, 1, "确认前 fetchLog 不得改动");

    const confirmBtn = one(dlg, ROLE.searchLogConfirmClear);
    assert.ok(String(confirmBtn.props.className).includes("sc-button-danger"), "确认清空钮必须含 sc-button-danger");
    assert.ok(String(confirmBtn.props.className).includes("sc-delete-confirm"), "确认清空钮必须含 sc-delete-confirm");

    t = await act(view, () => fire(confirmBtn, "onClick"));
    assert.equal(findModal(t), null, "确认清空后弹窗须关闭");
    assert.equal(fetchStub.mutates().length, 1, "确认清空须恰发出 1 次 mutate");
    const call = fetchStub.mutates()[0];
    assert.equal(call.body?.payload?.args?.ns, "search-chain");
    assert.equal(typeof call.body?.payload?.args?.expectedRevision, "number");
    assert.deepEqual(
      opsOf(call),
      [
        { op: "set", path: ["searchLog"], value: [] },
        { op: "set", path: ["fetchLog"], value: [] },
      ],
      "必须一次 mutate 以 set [] 同时清空两池（不得用 unset 致 base 复活）",
    );
    assert.deepEqual(state.user.searchLog, [], "读回与持久 user.searchLog 必须为空数组");
    assert.deepEqual(state.user.fetchLog, [], "读回与持久 user.fetchLog 必须为空数组");
    assert.equal(JSON.stringify(state.base), baseSnapshot, "base 层不得被修改");

    for (const [k, raw] of Object.entries(sentinelSnapshot)) {
      assert.equal(JSON.stringify(state.user[k]), raw, `其他配置键 ${k} 必须逐字节不变`);
    }
    assert.equal(byRole(t, ROLE.searchLogRow).length, 0, "清空后历史行数为 0");
    assert.ok(one(t, ROLE.searchLogEmpty), "清空后须呈空态提示");
  });
});

test("O-SRH-003-4：清空确认弹窗取消 / × / Escape 三格均零 mutate 且保留历史与配置（Refs #218）", async () => {
  const closeModes = [
    {
      name: "点击取消按钮",
      triggerClose: (dlg) => {
        const cancel = modalButtons(dlg).find((b) => leafLabel(b) === "取消");
        assert.ok(cancel, "确认框须有「取消」按钮");
        fire(cancel, "onClick");
      },
    },
    {
      name: "点击右上角 ×",
      triggerClose: (dlg) => {
        const xBtn = modalButtons(dlg).find((b) => leafLabel(b) === "×" || b.props["aria-label"] === "关闭");
        assert.ok(xBtn, "确认框须有 × 关闭按钮");
        fire(xBtn, "onClick");
      },
    },
    {
      name: "按 Escape 键",
      triggerClose: (dlg) => {
        fire(dlg, "onKeyDown", { key: "Escape", preventDefault() {}, stopPropagation() {} });
      },
    },
  ];

  for (const mode of closeModes) {
    const state = makeSettingsState({ user: makeRichUser({ searchLogEnabled: true }) });
    const beforeUser = JSON.stringify(state.user);
    await withEnv(state, async ({ fetchStub }) => {
      const { view, tree: tree0 } = await openPanel(`003-4-${mode.name}`, state);
      const tree = await openSearchLogList(view, tree0); // ⑦a：先开列表浮层
      let t = await act(view, () => fire(one(tree, ROLE.searchLogClear), "onClick"));
      const dlg = findModal(t);
      assert.ok(dlg, `${mode.name}: 弹窗必须开启`);
      t = await act(view, () => mode.triggerClose(dlg));
      assert.equal(findModal(t), null, `${mode.name}: 弹窗须关闭`);
      assert.equal(fetchStub.mutates().length, 0, `${mode.name}: 必须零 mutate`);
      assert.equal(JSON.stringify(state.user), beforeUser, `${mode.name}: searchLog/searchLogEnabled 及其他配置不得变化`);
      assert.equal(byRole(t, ROLE.searchLogRow).length, 2, `${mode.name}: 历史行应保持完整`);
    });
  }
});

test("O-SRH-003-5：searchLogEnabled 开关默认开不实体化、拨关/拨开单键落盘、base/user 优先序（Refs #218）", async () => {
  // 1) 缺省（省略 searchLogEnabled）且 searchLog 存在：checked=true、不实体化、拨关→拨开各恰 1 mutate
  const state = makeSettingsState({
    user: {
      entries: fixtureEntries(),
      useOfficialDeepSeekSearch: true,
      timeoutMs: 25000,
      searchLog: sampleLogs(),
    },
  });
  await withEnv(state, async ({ fetchStub }) => {
    const { view, tree: tree0 } = await openPanel("003-5-default", state);
    const tree = await openSearchLogList(view, tree0); // ⑦a：先开列表浮层
    const sw = one(tree, ROLE.searchLogEnabled);
    assert.equal(sw.props.checked, true, "缺省必须呈现 checked=true");
    assert.equal(sw.props["aria-checked"], true);
    assert.equal(fetchStub.mutates().length, 0, "打开面板零 mutate");
    assert.equal(Object.hasOwn(state.user, "searchLogEnabled"), false, "缺省态不得实体化 searchLogEnabled");

    const beforeLogs = JSON.stringify(state.user.searchLog);
    // 拨关
    let t = await act(view, () => fire(sw, "onChange", { target: { checked: false }, currentTarget: { checked: false } }));
    assert.equal(fetchStub.mutates().length, 1);
    assert.deepEqual(opsOf(fetchStub.mutates()[0]), [{ op: "set", path: ["searchLogEnabled"], value: false }]);
    assert.equal(one(t, ROLE.searchLogEnabled).props.checked, false);
    assert.ok(one(t, ROLE.searchLogDisabled), "关闭态必须渲染禁用提示");
    assert.equal(JSON.stringify(state.user.searchLog), beforeLogs, "拨关不得改写 searchLog");

    // 拨开
    t = await act(view, () => fire(one(t, ROLE.searchLogEnabled), "onChange", { target: { checked: true }, currentTarget: { checked: true } }));
    assert.equal(fetchStub.mutates().length, 2);
    assert.deepEqual(opsOf(fetchStub.mutates()[1]), [{ op: "set", path: ["searchLogEnabled"], value: true }]);
    assert.equal(one(t, ROLE.searchLogEnabled).props.checked, true);
    assert.equal(byRole(t, ROLE.searchLogDisabled).length, 0);
    assert.equal(JSON.stringify(state.user.searchLog), beforeLogs, "拨开不得改写 searchLog");
  });

  // 2) base/user 覆盖优先序
  const priorityCases = [
    { base: { searchLogEnabled: false }, user: { entries: fixtureEntries() }, expected: false },
    { base: { searchLogEnabled: false }, user: { entries: fixtureEntries(), searchLogEnabled: true }, expected: true },
    { base: { searchLogEnabled: true }, user: { entries: fixtureEntries(), searchLogEnabled: false }, expected: false },
  ];
  for (const pc of priorityCases) {
    await withEnv(makeSettingsState({ base: pc.base, user: pc.user }), async () => {
      const { view, tree: tree0 } = await openPanel("003-5-prio", {});
      const tree = await openSearchLogList(view, tree0); // ⑦a：先开列表浮层
      assert.equal(one(tree, ROLE.searchLogEnabled).props.checked, pc.expected);
    });
  }
});

test("O-SRH-003-6：有记录态 / 空态 / 关闭态三态均披露最近至多 200 条上限口径（Refs #218）", async () => {
  const cases = [
    { label: "有记录态", user: { entries: fixtureEntries(), searchLog: sampleLogs() } },
    { label: "空态", user: { entries: fixtureEntries(), searchLog: [] } },
    { label: "关闭态", user: { entries: fixtureEntries(), searchLogEnabled: false, searchLog: [] } },
  ];

  for (const c of cases) {
    await withEnv(makeSettingsState({ user: c.user }), async () => {
      const { view, tree: tree0 } = await openPanel(`003-6-${c.label}`, {});
      const tree = await openSearchLogList(view, tree0); // ⑦a：先开列表浮层
      const opened = await hoverHelpTip(view, tree, ROLE.searchLogLimitHelp, ROLE.searchLogLimitDisclosure);
      const secText = textOf(one(opened.tree, ROLE.searchLogSection));
      assert.ok(secText.includes(String(SEARCH_LOG_MAX)), `${c.label}: 必须包含上限数字 200`);
      assert.ok(secText.includes("最近") || secText.includes("至多"), `${c.label}: 必须包含「最近」或「至多」口径`);
    });
  }
});

test("O-SRH-003-7：deferMutate 在途禁用防连点；拒绝后 L 不变、呈 role=alert 且可重试成功（Refs #218）", async () => {
  // 1) 开关保存拒绝 → 重试成功
  const stToggle = makeSettingsState({
    deferMutate: true,
    mutateMode: "save-failed",
    user: makeRichUser({ searchLogEnabled: true }),
  });
  const beforeLogs = JSON.stringify(stToggle.user.searchLog);
  await withEnv(stToggle, async ({ fetchStub }) => {
    const { view, tree: tree0 } = await openPanel("003-7-toggle", stToggle);
    const tree = await openSearchLogList(view, tree0); // ⑦a：先开列表浮层
    fire(one(tree, ROLE.searchLogEnabled), "onChange", { target: { checked: false } });
    const busyTree = await settle(view);
    assert.equal(fetchStub.pendingMutates(), 1, "开关提交应挂起 1 个 mutate");
    assert.equal(one(busyTree, ROLE.searchLogEnabled).props.disabled, true, "在途期间开关须 disabled");
    assert.equal(one(busyTree, ROLE.searchLogClear).props.disabled, true, "在途期间清空钮须 disabled");
    assert.equal(one(busyTree, ROLE.searchLogRefresh).props.disabled, true, "在途期间刷新钮须 disabled");

    // 尝试连点不得发第 2 个 mutate
    fire(one(busyTree, ROLE.searchLogEnabled), "onChange", { target: { checked: true } });
    assert.equal(fetchStub.mutates().length, 1, "在途连点不得发出第 2 次 mutate");

    // 释放拒绝回包
    fetchStub.releaseMutate();
    const errTree = await settle(view);
    assert.equal(one(errTree, ROLE.searchLogEnabled).props.disabled, false, "失败后解锁");
    assert.ok(byRole(errTree, ROLE.saveError).length >= 1, "失败后必须呈 role=alert 错误");
    assert.equal(JSON.stringify(stToggle.user.searchLog), beforeLogs, "失败不得改动 searchLog");
    assert.equal(stToggle.user.searchLogEnabled, true, "失败不得改写 searchLogEnabled");

    // 恢复 ok 后可重试成功
    stToggle.deferMutate = false;
    stToggle.mutateMode = "ok";
    const okTree = await act(view, () => fire(one(errTree, ROLE.searchLogEnabled), "onChange", { target: { checked: false } }));
    assert.equal(fetchStub.mutates().length, 2);
    assert.equal(stToggle.user.searchLogEnabled, false);
    assert.equal(one(okTree, ROLE.searchLogEnabled).props.checked, false);
  });

  // 2) 清空确认拒绝 → 不得假报已清空、保留记录且可重试
  const stClear = makeSettingsState({
    deferMutate: true,
    mutateMode: "save-failed",
    user: makeRichUser({ searchLogEnabled: true }),
  });
  await withEnv(stClear, async ({ fetchStub }) => {
    const { view, tree: tree0 } = await openPanel("003-7-clear", stClear);
    const tree = await openSearchLogList(view, tree0); // ⑦a：先开列表浮层
    let t = await act(view, () => fire(one(tree, ROLE.searchLogClear), "onClick"));
    const confirmBtn = one(t, ROLE.searchLogConfirmClear);
    fire(confirmBtn, "onClick");
    const busyTree = await settle(view);
    assert.equal(fetchStub.pendingMutates(), 1);
    assert.equal(one(busyTree, ROLE.searchLogConfirmClear).props.disabled, true, "在途确认钮须 disabled");

    fetchStub.releaseMutate();
    const errTree = await settle(view);
    assert.ok(byRole(errTree, ROLE.saveError).length >= 1, "清空失败须呈 role=alert");
    assert.equal(stClear.user.searchLog.length, 2, "清空失败不得清掉持久 searchLog");
    assert.equal(byRole(errTree, ROLE.searchLogRow).length, 2, "清空失败不得伪报空态");
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// §5 SRH-005 呈现、刷新与无轮询钉（O-SRH-005-1 .. O-SRH-005-12；Refs #226 改版：
// 限高流水列表＋详情两态——「展开/全貌」全文=点「详情」进详情视图，原地展开废止。
// Refs #231 目检三驳再改版：详情两态 → 独立遮罩浮层——O-SRH-005-10/11/12 三格迁移至
// test/searchlog-overlay-231.test.js（浮层改版）；本格文件保留列表态/呈现/计数钉并
// 改版行三列纯文本＋终态色三档矩阵＋行整体容器 CSS 钉＋frozen-copy「返回」退役。）
// ═══════════════════════════════════════════════════════════════════════════════

test("O-SRH-005-1（⑧ 视图化改版）：设置视图在场时 section/流水行/聚合卡零节点（负钉）；入口钮「搜索记录」逐字；点开后 section 在 searchlog-view 子树内＋设置内容负钉（条目卡缺席）；「← 返回」回设置视图（字面逐字＋复现正钉＋section 负钉回归）（Refs #218/#231 ⑦a/⑧b/⑧d）", async () => {
  const state = makeSettingsState({ user: makeRichUser({ searchLogEnabled: true }) });
  await withEnv(state, async () => {
    const view = await loadSection("005-1");
    assert.equal(view.h.injects.filter((x) => x.name === "settings.section").length, 1, "不得另行注册第二张 section");
    const tree = await settle(view);

    // ⑧d（⑦a 负钉继承）：设置视图在场时设置页本体零搜索记录内容——section/流水行/聚合卡/流水容器全零节点在场。
    assert.equal(byRole(tree, ROLE.searchLogSection).length, 0, "⑧d：未开搜索记录视图时 searchlog-section 必须零节点在场");
    assert.equal(byRole(tree, ROLE.searchLogRow).length, 0, "⑧d：未开搜索记录视图时流水行必须零节点在场");
    assert.equal(byRole(tree, ROLE.searchLogAggregate).length, 0, "⑧d：未开搜索记录视图时聚合卡必须零节点在场");
    assert.equal(byRole(tree, ROLE.searchLogList).length, 0, "⑧d：未开搜索记录视图时流水容器必须零节点在场");

    // ⑧a 入口钮：面板一级标题行「调用记录」按钮（SRH-010/#273 改名）——data-role=searchlog-open、文本逐字、两件套类名。
    //（⑧a 贴邻排布＝台架 G14 rect 闸；假树无 rect 语义不钉——此仅钉字面/类名面。）
    const openBtn = one(tree, ROLE.searchLogOpen);
    assert.equal(leafLabel(openBtn), "调用记录", "⑧a/SRH-010：入口钮文本必须逐字「调用记录」（冻结正字面，Refs #273）");
    const openCls = String(openBtn.props.className || "").split(/\s+/);
    assert.ok(openCls.includes("sc-button") && openCls.includes("sc-button-secondary"), "⑧a：入口钮须用 sc-button sc-button-secondary 两件套");

    // 旧区控件顺序未变（设置页本体零搜索记录内容，旧区纪律继承）
    assert.deepEqual(cardOrder(tree), fixtureEntries().map((e) => e.id));

    // ⑧b：点入口钮开视图——设置视图整体被搜索记录视图 DOM 替换（helper 断言 view 恰 1＋设置负钉
    // searchlog-open/sc-description 零节点）；开层后核心 ROLE 全覆盖且唯一可定位。
    const opened = await openSearchLogList(view, tree);
    // ⑧b 视图态负钉（设置内容缺席）：条目卡区亦被 DOM 替换缺席（入口钮/描述行 helper 内已断言零）。
    assert.equal(byRole(opened, ROLE.card).length, 0, "⑧b：视图态条目卡区必须零节点（设置内容 DOM 替换非隐藏）");
    for (const r of [
      ROLE.searchLogSection,
      ROLE.searchLogTitle,
      ROLE.searchLogEnabled,
      ROLE.searchLogRefresh,
      ROLE.searchLogClear,
      ROLE.searchLogList,
      ROLE.searchLogBillingHelp,
      ROLE.searchLogOfficialHelp,
      ROLE.searchLogLimitHelp,
    ]) {
      assert.equal(byRole(opened, r).length, 1, `开层后 ROLE ${r} 必须恰好 1 个`);
    }
    const rows = byRole(opened, ROLE.searchLogRow);
    assert.equal(rows.length, 2);
    // 多行行锚点需具备稳定区分属性（如 data-record-id / data-ts / data-entry-id）
    const rowIds = rows.map((r) => r.props["data-record-id"] ?? r.props["data-ts"] ?? r.props.id ?? r.key);
    assert.equal(new Set(rowIds.filter((x) => x !== undefined && x !== null)).size, 2, "多条历史行必须具有可唯一区分的定位属性");
    // Refs #226（O-SRH-005-1/10）：每行「详情」按钮恰 1 枚且 data-record-id 与行一致（稳定可定位）
    for (const row of rows) {
      const btns = byRole(row, ROLE.searchLogDetail);
      assert.equal(btns.length, 1, "每行必须恰 1 个「详情」按钮");
      assert.equal(btns[0].props["data-record-id"], row.props["data-record-id"], "详情按钮 data-record-id 必须与所在行一致");
    }
    // ⑧b 返回按钮：视图首行居左，冻结字面「← 返回」逐字＋两件套同形声明集。
    const backBtn = one(opened, ROLE.searchLogBack);
    assert.equal(leafLabel(backBtn), "← 返回", "⑧b：返回按钮字面必须逐字「← 返回」（icon glyph＋文本，冻结正字面）");
    const backCls = String(backBtn.props.className || "").split(/\s+/);
    assert.ok(backCls.includes("sc-button") && backCls.includes("sc-button-secondary"), "⑧b：返回按钮须两件套同形声明集");

    // ⑧b：「← 返回」回设置视图——section（整块）随视图离场（负钉回归）；设置视图复现（正钉：入口钮＋描述行再现）。
    const closedTree = await act(view, () => fire(backBtn, "onClick"));
    assert.equal(byRole(closedTree, ROLE.searchLogSection).length, 0, "⑧b：回设置视图后 searchlog-section 必须离场（负钉回归）");
    assert.equal(byRole(closedTree, ROLE.searchLogView).length, 0, "⑧b：回设置视图后 searchlog-view 必须离场");
    assert.equal(byRole(closedTree, ROLE.searchLogOpen).length, 1, "⑧b：回设置视图后入口钮必须再现（视图复现正钉）");
    const descsBack = allNodes(closedTree).filter(
      (n) => typeof n?.props?.className === "string" && n.props.className.split(/\s+/).includes("sc-description"),
    );
    assert.ok(descsBack.length >= 1, "⑧b：回设置视图后描述行必须再现（视图复现正钉）");
  });
});

test("O-SRH-005-17（⑧b 修注）：视图态反馈槽跨视图共用——saveError 入 searchlog-view 子树可达（报错面不可吞）（Refs #231）", async () => {
  // ⑧b 修注（lead 裁 5ab99e1＋agy 实现 5be17f7）：反馈槽（savedNode/sectionErrorNode）入视图根
  //（视图根＝返回行→savedNode→sectionErrorNode→section）——视图态保存报错可达（报错面不可吞，
  // 违红线修正）。src 已含，红先行无必要——结构＋行为钉（⑦ 先例）：视图态触发保存失败，
  // saveError 必须为 searchlog-view 后代。saveStatus 共用 savedNode 槽（同机制）。
  const state = makeSettingsState({ user: makeRichUser({ searchLogEnabled: true }) });
  await withEnv(state, async () => {
    const view = await loadSection("005-17");
    const tree = await settle(view);
    const opened = await openSearchLogList(view, tree); // 视图态
    // 视图态触发保存失败 → saveError（⑧b 修注：反馈槽入视图根）
    state.mutateMode = "save-failed";
    const t = await act(view, () => fire(one(opened, ROLE.searchLogEnabled), "onChange", { target: { checked: false } }));
    state.mutateMode = "ok";
    const errNodes = byRole(t, ROLE.saveError);
    assert.ok(errNodes.length >= 1, "视图态保存失败必须呈 saveError（报错面不可吞）");
    const viewNode = one(t, ROLE.searchLogView);
    assert.ok(allNodes(viewNode).includes(errNodes[0]), "⑧b 修注：saveError 必须入 searchlog-view 子树可达（反馈槽跨视图共用）");
  });
});

test("O-SRH-005-2（⑦改版）：行序 ts 降序＋行字段（时刻/标题/最终供应商四态精确值钉/终态/详情钮）＋负钉零逐跳面＋空态＋max-height 限高退役负钉（Refs #218/#226/#231）", async () => {
  const q160 = "字".repeat(SEARCH_LOG_QUERY_MAX);
  assert.equal(Array.from(q160).length, 160);
  // Oracle O-SRH-005-2 修订素材（e9a3c6d/c9b6f8c）：4 记录=成功2跳(末OK跳有名，两跳皆OK以别首个/末个)/
  // 失败0跳/空成功1跳(无OK跳)/空成功2跳(两个异名OK空返回跳——真实链形态：首跳成功空返回续轮再空，
  // failed=0→OK_EMPTY；失败跳与OK_EMPTY互斥，terminalResult failed===0 分界，勿造混合形)，含 160 字符 q。
  // 同形格（#176 纪律，并入本用例不新增格号）：「失败终态携 OK 跳」=末 OK 跳条目名——真实链可达
  //（OK 空返回跳后续条目失败→CHAIN_UPSTREAM_FAILURES；terminalResult failed>0 拒绝路），解耦句全矩阵观测。
  // 故意乱序存入，断言面板按 ts 降序展示
  const logs = [
    { ts: 1_700_000_001_000, q: "中间_失败记录", end: CHAIN_CODES.NOT_CONFIGURED, ms: 1, hops: [] },
    {
      // 成功 2 跳且两跳皆 OK（链事实可达：空返回 OK 跳续轮→末跳成功有结果）——区分首个/末个 OK 跳
      ts: 1_700_000_005_000,
      q: q160,
      end: "OK",
      ms: 42,
      hops: [
        { entryId: "e1", name: "空返回首跳条目", type: "tavily", code: "OK", out: 1, ms: 12, path: "直连" },
        { entryId: "e2", name: "成功末跳条目", type: "openai", code: "OK", out: 2, ms: 30, path: "经全局代理" },
      ],
    },
    {
      // 空成功 1 跳（无 OK 跳）：预算下限沉默分支族——resolve 空 sources 一律 OK_EMPTY（O-SRH-001-3 对照）
      ts: 1_700_000_002_000,
      q: "早期_空结果",
      end: "OK_EMPTY",
      ms: 8,
      hops: [{ entryId: "e3", name: "预算下限条目", type: "bing", code: SKIPPED_MIN_BUDGET, reason: "低于预算下限", out: 0, ms: 0, path: "直连" }],
    },
    {
      // 空成功携 2 个异名 OK 空返回跳（真实链形态）：末 OK 跳名＝「空返回二号」——列与终态解耦格
      ts: 1_700_000_004_000,
      q: "空成功携OK跳",
      end: "OK_EMPTY",
      ms: 11,
      hops: [
        { entryId: "e4", name: "空返回一号", type: "openai", code: "OK", out: 1, ms: 5, path: "直连" },
        { entryId: "e5", name: "空返回二号", type: "openai", code: "OK", out: 1, ms: 6, path: "直连" },
      ],
    },
    {
      // 同形格：失败终态携 OK 跳（OK 空返回跳后续条目失败→failed>0 拒绝路，真实链可达）
      ts: 1_700_000_003_000,
      q: "失败终态携OK跳",
      end: CHAIN_CODES.UPSTREAM_FAILURES,
      ms: 21,
      hops: [
        { entryId: "e6", name: "空返回OK条目", type: "tavily", code: "OK", out: 1, ms: 8, path: "直连" },
        { entryId: "e7", name: "后续失败条目", type: "bing", code: ENTRY_CODES.NETWORK, reason: "连接拒绝_合成", out: 1, ms: 13, path: "直连" },
      ],
    },
  ];
  const state = makeSettingsState({ user: makeRichUser({ searchLog: logs, searchLogEnabled: true }) });
  const beforeStr = JSON.stringify(state.user.searchLog);

  // 单元格精确定位（净室审阅整改 P0-1 配套）：供应商列以 data-final-provider 单元格钉精确值——
  // 整行 textOf includes 不算钉（变异写死须杀死，审阅变异①）
  const providerCellOf = (row) => {
    const cells = allNodes(row).filter((n) => n.props?.["data-final-provider"] !== undefined);
    assert.equal(cells.length, 1, "每行必须恰 1 个最终供应商单元格");
    return cells[0];
  };
  const titleCellOf = (row) => {
    const cells = allNodes(row).filter((n) => typeof n?.props?.className === "string" && n.props.className.split(/\s+/).includes("sc-card-name"));
    assert.equal(cells.length, 1, "每行必须恰 1 个查询标题单元格");
    return cells[0];
  };
  const endCellOf = (row) => {
    const cells = allNodes(row).filter((n) => n.props?.["data-end"] !== undefined);
    assert.equal(cells.length, 1, "每行必须恰 1 个终态徽标");
    return cells[0];
  };

  await withEnv(state, async ({ fetchStub }) => {
    const { view, tree: tree0 } = await openPanel("005-2", state);
    const tree = await openSearchLogList(view, tree0); // ⑦a：先开列表浮层

    // ⑦a/⑦b（Refs #231 第五轮返工）：流水列表限高容器纪律退役——max-height 内联废止，
    // 改翻页容器（⑦b，翻页格见 searchlog-overlay-231.test.js）。负钉：内联不再携 max-height。
    const list = one(tree, ROLE.searchLogList);
    const listStyle = list.props.style ?? {};
    assert.equal(listStyle.maxHeight, undefined, "⑦a：流水容器内联 max-height 必须退役（限高纪律→翻页容器 ⑦b）");

    const rows = byRole(tree, ROLE.searchLogRow);
    assert.equal(rows.length, 5);

    // 行序 ts 降序（data-ts 精确值钉）：5000 → 4000 → 3000 → 2000 → 1000
    assert.deepEqual(rows.map((r) => r.props["data-ts"]), [
      1_700_000_005_000, 1_700_000_004_000, 1_700_000_003_000, 1_700_000_002_000, 1_700_000_001_000,
    ], "行序必须 ts 降序（data-ts 精确值钉）");

    // 查询标题单元格=存储文本精确值（160 字符 q 全文在场；视觉截断归 CSS ellipsis，树面不截）
    const expectedTitles = [q160, "空成功携OK跳", "失败终态携OK跳", "早期_空结果", "中间_失败记录"];
    rows.forEach((row, i) => {
      assert.equal(textOf(titleCellOf(row)), expectedTitles[i], `第 ${i + 1} 行查询标题单元格必须等于存储 q 精确值`);
    });

    // 最终供应商四态精确值钉（O-SRH-005-2 修订，lead 裁 2026-12-04：列与终态解耦，纯跳判据）：
    // 成功行=末 OK 跳条目名（两跳皆 OK 以别首/末）/空成功携 OK 跳行=末 OK 跳条目名（两异名 OK 跳以别首/末）/
    // 失败终态携 OK 跳行=末 OK 跳条目名（同形格）/空成功无 OK 跳行「—」/失败 0 跳行「—」
    const expectedProviders = ["成功末跳条目", "空返回二号", "空返回OK条目", "—", "—"];
    rows.forEach((row, i) => {
      const cell = providerCellOf(row);
      assert.equal(cell.props["data-final-provider"], expectedProviders[i], `第 ${i + 1} 行最终供应商单元格精确值（data-final-provider）`);
      assert.equal(textOf(cell), expectedProviders[i], `第 ${i + 1} 行最终供应商单元格渲染文本=精确值（整行 includes 不算钉，变异写死须杀死）`);
    });

    // 终态徽标精确值（终态差异由终态徽标承载）
    const endLabelsByRow = ["成功", "空结果", "全部失败", "空结果", "未配置"];
    rows.forEach((row, i) => {
      assert.equal(textOf(endCellOf(row)), endLabelsByRow[i], `第 ${i + 1} 行终态徽标精确值`);
    });

    // 每行详情按钮；「N 跳」「Nms」徽标不在允许字段内（撤下）
    rows.forEach((row, i) => {
      const rowText = textOf(row);
      const btns = byRole(row, ROLE.searchLogDetail);
      assert.equal(btns.length, 1, "每行必须恰 1 个「详情」按钮");
      assert.equal(leafLabel(btns[0]), "详情", "详情按钮文案必须恰为「详情」（冻结正字面六→八）");
      assert.equal(btns[0].props["data-record-id"], row.props["data-record-id"], "详情按钮逐行携 data-record-id 稳定定位");
      assert.equal(/\d+ 跳/.test(rowText), false, `第 ${i + 1} 行不得出现「N 跳」徽标（#226 允许字段不含跳数）`);
      assert.equal(/\d+ms/.test(rowText), false, `第 ${i + 1} 行不得出现「Nms」徽标（#226 允许字段不含行耗时）`);
    });

    // #231（Refs #231 目检三驳改版）：时刻/供应商/终态三列撤 sc-type-badge 描边徽标改纯文本
    //（描边盒＝输入框观感，用户直令根除）；#286 方案 B 仅新增显式 searchlog-kind-badge 类型标签，
    // 因此排除该新标签后仍钉原三列零徽标，不放宽其他节点。聚合卡徽标族不受本钉约束。
    rows.forEach((row, i) => {
      const badgeCount = allNodes(row).filter(
        (n) => n?.props?.["data-role"] !== "searchlog-kind-badge" && typeof n?.props?.className === "string" && n.props.className.split(/\s+/).includes("sc-type-badge"),
      ).length;
      assert.equal(badgeCount, 0, `第 ${i + 1} 行：三定宽列仍必须零 sc-type-badge 纯文本（#231；排除 #286 类型标签）`);
    });

    // 负钉（O-SRH-005-2 修订）：列表态逐跳明细节点数=0——聚合卡与流水行均无原地展开面
    assert.equal(byRole(tree, ROLE.searchLogHop).length, 0, "列表态 hop 明细节点数必须为 0（原地展开废止）");
    assert.equal(byRole(tree, "searchlog-expand").length, 0, "旧锚 searchlog-expand 退役（字面串查询）");
    const secText = textOf(one(tree, ROLE.searchLogSection));
    assert.equal(secText.includes("全貌"), false, "「全貌」文案退役（冻结正字面改「详情」）");
    assert.equal(secText.includes("收起"), false, "「收起」文案退役");
    assert.equal(/\d+ 跳/.test(secText), false, "区块内不得再有「N 跳」徽标（撤下）");

    // 列表态渲染零请求零存储改动
    assert.equal(fetchStub.mutates().length, 0, "列表态渲染零 mutate");
    assert.equal(fetchStub.describes().length, 1, "列表态渲染仅初始 describe");
    assert.equal(JSON.stringify(state.user.searchLog), beforeStr, "渲染不得改动存储记录");

    // 空态提示在场（O-SRH-005-2 验收尾；零记录态）
    const emptyState = makeSettingsState({ user: makeRichUser({ searchLog: [], searchLogEnabled: true }) });
    await withEnv(emptyState, async () => {
      const { view: viewE, tree: treeE0 } = await openPanel("005-2-empty", emptyState);
      const emptyTree = await openSearchLogList(viewE, treeE0); // ⑦a：先开列表浮层
      assert.ok(one(emptyTree, ROLE.searchLogEmpty), "零记录态空态提示必须在场");
      assert.equal(byRole(emptyTree, ROLE.searchLogRow).length, 0, "零记录态不得渲染假行");
    });
  });
});

test("O-SRH-005-2-endcolor（#231 改版）：终态色三档值域闭集全矩阵——OK→success／OK_EMPTY、CANCELLED→secondary／其余 CHAIN_*＋未知码→error（内联 style color var(--dsw-alias-…) 全串比对，#176 矩阵）（Refs #231）", async () => {
  // 契约源：SRH-005 ④（2026-12-04 目检三驳改版）＋验收 2b——终态三档语义色，
  // SEARCH_LOG_END_LABELS 值域闭集全矩阵（八码＋未知码），内联 color 列册㉚㉛㉜。
  // token 全串比对（var(--dsw-alias-…) 原样，与既有 .sc-status-dot 色板同源词表）。
  const TOKEN_SUCCESS = "var(--dsw-alias-state-success-primary)";
  const TOKEN_SECONDARY = "var(--dsw-alias-label-secondary)";
  const TOKEN_ERROR = "var(--dsw-alias-state-error-primary)";
  // 值域闭集：OK/OK_EMPTY/CANCELLED 三展示层字面＋CHAIN_CODES 五键实值（src/constants.js 现值）
  // ＋未知码（未知码兜底档＝error，与「其余」同档——值域闭集外不造第 4 档）。
  const UNKNOWN_END_CODE = "SYNTH_UNKNOWN_END_CODE_231";
  const matrix = [
    ["OK", TOKEN_SUCCESS],
    ["OK_EMPTY", TOKEN_SECONDARY],
    ["CANCELLED", TOKEN_SECONDARY],
    [CHAIN_CODES.NOT_CONFIGURED, TOKEN_ERROR],
    [CHAIN_CODES.ALL_KEYS_MISSING, TOKEN_ERROR],
    [CHAIN_CODES.UPSTREAM_FAILURES, TOKEN_ERROR],
    [CHAIN_CODES.BUDGET_EXHAUSTED, TOKEN_ERROR],
    [CHAIN_CODES.CONTENT_POLICY, TOKEN_ERROR],
    [UNKNOWN_END_CODE, TOKEN_ERROR],
  ];
  const logs = matrix.map(([end], i) => ({
    ts: 1_700_000_200_000 - i, // 倒序注入，行序按 ts 降序由 data-end 定位（不赌行序）
    q: `终态色矩阵_${end}`,
    end,
    ms: 1,
    hops: [],
  }));
  const state = makeSettingsState({ user: makeRichUser({ searchLog: logs, searchLogEnabled: true }) });

  await withEnv(state, async () => {
    const { view, tree: tree0 } = await openPanel("005-2-endcolor", state);
    const tree = await openSearchLogList(view, tree0); // ⑦a：先开列表浮层
    const rows = byRole(tree, ROLE.searchLogRow);
    assert.equal(rows.length, matrix.length, "矩阵全行必须渲染");
    for (const [endCode, expectedToken] of matrix) {
      const row = rows.find((r) => allNodes(r).some((n) => n.props?.["data-end"] === endCode));
      assert.ok(row, `终态码 ${endCode} 对应行必须在场`);
      const endCell = allNodes(row).find((n) => n.props?.["data-end"] === endCode);
      const color = endCell?.props?.style?.color;
      assert.equal(color, expectedToken, `终态码 ${endCode} 的内联 color 必须全串等于 ${expectedToken}（实得 ${JSON.stringify(color)}）`);
    }
  });
});

test("O-SRH-005-2-rowcss（#231 改版）：行整体容器钉——PANEL_CSS `.sc-searchlog-row` 规则内含 background/border-radius/padding 声明（背景在 CSS 选择器上不在行内联）（Refs #231）", async () => {
  // 契约源：SRH-005 ④——行整体设计（填充圆角整体行，原生观感清除）：`.sc-searchlog-row`
  // 在已白名单选择器上扩展规则（白名单两选择器不变、零新增选择器）：
  // background: var(--dsw-alias-settings-card-fill)＋border: 0.5px solid
  // var(--dsw-alias-settings-card-stroke)＋border-radius: var(--dsw-radius-md)＋padding: 10px 12px。
  // 钉法沿 O-SRH-005-7 提取 PANEL_CSS 的做法：CSS 文本规则面断言（computed 几何归真实例台架
  // scripts/visual-searchlog-231.mjs 硬闸：行 computed background≠transparent＋radius>0＋padding>0）。
  const src = entrySource();
  const cssMatch = src.match(/const PANEL_CSS = `([\s\S]*?)`;/);
  assert.ok(cssMatch, "PANEL_CSS 必须存在");
  const strippedCss = cssMatch[1].replace(/\/\*[\s\S]*?\*\//g, "");
  const ruleMatch = /\.sc-searchlog-row\s*\{([\s\S]*?)\}/.exec(strippedCss);
  assert.ok(ruleMatch, "PANEL_CSS 必须含 .sc-searchlog-row 规则（#231 行整体容器）");
  const decls = ruleMatch[1];
  assert.match(decls, /background:\s*var\(--dsw-alias-settings-card-fill\)/, ".sc-searchlog-row 规则必须含 background: var(--dsw-alias-settings-card-fill)（#231 ④）");
  assert.match(decls, /border:\s*0\.5px solid var\(--dsw-alias-settings-card-stroke\)/, ".sc-searchlog-row 规则必须含 border: 0.5px solid var(--dsw-alias-settings-card-stroke)（#231 ④）");
  assert.match(decls, /border-radius:\s*var\(--dsw-radius-md\)/, ".sc-searchlog-row 规则必须含 border-radius: var(--dsw-radius-md)（#231 ④）");
  assert.match(decls, /padding:\s*10px 12px/, ".sc-searchlog-row 规则必须含 padding: 10px 12px（#231 ④）");

  // 负钉：行背景在 CSS 选择器上不在行内联——行内联样式不得携 background（行整体设计单源）。
  const state = makeSettingsState({ user: makeRichUser({ searchLogEnabled: true }) });
  await withEnv(state, async () => {
    const { view, tree: tree0 } = await openPanel("005-2-rowcss", state);
    const tree = await openSearchLogList(view, tree0); // ⑦a：先开列表浮层
    for (const [i, row] of byRole(tree, ROLE.searchLogRow).entries()) {
      const rowStyle = row.props.style ?? {};
      assert.equal(rowStyle.background, undefined, `第 ${i + 1} 行：行内联样式不得携 background（#231：行背景在 .sc-searchlog-row CSS 规则上）`);
    }
  });
});

test("O-SRH-005-frozen-copy：冻结正字面（「调用记录」「记录调用历史」「调用记录详情」；「返回」退役转负字面）且按钮文案逐字（Refs #218/#226/#231/#273）", async () => {
  const state = makeSettingsState({ user: makeRichUser({ searchLogEnabled: true }) });
  await withEnv(state, async () => {
    const { view, tree: tree0 } = await openPanel("005-copy8", state);
    const tree = await openSearchLogList(view, tree0); // ⑦a：先开视图
    // 既有六条（#273 改名随动：调用记录 / 记录调用历史）
    assert.ok(textOf(one(tree, ROLE.searchLogTitle)).includes("调用记录"), "冻结正字面「调用记录」（SRH-010，Refs #273）");
    const secText = textOf(one(tree, ROLE.searchLogSection));
    assert.ok(secText.includes("记录调用历史"), "开关行文案随动为「记录调用历史」（持久键 searchLogEnabled 不动，Refs #273）");
    assert.ok(secText.includes("尝试次数"), "冻结正字面「尝试次数」（聚合卡）");
    assert.ok(secText.includes("出站请求数（估算）"), "冻结正字面「出站请求数（估算）」（聚合卡）");
    assert.equal(leafLabel(one(tree, ROLE.searchLogRefresh)), "刷新", "按钮文案必须恰为「刷新」");
    assert.equal(leafLabel(one(tree, ROLE.searchLogClear)), "清空记录", "按钮文案必须恰为「清空记录」");
    // 「详情」按钮文案逐字；点详情后浮层标题=冻结正字面「调用记录详情」正字面钉（SRH-010）。
    const detailBtns = byRole(tree, ROLE.searchLogDetail);
    assert.ok(detailBtns.length >= 1, "流水行「详情」按钮在场");
    for (const b of detailBtns) assert.equal(leafLabel(b), "详情", "按钮文案必须恰为「详情」（冻结正字面六→八）");
    const t = await act(view, () => fire(detailBtns[0], "onClick"));
    const panel = one(t, ROLE.searchLogDetailPanel);
    const titleId = panel.props["aria-labelledby"];
    assert.equal(typeof titleId, "string", "浮层必须携 aria-labelledby 指向标题节点（#231 ①）");
    const titleNode = allNodes(t).find((n) => typeof n?.props?.id === "string" && n.props.id === titleId);
    assert.ok(titleNode, "浮层标题节点必须在场");
    assert.equal(textOf(titleNode).trim(), "调用记录详情", "浮层标题冻结正字面必须恰「调用记录详情」（SRH-010，Refs #273）");
    // ⑧b（Refs #231 第七轮）：searchlog-back 复活为视图返回钮（「← 返回」）——在场钉（旧 #231
    // 注销负钉翻转）；旧裸「返回」文案钮（无箭头）仍退役缺席（视图与详情同开态，searchlog-back 在视图）。
    assert.equal(byRole(t, "searchlog-back").length, 1, "⑧b：searchlog-back 视图返回钮必须恰 1（复活，冻结字面「← 返回」）");
    const backBtns = allNodes(t).filter((n) => n.type === "button" && leafLabel(n) === "返回");
    assert.equal(backBtns.length, 0, "旧裸「返回」文案按钮必须仍全树缺席（#231 退役负字面钉）");
  });
});

test("O-SRH-005-3：L 缺省/[] × E 开/关四组合空态 + E 关含旧历史保留展示（Refs #218）", async () => {
  const emptyCombos = [
    { user: { entries: fixtureEntries() } },
    { user: { entries: fixtureEntries(), searchLog: [] } },
    { user: { entries: fixtureEntries(), searchLogEnabled: false } },
    { user: { entries: fixtureEntries(), searchLogEnabled: false, searchLog: [] } },
  ];
  for (const combo of emptyCombos) {
    await withEnv(makeSettingsState(combo), async () => {
      const { view, tree: tree0 } = await openPanel("005-3-empty", {});
      const tree = await openSearchLogList(view, tree0); // ⑦a：先开列表浮层
      assert.ok(one(tree, ROLE.searchLogEmpty), "空态提示须恰 1 个");
      assert.equal(byRole(tree, ROLE.searchLogRow).length, 0, "空态不得渲染假行");
      assert.equal(textOf(one(tree, ROLE.searchLogSection)).includes("NaN"), false, "不得出现 NaN");
    });
  }

  // E=false 且仍有旧历史：保留显示旧行 + 「记录已关闭」状态提示
  await withEnv(makeSettingsState({ user: makeRichUser({ searchLogEnabled: false }) }), async () => {
    const { view, tree: tree0 } = await openPanel("005-3-disabled-with-history", {});
    const tree = await openSearchLogList(view, tree0); // ⑦a：先开列表浮层
    assert.equal(byRole(tree, ROLE.searchLogRow).length, 2, "关闭态有历史时旧行必须继续展示");
    const dis = one(tree, ROLE.searchLogDisabled);
    assert.ok(textOf(dis).includes("记录已关闭"), "关闭态必须显示「记录已关闭」");
    assert.equal(byRole(tree, ROLE.searchLogEmpty).length, 0);
  });
});

test("O-SRH-005-4：手动刷新恰发 1 次 describe(args:{})、拉取外部新历史、草稿跨视图存活（回设置态编辑器在场＋字节保留）且零写（Refs #218/#231 ⑧b 修注）", async () => {
  const state = makeSettingsState({ user: makeRichUser({ searchLogEnabled: true }) });
  await withEnv(state, async ({ fetchStub, hostStub }) => {
    const { view, tree: tree0 } = await openPanel("005-4", state);
    assert.equal(fetchStub.describes().length, 1);

    // ⑧b 修注序列（agy 实证：编辑器开合与草稿均在面板 model state，跨视图存活）：设置态先开编辑器
    // 造草稿 → 进视图 → 点刷新（视图内）→ 点「← 返回」→ 回设置态编辑器在场＋草稿字节保留。
    // 制造未提交草稿（设置态）：打开 exa-b 编辑器修改 name/key + 修改超时 + 修改全局代理输入
    let t = await act(view, () => fire(one(tree0, ROLE.edit, { entryId: "exa-b" }), "onClick"));
    t = await act(view, () => fire(one(t, ROLE.field, { field: "name" }), "onChange", { target: { value: "未提交草稿名称" } }));
    t = await act(view, () => fire(one(t, ROLE.field, { field: "key" }), "onChange", { target: { value: SYNTH_KEY } }));
    t = await act(view, () => fire(one(t, ROLE.field, { field: "timeoutMs" }), "onChange", { target: { value: "12345" } }));
    t = await act(view, () => fire(one(t, ROLE.globalProxyInput), "onChange", { target: { value: "http://proxy218.invalid:8080" } }));

    // 外部（后台搜索）向 state.user.searchLog 追加一条新记录，不通知组件
    state.user.searchLog = [
      { ts: 1_700_000_009_000, q: "外部新记录_218", end: "OK", ms: 7, hops: [] },
      ...state.user.searchLog,
    ];

    // 进视图（⑧b：设置视图整体 DOM 替换，编辑器态存 model 跨视图存活）
    const viewTree = await openSearchLogList(view, t);
    assert.equal(fetchStub.describes().length, 1, "进视图零 describe");

    // 点击手动刷新（视图内）
    t = await act(view, () => fire(one(viewTree, ROLE.searchLogRefresh), "onClick"));
    assert.equal(fetchStub.describes().length, 2, "手动刷新必须恰增 1 次 describe");
    const lastDesc = fetchStub.describes().at(-1);
    assert.equal(lastDesc.body?.method, "settings/describe");
    assert.deepEqual(lastDesc.body?.payload?.args, {}, "describe 的 args 必须恰为 {}");

    assert.equal(fetchStub.mutates().length, 0, "手动刷新零 mutate");
    assert.equal(fetchStub.credentialCalls().length, 0, "手动刷新零 credentials 调用");
    assert.equal(hostStub.calls.length, 0, "手动刷新零 host.call");
    assert.equal(byRole(t, ROLE.searchLogRow).length, 3, "刷新后新历史记录必须可见（视图态）");
    assert.ok(textOf(byRole(t, ROLE.searchLogRow)[0]).includes("外部新记录_218"));

    // 点「← 返回」→ 回设置态：编辑器在场＋草稿字节保留（草稿跨视图存活＝⑧b 修注新钉语义）
    t = await act(view, () => fire(one(t, ROLE.searchLogBack), "onClick"));
    assert.equal(one(t, ROLE.field, { field: "name" }).props.value, "未提交草稿名称", "⑧b 修注：草稿跨视图存活——回设置态 name 字节保留");
    assert.equal(one(t, ROLE.field, { field: "key" }).props.value, SYNTH_KEY, "⑧b 修注：回设置态 key 字节保留");
    assert.equal(one(t, ROLE.field, { field: "timeoutMs" }).props.value, "12345", "⑧b 修注：回设置态 timeoutMs 字节保留");
    assert.equal(one(t, ROLE.globalProxyInput).props.value, "http://proxy218.invalid:8080", "⑧b 修注：回设置态全局代理字节保留");
  });
});

test("O-SRH-005-5：600×1000ms 十分钟无轮询、无订阅/timer 注册、静态零订阅；阳性刷新/保存正常触发（Refs #218）", { concurrency: false }, async (t) => {
  // 静态检查：src/client-entry.js 不得包含 settings/document-updated / EventSource / WebSocket
  const src = entrySource();
  assert.equal(src.includes("settings/document-updated"), false, "客户端不得挂接 settings/document-updated");
  assert.equal(/\bEventSource\b/.test(src), false, "客户端不得使用 EventSource");
  assert.equal(/\bWebSocket\b/.test(src), false, "客户端不得使用 WebSocket");

  const T0 = 1_700_000_000_000;
  // 按 Oracle §5.2：在组件装载前启用 mock timers（不 mock setImmediate）
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: T0 });

  const intervalRegs = [];
  const timeoutRegs = [];
  const esRegs = [];
  const wsRegs = [];
  const origSetInterval = globalThis.setInterval;
  const origSetTimeout = globalThis.setTimeout;
  const origESDesc = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  const origWSDesc = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");

  globalThis.setInterval = (fn, delay, ...args) => {
    intervalRegs.push({ delay, stack: new Error().stack });
    return origSetInterval(fn, delay, ...args);
  };
  globalThis.setTimeout = (fn, delay, ...args) => {
    timeoutRegs.push({ delay, stack: new Error().stack });
    return origSetTimeout(fn, delay, ...args);
  };
  globalThis.EventSource = function MockES(...args) {
    esRegs.push(args);
    throw new Error("forbidden EventSource");
  };
  globalThis.WebSocket = function MockWS(...args) {
    wsRegs.push(args);
    throw new Error("forbidden WebSocket");
  };

  try {
    const state = makeSettingsState({ user: makeRichUser({ searchLogEnabled: true }) });
    await withEnv(state, async ({ fetchStub }) => {
      const { view, tree: initialTree0 } = await openPanel("005-5", state);
      const initialTree = await openSearchLogList(view, initialTree0); // ⑦a：先开列表浮层
      const d0 = fetchStub.describes().length;
      assert.equal(d0, 1);

      // 外部写入新记录
      state.user.searchLog = [
        { ts: 1_700_000_500_000, q: "静置期外部写入", end: "OK", ms: 5, hops: [] },
        ...state.user.searchLog,
      ];

      // 600 × 1000ms = 10 分钟虚拟时长，每步冲刷微任务并断言 describes 无增长
      let latestTree = initialTree;
      for (let i = 0; i < 600; i++) {
        t.mock.timers.tick(1000);
        latestTree = await settle(view, 4);
        assert.equal(fetchStub.describes().length, d0, `第 ${i + 1} 秒不得自动拉取 describe`);
      }

      assert.equal(byRole(latestTree, ROLE.searchLogRow).length, 2, "十分钟静置期间未刷新前外部记录不可见");
      assert.equal(intervalRegs.length, 0, "不得注册任何 setInterval 轮询");
      assert.equal(esRegs.length, 0, "不得注册 EventSource");
      assert.equal(wsRegs.length, 0, "不得注册 WebSocket");

      // 阳性对照 1：手动刷新恰 +1 且新记录立即可见
      let tAfter = await act(view, () => fire(one(latestTree, ROLE.searchLogRefresh), "onClick"));
      assert.equal(fetchStub.describes().length, d0 + 1, "阳性手动刷新必须恰 +1 describe");
      assert.equal(byRole(tAfter, ROLE.searchLogRow).length, 3);

      // 阳性对照 2：保存历史开关恰 +1，之后再静置 600 秒仍 0 增长
      tAfter = await act(view, () => fire(one(tAfter, ROLE.searchLogEnabled), "onChange", { target: { checked: false } }));
      assert.equal(fetchStub.describes().length, d0 + 2, "保存后读回恰 +1 describe");
      for (let i = 0; i < 600; i++) {
        t.mock.timers.tick(1000);
        await settle(view, 4);
      }
      assert.equal(fetchStub.describes().length, d0 + 2, "保存后再次静置 10 分钟仍零增长");
    });
  } finally {
    globalThis.setInterval = origSetInterval;
    globalThis.setTimeout = origSetTimeout;
    if (origESDesc) Object.defineProperty(globalThis, "EventSource", origESDesc);
    else delete globalThis.EventSource;
    if (origWSDesc) Object.defineProperty(globalThis, "WebSocket", origWSDesc);
    else delete globalThis.WebSocket;
    t.mock.timers.reset();
  }
});

test("O-SRH-005-5 [SKIP]：真实 React 卸载后零拉取残留（#176 不可达格，Refs #218）", (t) => {
  t.skip("fake hook-React 不比较 effect 依赖且不执行 cleanup，无法验证真实组件卸载后的残留清理；须由真实 React/宿主开关面板并观察 10 分钟补证（Refs #218 / #176）");
});

test("O-SRH-005-6：3 个 helpTip tooltip（hover/focus 开、leave/blur 关、aria-describedby、无原生 title、入 TOOLTIP_HELP_TEXTS）（Refs #218）", async () => {
  const specs = [
    {
      trigger: ROLE.searchLogBillingHelp,
      bubble: ROLE.searchLogBillingDisclosure,
      mustMatch: /计费不可见|尝试次数.*出站|出站.*尝试/,
    },
    {
      trigger: ROLE.searchLogOfficialHelp,
      bubble: ROLE.searchLogOfficialDisclosure,
      mustMatch: /官方.*不记录[\s\S]*fetch[\s\S]*官方直通[\s\S]*提取商出网为零/,
    },
    {
      trigger: ROLE.searchLogLimitHelp,
      bubble: ROLE.searchLogLimitDisclosure,
      mustMatch: /200/,
    },
  ];

  const state = makeSettingsState({ user: makeRichUser({ searchLogEnabled: true }) });
  await withEnv(state, async () => {
    const { view, tree: tree0 } = await openPanel("005-6", state);
    const tree = await openSearchLogList(view, tree0); // ⑦a：先开列表浮层
    for (const sp of specs) {
      const closedBtn = one(tree, sp.trigger);
      assert.equal(byRole(tree, sp.bubble).length, 0, `${sp.trigger}: 默认闭合不挂载气泡`);
      assert.equal(closedBtn.props["aria-describedby"], undefined, `${sp.trigger}: 闭合时无 aria-describedby`);
      assert.equal(closedBtn.props.title, undefined, `${sp.trigger}: 禁止原生 title 重影`);

      // hover 开 / leave 关
      const hOpen = await hoverHelpTip(view, tree, sp.trigger, sp.bubble, { event: "onMouseEnter" });
      assert.equal(hOpen.bubble.props.role, "tooltip");
      assert.ok(hOpen.bubble.props.id, `${sp.bubble}: 必须具 id`);
      assert.equal(hOpen.trigger.props["aria-describedby"], hOpen.bubble.props.id, `${sp.trigger}: aria-describedby 须指向 bubble id`);
      assert.match(textOf(hOpen.bubble), sp.mustMatch, `${sp.bubble}: 披露内容口径不串台`);
      const hClosed = await act(view, () => fire(hOpen.trigger, "onMouseLeave"));
      assert.equal(byRole(hClosed, sp.bubble).length, 0);

      // focus 开 / blur 关
      const fOpen = await hoverHelpTip(view, hClosed, sp.trigger, sp.bubble, { event: "onFocus" });
      assert.equal(fOpen.trigger.props["aria-describedby"], fOpen.bubble.props.id);
      const fClosed = await act(view, () => fire(fOpen.trigger, "onBlur"));
      assert.equal(byRole(fClosed, sp.bubble).length, 0);
    }
  });

  // 静态核对：全部 *_HELP_TEXT 均入 TOOLTIP_HELP_TEXTS 注册册，且三新点位全调用 helpTip({
  const src = entrySource();
  const declared = helpConstantNames(src);
  const registered = tooltipRegistryNames(src);
  assert.deepEqual([...registered].sort(), [...declared].sort(), "全部 *_HELP_TEXT 必须全部入 TOOLTIP_HELP_TEXTS");
  assert.ok(declared.length >= 9, "既有 6 个 + 搜索记录区 3 个，*_HELP_TEXT 至少 9 个");
  for (const role of [ROLE.searchLogBillingHelp, ROLE.searchLogOfficialHelp, ROLE.searchLogLimitHelp]) {
    assert.ok(src.includes(`buttonRole: "${role}"`), `src/client-entry.js 必须通过 helpTip 挂载 ${role}`);
  }
  for (const name of declared) {
    assert.ok(helpConstantText(name, src).length > 0);
  }
});

test("O-SRH-005-7：类名复用既有家族、零新 <select>、PANEL_CSS 零新选择器（Refs #218）", async () => {
  const BASELINE_CSS_SELECTORS = new Set([
    ".sc-panel", ".sc-title", ".sc-description", ".sc-official-row",
    ".sc-official-row .sc-switch", ".sc-official-row .sc-switch-label", ".sc-official-hint",
    ".sc-card-list", ".sc-card", ".sc-card::before, .sc-card::after",
    ".sc-card::before", ".sc-card::after", ".sc-card[data-dragging]", ".sc-card[data-drop-target]",
    ".sc-card[data-drop-target='before']::before,\n      .sc-card[data-drop-target='after']::after",
    ".sc-card[data-drop-target='before']::before", ".sc-card[data-drop-target='after']::after",
    ".sc-card-drag-preview", ".sc-card-row", ".sc-card-info", ".sc-card-actions",
    // #228（Refs #228，视觉返工）：流水行族预批白名单扩格——仅两枚族选择器（容器/行），
    // 列级样式走内联（列册），零列级新选择器；其余新选择器一律仍拒。
    ".sc-searchlog-list", ".sc-searchlog-row",
    // #231（Refs #231 目检三驳改版）：行整体设计在已白名单选择器上扩展规则——
    // `@media (hover: hover)` 内 `.sc-searchlog-row:hover` hover 背景属同族扩格
    //（白名单仍仅 .sc-searchlog-list/.sc-searchlog-row 两枚族选择器，零新增族）。
    ".sc-searchlog-row:hover",
    ".sc-card-name", ".sc-card-name-placeholder", ".sc-type-badge", ".sc-pin-badge",
    ".sc-type-duplicate", ".sc-status-dot",
    ".sc-status-dot[data-state=\"ready\"]", ".sc-status-dot[data-state=\"missing\"]", ".sc-status-dot[data-state=\"disabled\"]",
    ".sc-button, .sc-button-primary, .sc-button-secondary", ".sc-button-primary",
    ".sc-button-primary:hover:not(:disabled)", ".sc-button-secondary", ".sc-button-secondary:hover:not(:disabled)",
    ".sc-button-danger", ".sc-button-danger:hover:not(:disabled)",
    ".sc-card-actions .sc-button-secondary", ".sc-card-actions .sc-button-secondary:hover:not(:disabled)",
    ".sc-card-actions .sc-button-danger", ".sc-card-actions .sc-button-danger:hover:not(:disabled)",
    ".sc-delete-confirm:not(:disabled)", ".sc-delete-confirm:hover:not(:disabled)",
    ".sc-button:disabled, .sc-button-primary:disabled, .sc-button-secondary:disabled,\n      .sc-button-danger:disabled, .sc-add-button:disabled, .sc-drag-handle:disabled",
    ".sc-input:disabled",
    ".sc-button:focus-visible, .sc-button-primary:focus-visible, .sc-button-secondary:focus-visible, .sc-button-danger:focus-visible,\n      .sc-confirm-close:focus-visible, .sc-drag-handle:focus-visible,\n      .sc-add-button:focus-visible",
    ".sc-drag-handle", ".sc-drag-handle:not(:disabled)", ".sc-drag-handle:active:not(:disabled)",
    ".sc-drag-handle:disabled", ".sc-card:hover .sc-drag-handle, .sc-drag-handle:focus-visible",
    ".sc-card:hover .sc-drag-handle:disabled, .sc-drag-handle:disabled:focus-visible", ".sc-drag-handle:hover:not(:disabled)",
    ".sc-switch, .sc-pin-retry-switch", ".sc-switch:has(.sc-switch-input:disabled)",
    ".sc-switch-label", ".sc-switch-input:disabled ~ .sc-switch-label",
    ".sc-hidden-label,\n      .sc-switch-input", ".sc-switch-track", ".sc-switch-track::after",
    ".sc-switch-input:checked + .sc-switch-track", ".sc-switch-input:checked + .sc-switch-track::after",
    ".sc-switch-input:disabled + .sc-switch-track", ".sc-switch-input:focus-visible + .sc-switch-track",
    "html[data-input-modality='pointer'] .sc-switch-input:focus-visible + .sc-switch-track",
    ".sc-add-block", ".sc-add-actions", ".sc-add-button", ".sc-add-button:hover:not(:disabled)",
    ".sc-editor, .sc-dialog", ".sc-editor", ".sc-dialog", ".sc-card .sc-editor, .sc-card .sc-dialog",
    ".sc-confirm-backdrop", ".sc-confirm", ".sc-confirm-close", ".sc-confirm-close:hover:not(:disabled)",
    ".sc-confirm-title", ".sc-confirm-desc", ".sc-editor-title", ".sc-editor-actions, .sc-confirm-actions",
    ".sc-editor .sc-switch, .sc-editor .sc-pin-retry-switch",
    ".sc-field", ".sc-field-label", ".sc-error", ".sc-input", ".sc-input::placeholder", ".sc-input:focus",
    "select.sc-input", ".sc-key-slots", ".sc-key-slots > .sc-button", ".sc-key-slot-row",
    ".sc-key-slot-row .sc-input", ".sc-key-slot-row .sc-button", ".sc-key-slot-status",
    ".sc-select-input", ".sc-billing-hint", ".sc-advanced", ".sc-advanced > .sc-field",
    ".sc-proxy-input-row", ".sc-proxy-input-row .sc-input", ".sc-proxy-input-row .sc-button-secondary", ".sc-proxy-hint",
    ".sc-pin-row", ".sc-pin-option", ".sc-status-node",
    ".sc-status-node[data-state=\"saved\"]", ".sc-status-node[data-state=\"error\"]",
    ".sc-saved-notice", ".sc-timeout-row", ".sc-timeout-label", ".sc-timeout-row .sc-input",
    ".sc-escalation-row", ".sc-escalation-switch", ".sc-escalation-proxy",
    ".sc-escalation-proxy .sc-input", ".sc-escalation-proxy .sc-button", ".sc-escalation-status",
    ".sc-escalation-title", ".sc-pin-retry-switch", ".sc-retry-help",
    ".sc-tip-anchor", ".sc-tip-bubble", ".sc-tip-line", ".sc-tip-bubble strong",
    // #266（Refs #262/#264）：预批白名单扩格一枚——.sc-tip-* 家族气泡分侧锚定唯一修饰
    // .sc-tip-bubble-right（卡面右半位点 takeover/handshake 右锚，ft-209 L5 钉），
    // 随基底类追加非独立新家族；其余新选择器一律仍拒。
    ".sc-tip-bubble-right",
  ]);

  const src = entrySource();
  const cssMatch = src.match(/const PANEL_CSS = `([\s\S]*?)`;/);
  assert.ok(cssMatch, "PANEL_CSS 必须存在");
  // ⑦d（Refs #231 第五轮返工）：@keyframes 属 at-rule 非 class 选择器——sc-marquee 入册
  // 口径＝O-SRH-005-7 class 级限制的在册扩注；选择器提取前整块剥离 @keyframes（含其内
  // from/to 子规则），class 级白名单不适用于 at-rule。
  const strippedCss = cssMatch[1]
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/@keyframes\s+[\w-]+\s*\{(?:[^{}]*|\{[^{}]*\})*\}/g, "");
  const selectors = [...strippedCss.matchAll(/([^{}@]+)\{/g)]
    .map((m) => m[1].trim())
    .filter((s) => !s.startsWith("media "));
  for (const sel of selectors) {
    assert.ok(BASELINE_CSS_SELECTORS.has(sel), `PANEL_CSS 禁止新增未批准选择器: ${JSON.stringify(sel)}`);
  }

  // 检查各态节点类名
  const state = makeSettingsState({ user: makeRichUser({ searchLogEnabled: false }) });
  await withEnv(state, async () => {
    const { view, tree: tree0 } = await openPanel("005-7", state);
    const tree = await openSearchLogList(view, tree0); // ⑦a：先开列表浮层
    const sec = one(tree, ROLE.searchLogSection);
    assert.equal(allNodes(sec).filter((n) => n.type === "select").length, 0, "搜索记录区不得新增 <select>");

    // 列表态：详情按钮两件套类名（Refs #226：详情/返回按钮 sc-button sc-button-secondary）
    const detailBtnCls = String(byRole(tree, ROLE.searchLogDetail)[0].props.className || "");
    assert.ok(detailBtnCls.includes("sc-button") && detailBtnCls.includes("sc-button-secondary"), "详情按钮须用 sc-button sc-button-secondary");

    // #231（Refs #231 目检三驳改版）：点第 1 行「详情」→ 浮层在场（「返回」钮退役废止）；
    // 关闭钮复用 .sc-confirm-close 族（SRH-005 ①：弹层骨架全复用既有模态族）。
    const expanded = await act(view, () => fire(byRole(byRole(tree, ROLE.searchLogRow)[0], ROLE.searchLogDetail)[0], "onClick"));
    const expSec = one(expanded, ROLE.searchLogSection);
    // #231：浮层与清空确认模态同槽挂面板根（section 兄弟位），类名检查自全树定位（V4-2 同槽先例）
    const closeCls = String(one(expanded, ROLE.searchLogDetailClose).props.className || "");
    assert.ok(closeCls.includes("sc-confirm-close"), "浮层关闭钮须复用 sc-confirm-close 族（#231 ①）");
    const refreshCls = String(one(expSec, ROLE.searchLogRefresh).props.className || "");
    assert.ok(refreshCls.includes("sc-button") && refreshCls.includes("sc-button-secondary"), "刷新按钮须用 sc-button sc-button-secondary");
    const clearCls = String(one(expSec, ROLE.searchLogClear).props.className || "");
    assert.ok(clearCls.includes("sc-button-danger"), "清空按钮须用 sc-button-danger");

    // 确认对话框危险钮类
    const withConfirm = await act(view, () => fire(one(expSec, ROLE.searchLogClear), "onClick"));
    const confirmCls = String(one(withConfirm, ROLE.searchLogConfirmClear).props.className || "");
    assert.ok(confirmCls.includes("sc-button-danger") && confirmCls.includes("sc-delete-confirm"));

    // 徽标类沿用 sc-type-badge / sc-pin-badge（聚合卡徽标族不动）；流水行三列零徽标
    //（#231 撤描边改纯文本——行内负钉另见 O-SRH-005-2，此处钉聚合卡族复用阳性）。
    // 聚合卡=逐活动条目一枚（O-SRH-004 家族语义，src `agg-${agg.entryId}`，非 #231 变更面），
    // 取首枚钉族复用（恰1语义不适用于本格——sampleLogs 动 3 条目即 3 枚）。
    const aggBadges = allNodes(byRole(expSec, ROLE.searchLogAggregate)[0]).filter(
      (n) => typeof n?.props?.className === "string" && (n.props.className.includes("sc-type-badge") || n.props.className.includes("sc-pin-badge")),
    );
    assert.ok(aggBadges.length > 0, "聚合卡徽标须复用 sc-type-badge / sc-pin-badge 家族（#231 不改聚合卡）");
    const rowBadgeCount = allNodes(byRole(expSec, ROLE.searchLogRow)[0]).filter(
      (n) => n?.props?.["data-role"] !== "searchlog-kind-badge" && typeof n?.props?.className === "string" && n.props.className.split(/\s+/).includes("sc-type-badge"),
    ).length;
    assert.equal(rowBadgeCount, 0, "三定宽列必须零 sc-type-badge（#231 改纯文本；排除 #286 新类型标签）");
  });
});

test("O-SRH-005-7 [SKIP]：computed CSS 双主题视觉与真实 DOM 焦点（#176 不可达格，Refs #218）", (t) => {
  t.skip("fake hook-React 渲染树不计算 CSS、不真实挂载 DOM；须由独立测试 profile 进行明暗主题截图与键盘焦点实测（Refs #218 / #176）");
});

// ─── #228（Refs #228，搜索记录面板视觉返工·目检二驳）视觉契约钉 ───────────────────────────
// 上一轮（#226）全部断言跑假树、真实几何格 SKIP，真渲染被用户目检否决（卡片堆叠/「详情」竖排/
// 行内换行/列不对齐）。本组钉把呈现层契约钉进假树：行族去卡片化五列单行、标题 ellipsis 上限、
// 供应商列上限、四钮同形家族（同声明集）、新选择器白名单扩格。真 Chromium 几何证据链归
// scripts/visual-searchlog-228.mjs 视觉台架（明暗两主题×列表/详情两态截图，迭代纪律见派单书）。

/** 树内寻径：返回 root→target 的节点路径（含 target 自身）；未找到返回 null。 */
function pathToNode(tree, target) {
  let found = null;
  const visit = (n, pathAcc) => {
    if (found || n === null || n === undefined || typeof n !== "object") return;
    if (Array.isArray(n)) {
      for (const c of n) {
        if (found) return;
        visit(c, pathAcc);
      }
      return;
    }
    if (n === target) {
      found = pathAcc;
      return;
    }
    if (n.children !== undefined) visit(n.children, [...pathAcc, n]);
  };
  visit(tree, []);
  return found;
}

test("O-SRH-005-2 视觉钉（#228 改版 #231）：流水行去卡片化五列单行＋标题 ellipsis 字数上限＋供应商列上限＋三钮同形（Refs #228/#231）", async () => {
  const src = entrySource();
  // 静态钉①：260px 标题写死删除（标题上限改字数等效值，列册在案）——钉代码形态而非散文：
  // 旧常量形态 `maxWidth: "260px"` 不得在场（注释提及不构成违约；动态面另钉标题列样式值）。
  assert.equal(src.includes('maxWidth: "260px"'), false, "260px 标题写死必须删除（#228 目检否决面）");
  // 静态钉②：PANEL_CSS 新选择器仅限预批白名单两枚族选择器在场（列级样式走内联，零列级新选择器）。
  const cssMatch = src.match(/const PANEL_CSS = `([\s\S]*?)`;/);
  assert.ok(cssMatch, "PANEL_CSS 必须存在");
  // ⑦d（Refs #231 第五轮返工）：@keyframes 属 at-rule 非 class 选择器——sc-marquee 入册
  // 口径＝O-SRH-005-7 class 级限制的在册扩注；选择器提取前整块剥离 @keyframes（含其内
  // from/to 子规则），class 级白名单不适用于 at-rule。
  const strippedCss = cssMatch[1]
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/@keyframes\s+[\w-]+\s*\{(?:[^{}]*|\{[^{}]*\})*\}/g, "");
  const selectors = [...strippedCss.matchAll(/([^{}@]+)\{/g)]
    .map((m) => m[1].trim())
    .filter((s) => !s.startsWith("media "));
  for (const sel of [".sc-searchlog-list", ".sc-searchlog-row"]) {
    assert.ok(selectors.includes(sel), `PANEL_CSS 必须含预批选择器 ${sel}（#228 流水行族）`);
  }

  const state = makeSettingsState({ user: makeRichUser({ searchLogEnabled: true }) });
  await withEnv(state, async () => {
    const { view, tree: tree0 } = await openPanel("005-2-visual", state);
    const tree = await openSearchLogList(view, tree0); // ⑦a：先开列表浮层

    // 容器去卡片化：流水容器携 sc-searchlog-list、不属 sc-card 家族（卡片堆叠废止）。
    const list = one(tree, ROLE.searchLogList);
    const listCls = String(list.props.className || "").split(/\s+/);
    assert.ok(listCls.includes("sc-searchlog-list"), "流水容器必须携 sc-searchlog-list 类（#228）");
    assert.equal(listCls.includes("sc-card") || listCls.includes("sc-card-list"), false, "流水容器不得属 sc-card 家族（#228 去卡片化）");

    const rows = byRole(tree, ROLE.searchLogRow);
    assert.ok(rows.length >= 1, "样本记录须渲染出流水行");
    for (const [i, row] of rows.entries()) {
      const tag = `第 ${i + 1} 行`;
      const rowCls = String(row.props.className || "").split(/\s+/);
      assert.ok(rowCls.includes("sc-searchlog-row"), `${tag}必须携 sc-searchlog-row 类（#228）`);
      assert.equal(rowCls.includes("sc-card"), false, `${tag}不得属 sc-card 家族（#228 去卡片化）`);
      // 行族钉：内联样式含 flex 单行声明集（flex-wrap:nowrap 在场——竖排/掉行根因废止）。
      const rowStyle = row.props.style ?? {};
      assert.equal(rowStyle.display, "flex", `${tag}行内联样式必须 display:flex`);
      assert.equal(rowStyle.alignItems, "center", `${tag}行内联样式必须 align-items:center`);
      assert.equal(rowStyle.flexWrap, "nowrap", `${tag}行内联样式必须含 flex-wrap:nowrap 声明（#228）`);
      // 负钉：行内任何节点不得再挂 flexWrap:"wrap"（徽标掉第二行根因废止）。
      assert.equal(
        allNodes(row).filter((n) => n?.props?.style?.flexWrap === "wrap").length,
        0,
        `${tag}行内不得存在 flexWrap:"wrap" 内联（#228 行内换行废止）`,
      );
      // 时刻列（第六轮定宽纠偏，规格④增注 242ea96＋agy acd0944）：第一列 ts span——无 data
      // 属性／无 className（与供应商 data-final-provider／终态 data-end 异），按行首子定位。
      // width:132px 定宽＝第五轮增注教训（⑦ 列表 dialog 分数起点暴露比例数字 2.1px——#228 时代
      // 575px 整数起点是零容差隐含前提；定宽列＝唯一可靠对齐法），收编进供应商 110／终态 78
      // 双定宽对齐家族（台架三列极差零容差，G5 三列闸）。
      const tsCell = row.children.find((c) => c && typeof c === "object" && c.type === "span");
      assert.ok(tsCell, `${tag}必须具时刻列单元格（第一列 ts span）`);
      const tm = tsCell.props.style ?? {};
      assert.equal(tm.flex, "none", `${tag}时刻列必须 flex:none（定宽不收缩，与供应商/终态列同族）`);
      assert.equal(tm.width, "132px", `${tag}时刻列必须 width:132px 定宽（规格④增注 242ea96——定宽列＝唯一可靠对齐法）`);
      assert.equal(tm.whiteSpace, "nowrap", `${tag}时刻列必须 white-space:nowrap（定宽单行，掉行根因废止）`);
      // 标题列：ellipsis 四件套＋min-width:0＋flex:1＋maxWidth 字数等效上限（无 260px）。
      const titleCells = allNodes(row).filter((n) => typeof n?.props?.className === "string" && n.props.className.split(/\s+/).includes("sc-card-name"));
      assert.equal(titleCells.length, 1, `${tag}必须恰 1 个查询标题单元格`);
      const ts = titleCells[0].props.style ?? {};
      assert.equal(ts.flex, "1 1 auto", `${tag}标题列必须 flex:1 1 auto`);
      assert.equal(ts.minWidth, "0", `${tag}标题列必须 min-width:0`);
      assert.equal(ts.overflow, "hidden", `${tag}标题列 ellipsis 四件套（overflow）`);
      assert.equal(ts.textOverflow, "ellipsis", `${tag}标题列 ellipsis 四件套（text-overflow）`);
      assert.equal(ts.whiteSpace, "nowrap", `${tag}标题列 ellipsis 四件套（white-space）`);
      assert.ok(typeof ts.maxWidth === "string" && /^\d+px$/.test(ts.maxWidth), `${tag}标题列必须含 maxWidth 字数等效上限`);
      assert.notEqual(ts.maxWidth, "260px", `${tag}标题列上限不得为 260px 写死（#228）`);
      // 审阅整改 P1：精确值钉（形态钉不杀值变异——392→1px 内存变异曾全家族存活）。
      // 红性口径按 #226 先例：补强格对正确实现天然绿，不假称先红；变异自证在案（392→1px 必死）。
      assert.equal(ts.maxWidth, "392px", `${tag}标题列 maxWidth 精确值钉＝392px（28 汉字等效，lead 裁列册）`);
      // 供应商列（lead 裁 2026-12-04 定宽）：flex:0 0 auto＋width:110px 定宽（10 汉字等效＝列宽）
      // ＋ellipsis 四件套保持（超长名省略号、短名/「—」留白占位）——各行列左右缘对齐（excel 列感）。
      const provCells = allNodes(row).filter((n) => n?.props?.["data-final-provider"] !== undefined);
      assert.equal(provCells.length, 1, `${tag}必须恰 1 个最终供应商单元格`);
      const ps = provCells[0].props.style ?? {};
      assert.equal(ps.flex, "0 0 auto", `${tag}供应商列必须 flex:0 0 auto（定宽不收缩，lead 裁 2026-12-04）`);
      assert.equal(ps.width, "110px", `${tag}供应商列必须 width:110px 定宽（10 汉字等效＝列宽）`);
      assert.equal(ps.overflow, "hidden", `${tag}供应商列 ellipsis 四件套（overflow）`);
      assert.equal(ps.textOverflow, "ellipsis", `${tag}供应商列 ellipsis 四件套（text-overflow）`);
      assert.equal(ps.whiteSpace, "nowrap", `${tag}供应商列 ellipsis 四件套（white-space）`);
      // 终态徽标列（lead 二次裁 2026-12-04 定宽）：width:78px（6 字「内容策略拒绝」等效＝列宽）
      // ＋box-sizing:border-box＋文字左排＋ellipsis 四件套——全行左缘随供应商列刚性对齐
      //（「宽度即信息」让位「列边缘全行对齐」）。
      const endCells = allNodes(row).filter((n) => n?.props?.["data-end"] !== undefined);
      assert.equal(endCells.length, 1, `${tag}必须恰 1 个终态徽标`);
      const es = endCells[0].props.style ?? {};
      assert.equal(es.width, "78px", `${tag}终态徽标列必须 width:78px 定宽（lead 二次裁 2026-12-04）`);
      assert.equal(es.boxSizing, "border-box", `${tag}终态徽标列必须 box-sizing:border-box（78px＝列外宽）`);
      assert.equal(es.textAlign, "left", `${tag}终态徽标列必须文字左排`);
      assert.equal(es.overflow, "hidden", `${tag}终态徽标列 ellipsis 四件套（overflow）`);
      assert.equal(es.textOverflow, "ellipsis", `${tag}终态徽标列 ellipsis 四件套（text-overflow）`);
      assert.equal(es.whiteSpace, "nowrap", `${tag}终态徽标列 ellipsis 四件套（white-space）`);
    }

    // 三钮同形家族（#176 同形格＝同声明集；#231 ④：同形家族收缩为「详情/刷新/清空记录」三钮，
    // 「返回」随两态废止退役）：两件套类名＋flex:none＋nowrap＋同尺寸。
    const detailBtn = byRole(rows[0], ROLE.searchLogDetail)[0];
    const detailTree = await act(view, () => fire(detailBtn, "onClick"));
    const family = [
      ["详情", detailBtn, "sc-button-secondary"],
      ["刷新", one(detailTree, ROLE.searchLogRefresh), "sc-button-secondary"],
      ["清空", one(detailTree, ROLE.searchLogClear), "sc-button-danger"],
    ];
    const declSets = [];
    for (const [name, btn, second] of family) {
      const cls = String(btn.props.className || "").split(/\s+/);
      assert.ok(cls.includes("sc-button"), `${name}钮必须携 sc-button（两件套类名）`);
      assert.ok(cls.includes(second), `${name}钮必须携 ${second}（两件套类名；清空＝危险族不变）`);
      const st = btn.props.style ?? {};
      assert.equal(st.flex, "none", `${name}钮必须 flex:none（竖排形变根因废止）`);
      assert.equal(st.whiteSpace, "nowrap", `${name}钮必须 white-space:nowrap（竖排形变根因废止）`);
      declSets.push(JSON.stringify(st));
    }
    assert.equal(new Set(declSets).size, 1, "详情/刷新/清空三钮必须同声明集（同形家族＝同声明集，#176 同形格；#231 收缩为三钮）");

    // 祖先负钉：详情钮不得再落入带 flex-wrap 的父族（sc-card-actions 或任何内联 wrap 祖先）。
    for (const [name, btn, ownerTree] of [["详情", detailBtn, tree]]) {
      const path = pathToNode(ownerTree, btn);
      assert.ok(path && path.length > 0, `${name}钮必须在渲染树内可寻径`);
      for (const anc of path.slice(0, -1)) {
        const ancCls = String(anc.props?.className || "").split(/\s+/);
        assert.equal(ancCls.includes("sc-card-actions"), false, `${name}钮不得落入 sc-card-actions 父族（flex-wrap 面）`);
        assert.notEqual(anc.props?.style?.flexWrap, "wrap", `${name}钮不得有 flexWrap:"wrap" 内联祖先`);
      }
    }
  });
});

// #231（Refs #231）：旧「O-SRH-005-10 视觉钉（#228）：详情视图去卡片化…」整格删除——
// 详情视图两态面废止，浮层面板面契约（.sc-dialog/.sc-confirm-backdrop/.sc-confirm-close 族
// 复用）迁至 test/searchlog-overlay-231.test.js（O-SRH-005-10-A/B）。

test("O-SRH-005-8：既有即时面（CATALOG_UI / 卡片行）零改动，历史数据不外泄到卡片或编辑器（Refs #218）", async () => {
  const src = entrySource();
  assert.ok(src.includes("查询消耗一个 credit"), "既有 CATALOG_UI 计费文案不得被改写");
  const state = makeSettingsState({ user: makeRichUser({ searchLogEnabled: true }) });
  await withEnv(state, async () => {
    const { tree } = await openPanel("005-8", state);
    for (const card of byRole(tree, ROLE.card)) {
      const cardText = textOf(card);
      assert.equal(cardText.includes("第二次查询_池改道"), false);
      assert.equal(cardText.includes("尝试次数"), false);
      assert.equal(cardText.includes("出站请求数"), false);
    }
  });
});

test("O-SRH-005-9：describes() 计数矩阵——open=1；设置态草稿/无op=0、旧区保存=+1；视图态详情开合/hover=0、失败保存=0、各保存与刷新=+1（Refs #218/#226/#231 ⑧b）", async () => {
  const state = makeSettingsState({ user: makeRichUser({ searchLogEnabled: true }) });
  await withEnv(state, async ({ fetchStub }) => {
    const { view, tree: tree0 } = await openPanel("005-9", state);
    assert.equal(fetchStub.describes().length, 1, "open = 1");

    // ⑧b：设置操作置设置态（不开视图）——timeoutMs 草稿/无 op 提交 = 0、旧区一项保存 = +1。
    //（旧版先开视图再 fire 设置字段/officialToggle——⑧b 视图替换设置页致其缺席，故设置操作前置设置态。）
    let t = await act(view, () => fire(one(tree0, ROLE.field, { field: "timeoutMs" }), "onChange", { target: { value: "26000" } }));
    t = await act(view, () => fire(one(t, ROLE.field, { field: "timeoutMs" }), "onChange", { target: { value: "25000" } }));
    t = await act(view, () => fire(one(t, ROLE.field, { field: "timeoutMs" }), "onBlur", { currentTarget: { value: "25000" } }));
    assert.equal(fetchStub.describes().length, 1, "草稿输入/无 op 提交 = +0");
    t = await act(view, () => fire(one(t, ROLE.officialToggle), "onChange", { target: { checked: false } }));
    assert.equal(fetchStub.describes().length, 2, "保存旧区一项 = +1");

    // ⑧b：搜索记录操作置视图态——进视图（零 describe）。
    const viewTree = await openSearchLogList(view, t);
    assert.equal(fetchStub.describes().length, 2, "进视图 = +0");

    // 详情打开/关闭 + hover tooltip = 0（#231：详情两态 → 独立遮罩浮层，纯局部态）
    const row0 = byRole(viewTree, ROLE.searchLogRow)[0];
    t = await act(view, () => fire(byRole(row0, ROLE.searchLogDetail)[0], "onClick"));
    assert.equal(fetchStub.describes().length, 2, "详情打开 = +0");
    t = await act(view, () => fire(one(t, ROLE.searchLogDetailClose), "onClick"));
    assert.equal(fetchStub.describes().length, 2, "详情关闭 = +0");
    const tip = await hoverHelpTip(view, t, ROLE.searchLogBillingHelp, ROLE.searchLogBillingDisclosure);
    t = await act(view, () => fire(tip.trigger, "onMouseLeave"));
    assert.equal(fetchStub.describes().length, 2, "hover = +0");

    // 失败保存 = 0
    state.mutateMode = "save-failed";
    t = await act(view, () => fire(one(t, ROLE.searchLogEnabled), "onChange", { target: { checked: false } }));
    assert.equal(fetchStub.describes().length, 2, "失败保存 = +0");
    state.mutateMode = "ok";

    // 成功保存历史开关 = +1
    t = await act(view, () => fire(one(t, ROLE.searchLogEnabled), "onChange", { target: { checked: false } }));
    assert.equal(fetchStub.describes().length, 3, "保存历史开关 = +1");

    // 成功清空历史 = +1
    t = await act(view, () => fire(one(t, ROLE.searchLogClear), "onClick"));
    t = await act(view, () => fire(one(t, ROLE.searchLogConfirmClear), "onClick"));
    assert.equal(fetchStub.describes().length, 4, "清空历史 = +1");

    // 手动刷新 = +1
    t = await act(view, () => fire(one(t, ROLE.searchLogRefresh), "onClick"));
    assert.equal(fetchStub.describes().length, 5, "手动刷新 = +1");
  });
});

// #231（Refs #231 目检三驳改版）：旧 O-SRH-005-10（详情两态逐字段等值）／O-SRH-005-11（详情态纯局部态）／
// O-SRH-005-12（三刷新时刻回列表态）三格**整格删除**——详情容器语义面迁移至独立遮罩浮层，
// 改版后继承（浮层在场反钉/三关闭路/stopPropagation/浮层纯局部态/浮层三刷新复位）见
// test/searchlog-overlay-231.test.js（O-SRH-005-10-A/B/C/D、O-SRH-005-11、O-SRH-005-12 改版格）。

// ═══════════════════════════════════════════════════════════════════════════════
// §7 SRH-007 全 23 条保存路径写域隔离矩阵（O-SRH-007-1 .. O-SRH-007-24）
// ═══════════════════════════════════════════════════════════════════════════════

test("O-SRH-007-1：addEntry → submitEditor 新增（bing / 单 key / 双 key 池）零触碰 L/E（Refs #218）", async () => {
  // (a) bing（免 key）
  await runSaveIsolationCase(
    "007-1-bing",
    makeSettingsState({ user: makeRichUser({ searchLogEnabled: false }) }),
    async (view, tree) => {
      let t = await act(view, () => fire(one(tree, ROLE.add), "onClick"));
      const sel = allNodes(one(t, ROLE.editor)).find((n) => n.type === "select");
      t = await act(view, () => fire(sel, "onChange", { target: { value: "bing" } }));
      t = await act(view, () => fire(one(t, ROLE.field, { field: "name" }), "onChange", { target: { value: "新增 Bing" } }));
      return act(view, () => fire(one(t, ROLE.editorSubmit), "onClick"));
    },
    {
      expectCredSet: false,
      verifySaved: (st) => {
        assert.ok(st.user.entries.some((e) => e.name === "新增 Bing" && e.type === "bing"));
      },
    },
  );

  // (b) keyed 单 key
  await runSaveIsolationCase(
    "007-1-single-key",
    makeSettingsState({ user: makeRichUser({ searchLogEnabled: true }) }),
    async (view, tree) => {
      let t = await act(view, () => fire(one(tree, ROLE.add), "onClick"));
      const sel = allNodes(one(t, ROLE.editor)).find((n) => n.type === "select");
      t = await act(view, () => fire(sel, "onChange", { target: { value: "tavily" } }));
      t = await act(view, () => fire(one(t, ROLE.field, { field: "name" }), "onChange", { target: { value: "新增单Key" } }));
      t = await act(view, () => fire(one(t, ROLE.field, { field: "key" }), "onChange", { target: { value: KEY_A } }));
      return act(view, () => fire(one(t, ROLE.editorSubmit), "onClick"));
    },
    {
      expectCredSet: true,
      verifySaved: (st) => {
        assert.ok(st.user.entries.some((e) => e.name === "新增单Key" && typeof e.credentialRef === "string" && e.credentialRef.length > 0));
      },
    },
  );

  // (c) keyed 双 key 池（+ base 继承 L/E 轮）
  await runSaveIsolationCase(
    "007-1-pool-2keys",
    makeSettingsState({
      base: { searchLog: sampleLogs(), searchLogEnabled: true },
      user: { entries: fixtureEntries(), useOfficialDeepSeekSearch: true, timeoutMs: 25000 },
    }),
    async (view, tree) => {
      let t = await act(view, () => fire(one(tree, ROLE.add), "onClick"));
      const sel = allNodes(one(t, ROLE.editor)).find((n) => n.type === "select");
      t = await act(view, () => fire(sel, "onChange", { target: { value: "openai" } }));
      t = await act(view, () => fire(one(t, ROLE.field, { field: "name" }), "onChange", { target: { value: "新增双Key池" } }));
      t = await act(view, () => fire(byRole(t, ROLE.field, { field: "key" })[0], "onChange", { target: { value: KEY_A } }));
      t = await act(view, () => fire(one(t, "key-add"), "onClick"));
      const keyInputs = byRole(t, ROLE.field, { field: "key" });
      t = await act(view, () => fire(keyInputs[1], "onChange", { target: { value: KEY_B } }));
      return act(view, () => fire(one(t, ROLE.editorSubmit), "onClick"));
    },
    {
      expectCredSet: true,
      verifySaved: (st) => {
        assert.ok(st.user.entries.some((e) => e.name === "新增双Key池" && e.credentialRefs?.length === 2));
      },
    },
  );
});

test("O-SRH-007-2：openEditorFor → submitEditor 编辑各子态逐一独立保存，零触碰 L/E（Refs #218）", async () => {
  // 2a 改名 + legacy 惰性迁移（tavily-a 为单 credentialRef）
  await runSaveIsolationCase(
    "007-2-rename-migrate",
    makeSettingsState({ user: makeRichUser({ searchLogEnabled: false }) }),
    async (view, tree) => {
      let t = await act(view, () => fire(one(tree, ROLE.edit, { entryId: "tavily-a" }), "onClick"));
      t = await act(view, () => fire(one(t, ROLE.field, { field: "name" }), "onChange", { target: { value: "Tavily 改名迁移" } }));
      return act(view, () => fire(one(t, ROLE.editorSubmit), "onClick"));
    },
    {
      verifySaved: (st) => {
        const e = st.user.entries.find((x) => x.id === "tavily-a");
        assert.equal(e.name, "Tavily 改名迁移");
        assert.deepEqual(e.credentialRefs, ["TAVILY_KEY_A"]);
        assert.equal(Object.hasOwn(e, "credentialRef"), false);
      },
    },
  );

  // 2b 换 credentialRef
  await runSaveIsolationCase(
    "007-2-change-ref",
    makeSettingsState({ user: makeRichUser({ searchLogEnabled: true }) }),
    async (view, tree) => {
      let t = await act(view, () => fire(one(tree, ROLE.edit, { entryId: "tavily-a" }), "onClick"));
      t = await act(view, () => fire(one(t, ROLE.field, { field: "credentialRef" }), "onChange", { target: { value: "NEW_REF_218" } }));
      return act(view, () => fire(one(t, ROLE.editorSubmit), "onClick"));
    },
    {
      verifySaved: (st) => {
        assert.equal(st.user.entries.find((x) => x.id === "tavily-a").credentialRef, "NEW_REF_218");
      },
    },
  );

  // 2c 池增槽 & 删槽
  await runSaveIsolationCase(
    "007-2-pool-add-slot",
    makeSettingsState({
      user: makeRichUser({
        entries: [{ id: "pool-e", type: "openai", name: "池", enabled: true, credentialRefs: ["REF_1"] }],
      }),
    }),
    async (view, tree) => {
      let t = await act(view, () => fire(one(tree, ROLE.edit, { entryId: "pool-e" }), "onClick"));
      t = await act(view, () => fire(one(t, "key-add"), "onClick"));
      const ks = byRole(t, ROLE.field, { field: "key" });
      t = await act(view, () => fire(ks[1], "onChange", { target: { value: KEY_B } }));
      return act(view, () => fire(one(t, ROLE.editorSubmit), "onClick"));
    },
    {
      expectCredSet: true,
      verifySaved: (st) => {
        assert.equal(st.user.entries.find((x) => x.id === "pool-e").credentialRefs.length, 2);
      },
    },
  );

  await runSaveIsolationCase(
    "007-2-pool-remove-slot",
    makeSettingsState({
      user: makeRichUser({
        entries: [{ id: "pool-e", type: "openai", name: "池", enabled: true, credentialRefs: ["REF_1", "REF_2"] }],
      }),
    }),
    async (view, tree) => {
      let t = await act(view, () => fire(one(tree, ROLE.edit, { entryId: "pool-e" }), "onClick"));
      const removes = byRole(t, "key-remove");
      t = await act(view, () => fire(removes[1], "onClick"));
      return act(view, () => fire(one(t, ROLE.editorSubmit), "onClick"));
    },
    {
      verifySaved: (st) => {
        assert.deepEqual(st.user.entries.find((x) => x.id === "pool-e").credentialRefs, ["REF_1"]);
      },
    },
  );

  // 2d 固定 proxy 设 / PAC 设 / 清除
  await runSaveIsolationCase(
    "007-2-proxy-fixed",
    makeSettingsState({ user: makeRichUser() }),
    async (view, tree) => {
      let t = await act(view, () => fire(one(tree, ROLE.edit, { entryId: "bing-c" }), "onClick"));
      t = await act(view, () => fire(one(t, "proxy-field", { field: "proxy" }), "onChange", { target: { value: "http://proxy218.invalid:8080" } }));
      return act(view, () => fire(one(t, ROLE.editorSubmit), "onClick"));
    },
    {
      verifySaved: (st) => {
        assert.equal(st.user.entries.find((x) => x.id === "bing-c").proxy, "http://proxy218.invalid:8080");
      },
    },
  );

  await runSaveIsolationCase(
    "007-2-proxy-pac",
    makeSettingsState({ user: makeRichUser() }),
    async (view, tree) => {
      let t = await act(view, () => fire(one(tree, ROLE.edit, { entryId: "bing-c" }), "onClick"));
      t = await act(view, () => fire(one(t, "proxy-field", { field: "proxy" }), "onChange", { target: { value: "pac:http://127.0.0.1:8888/p.pac" } }));
      return act(view, () => fire(one(t, ROLE.editorSubmit), "onClick"));
    },
    {
      verifySaved: (st) => {
        assert.deepEqual(st.user.entries.find((x) => x.id === "bing-c").proxy, { pac: "http://127.0.0.1:8888/p.pac" });
      },
    },
  );

  await runSaveIsolationCase(
    "007-2-proxy-clear",
    makeSettingsState({
      user: makeRichUser({
        entries: [{ id: "bing-c", type: "bing", name: "Bing 公开", enabled: true, proxy: "http://proxy218.invalid:8080" }],
      }),
    }),
    async (view, tree) => {
      let t = await act(view, () => fire(one(tree, ROLE.edit, { entryId: "bing-c" }), "onClick"));
      t = await act(view, () => fire(one(t, "proxy-clear", { entryId: "bing-c" }), "onClick"));
      return act(view, () => fire(one(t, ROLE.editorSubmit), "onClick"));
    },
    {
      verifySaved: (st) => {
        assert.equal(Object.hasOwn(st.user.entries.find((x) => x.id === "bing-c"), "proxy"), false);
      },
    },
  );

  // 2e retryToggle 关 / 开
  await runSaveIsolationCase(
    "007-2-retry-off",
    makeSettingsState({ user: makeRichUser() }),
    async (view, tree) => {
      let t = await act(view, () => fire(one(tree, ROLE.edit, { entryId: "bing-c" }), "onClick"));
      t = await act(view, () => fire(one(t, ROLE.retryToggle, { entryId: "bing-c" }), "onChange", { target: { checked: false } }));
      return act(view, () => fire(one(t, ROLE.editorSubmit), "onClick"));
    },
    {
      verifySaved: (st) => {
        assert.equal(st.user.entries.find((x) => x.id === "bing-c").proxyPin, "directOnly");
      },
    },
  );

  // 2f minBudgetMs 设 / 清
  await runSaveIsolationCase(
    "007-2-minbudget-set",
    makeSettingsState({ user: makeRichUser() }),
    async (view, tree) => {
      let t = await act(view, () => fire(one(tree, ROLE.edit, { entryId: "bing-c" }), "onClick"));
      t = await act(view, () => fire(one(t, ROLE.field, { field: "minBudgetMs" }), "onChange", { target: { value: "500" } }));
      return act(view, () => fire(one(t, ROLE.editorSubmit), "onClick"));
    },
    {
      verifySaved: (st) => {
        assert.equal(st.user.entries.find((x) => x.id === "bing-c").minBudgetMs, 500);
      },
    },
  );

  await runSaveIsolationCase(
    "007-2-minbudget-clear",
    makeSettingsState({
      user: makeRichUser({
        entries: [{ id: "bing-c", type: "bing", name: "Bing 公开", enabled: true, minBudgetMs: 500 }],
      }),
    }),
    async (view, tree) => {
      let t = await act(view, () => fire(one(tree, ROLE.edit, { entryId: "bing-c" }), "onClick"));
      t = await act(view, () => fire(one(t, ROLE.field, { field: "minBudgetMs" }), "onChange", { target: { value: "" } }));
      return act(view, () => fire(one(t, ROLE.editorSubmit), "onClick"));
    },
    {
      verifySaved: (st) => {
        assert.equal(Object.hasOwn(st.user.entries.find((x) => x.id === "bing-c"), "minBudgetMs"), false);
      },
    },
  );
});

test("O-SRH-007-3..4：enabledToggleChange 条目启停（user 与 base 继承两轮）零触碰 L/E（Refs #218）", async () => {
  // O-SRH-007-3: true -> false (user + base)
  await runSaveIsolationCase(
    "007-3-user",
    makeSettingsState({ user: makeRichUser({ searchLogEnabled: false }) }),
    async (view, tree) => act(view, () => fire(one(tree, ROLE.enabled, { entryId: "exa-b" }), "onChange", { target: { checked: false } })),
    { verifySaved: (st) => assert.equal(st.user.entries.find((e) => e.id === "exa-b").enabled, false) },
  );

  await runSaveIsolationCase(
    "007-3-base",
    makeSettingsState({
      base: { entries: fixtureEntries(), searchLog: sampleLogs(), searchLogEnabled: true },
      user: { useOfficialDeepSeekSearch: true, timeoutMs: 25000 },
    }),
    async (view, tree) => act(view, () => fire(one(tree, ROLE.enabled, { entryId: "exa-b" }), "onChange", { target: { checked: false } })),
    { verifySaved: (st) => assert.equal(st.user.entries.find((e) => e.id === "exa-b").enabled, false) },
  );

  // O-SRH-007-4: false -> true (user + base)
  const disabledUserEntries = fixtureEntries().map((e) => (e.id === "exa-b" ? { ...e, enabled: false } : e));
  await runSaveIsolationCase(
    "007-4-user",
    makeSettingsState({ user: makeRichUser({ entries: disabledUserEntries, searchLogEnabled: true }) }),
    async (view, tree) => act(view, () => fire(one(tree, ROLE.enabled, { entryId: "exa-b" }), "onChange", { target: { checked: true } })),
    { verifySaved: (st) => assert.equal(st.user.entries.find((e) => e.id === "exa-b").enabled, true) },
  );

  await runSaveIsolationCase(
    "007-4-base",
    makeSettingsState({
      base: { entries: disabledUserEntries, searchLog: sampleLogs(), searchLogEnabled: false },
      user: { useOfficialDeepSeekSearch: true, timeoutMs: 25000 },
    }),
    async (view, tree) => act(view, () => fire(one(tree, ROLE.enabled, { entryId: "exa-b" }), "onChange", { target: { checked: true } })),
    { verifySaved: (st) => assert.equal(st.user.entries.find((e) => e.id === "exa-b").enabled, true) },
  );
});

test("O-SRH-007-5..8：键盘 ArrowUp/ArrowDown 与 card.onDrop 上下半分插排序零触碰 L/E（Refs #218）", async () => {
  // O-SRH-007-5: ArrowUp (user + base)
  await runSaveIsolationCase(
    "007-5-arrowup-user",
    makeSettingsState({ user: makeRichUser() }),
    async (view, tree) => act(view, () => fire(one(tree, ROLE.dragHandle, { entryId: "exa-b" }), "onKeyDown", { key: "ArrowUp", preventDefault() {} })),
    { verifySaved: (st) => assert.deepEqual(st.user.entries.map((e) => e.id), ["exa-b", "tavily-a", "bing-c"]) },
  );
  await runSaveIsolationCase(
    "007-5-arrowup-base",
    makeSettingsState({
      base: { entries: fixtureEntries(), searchLog: sampleLogs(), searchLogEnabled: true },
      user: { useOfficialDeepSeekSearch: true, timeoutMs: 25000 },
    }),
    async (view, tree) => act(view, () => fire(one(tree, ROLE.dragHandle, { entryId: "exa-b" }), "onKeyDown", { key: "ArrowUp", preventDefault() {} })),
    { verifySaved: (st) => assert.deepEqual(st.user.entries.map((e) => e.id), ["exa-b", "tavily-a", "bing-c"]) },
  );

  // O-SRH-007-6: ArrowDown (user + base)
  await runSaveIsolationCase(
    "007-6-arrowdown-user",
    makeSettingsState({ user: makeRichUser() }),
    async (view, tree) => act(view, () => fire(one(tree, ROLE.dragHandle, { entryId: "exa-b" }), "onKeyDown", { key: "ArrowDown", preventDefault() {} })),
    { verifySaved: (st) => assert.deepEqual(st.user.entries.map((e) => e.id), ["tavily-a", "bing-c", "exa-b"]) },
  );

  // O-SRH-007-7: card.onDrop 上半部 before 插入（bing-c 拖到 tavily-a 上半部）
  const dropEvent = (movingId, clientY) => ({
    preventDefault() {},
    clientY,
    currentTarget: {
      getBoundingClientRect: () => ({ top: 100, height: 100 }),
      removeAttribute() {},
      closest: () => null,
    },
    dataTransfer: { getData: (fmt) => (fmt === "text/plain" ? movingId : "") },
  });
  await runSaveIsolationCase(
    "007-7-drop-before",
    makeSettingsState({ user: makeRichUser() }),
    async (view, tree) => act(view, () => fire(one(tree, ROLE.card, { entryId: "tavily-a" }), "onDrop", dropEvent("bing-c", 120))),
    { verifySaved: (st) => assert.deepEqual(st.user.entries.map((e) => e.id), ["bing-c", "tavily-a", "exa-b"]) },
  );

  // O-SRH-007-8: card.onDrop 下半部 after 插入（tavily-a 拖到 bing-c 下半部）
  await runSaveIsolationCase(
    "007-8-drop-after",
    makeSettingsState({ user: makeRichUser() }),
    async (view, tree) => act(view, () => fire(one(tree, ROLE.card, { entryId: "bing-c" }), "onDrop", dropEvent("tavily-a", 180))),
    { verifySaved: (st) => assert.deepEqual(st.user.entries.map((e) => e.id), ["exa-b", "bing-c", "tavily-a"]) },
  );
});

test("O-SRH-007-9..11：confirmRemoveClick 删除（user 列表 / base 多行 / base 最后一行）零触碰 L/E（Refs #218）", async () => {
  // O-SRH-007-9: user 删除一行
  await runSaveIsolationCase(
    "007-9-del-user",
    makeSettingsState({ user: makeRichUser() }),
    async (view, tree) => {
      const t = await act(view, () => fire(one(tree, ROLE.remove, { entryId: "exa-b" }), "onClick"));
      return act(view, () => fire(one(t, ROLE.confirmRemove, { entryId: "exa-b" }), "onClick"));
    },
    { verifySaved: (st) => assert.deepEqual(st.user.entries.map((e) => e.id), ["tavily-a", "bing-c"]) },
  );

  // O-SRH-007-10: base 多行删一行，兄弟行仍在
  await runSaveIsolationCase(
    "007-10-del-base-multi",
    makeSettingsState({
      base: { entries: fixtureEntries(), searchLog: sampleLogs(), searchLogEnabled: true },
      user: { useOfficialDeepSeekSearch: true, timeoutMs: 25000 },
    }),
    async (view, tree) => {
      const t = await act(view, () => fire(one(tree, ROLE.remove, { entryId: "exa-b" }), "onClick"));
      return act(view, () => fire(one(t, ROLE.confirmRemove, { entryId: "exa-b" }), "onClick"));
    },
    { verifySaved: (st) => assert.deepEqual(st.user.entries.map((e) => e.id), ["tavily-a", "bing-c"]) },
  );

  // O-SRH-007-11: base 仅一行、user.entries 缺失，删除后写 user.entries=[] 遮蔽 base
  await runSaveIsolationCase(
    "007-11-del-base-last",
    makeSettingsState({
      base: { entries: [fixtureEntries()[2]], searchLog: sampleLogs(), searchLogEnabled: false },
      user: { useOfficialDeepSeekSearch: true, timeoutMs: 25000 },
    }),
    async (view, tree) => {
      const t = await act(view, () => fire(one(tree, ROLE.remove, { entryId: "bing-c" }), "onClick"));
      return act(view, () => fire(one(t, ROLE.confirmRemove, { entryId: "bing-c" }), "onClick"));
    },
    { verifySaved: (st) => assert.deepEqual(st.user.entries, []) },
  );
});

test("O-SRH-007-12..15：officialToggleChange 与 timeoutCommit (onBlur / Enter+blur) 零触碰 L/E（Refs #218）", async () => {
  // O-SRH-007-12: true -> false (user + base)
  await runSaveIsolationCase(
    "007-12-official-off",
    makeSettingsState({ user: makeRichUser({ useOfficialDeepSeekSearch: true }) }),
    async (view, tree) => act(view, () => fire(one(tree, ROLE.officialToggle), "onChange", { target: { checked: false } })),
    { verifySaved: (st) => assert.equal(st.user.useOfficialDeepSeekSearch, false) },
  );
  await runSaveIsolationCase(
    "007-12-official-off-base",
    makeSettingsState({
      base: { useOfficialDeepSeekSearch: true, searchLog: sampleLogs(), searchLogEnabled: true },
      user: { entries: fixtureEntries(), timeoutMs: 25000 },
    }),
    async (view, tree) => act(view, () => fire(one(tree, ROLE.officialToggle), "onChange", { target: { checked: false } })),
    { verifySaved: (st) => assert.equal(st.user.useOfficialDeepSeekSearch, false) },
  );

  // O-SRH-007-13: false -> true
  await runSaveIsolationCase(
    "007-13-official-on",
    makeSettingsState({ user: makeRichUser({ useOfficialDeepSeekSearch: false }) }),
    async (view, tree) => act(view, () => fire(one(tree, ROLE.officialToggle), "onChange", { target: { checked: true } })),
    { verifySaved: (st) => assert.equal(st.user.useOfficialDeepSeekSearch, true) },
  );

  // O-SRH-007-14: timeout onBlur
  await runSaveIsolationCase(
    "007-14-timeout-blur",
    makeSettingsState({ user: makeRichUser({ timeoutMs: 25000 }) }),
    async (view, tree) => {
      const t = await act(view, () => fire(one(tree, ROLE.field, { field: "timeoutMs" }), "onChange", { target: { value: "15000" } }));
      return act(view, () => fire(one(t, ROLE.field, { field: "timeoutMs" }), "onBlur", { currentTarget: { value: "15000" } }));
    },
    { verifySaved: (st) => assert.equal(st.user.timeoutMs, 15000) },
  );

  // O-SRH-007-15: timeout Enter 后同值 blur 不发第 2 次 mutate
  await runSaveIsolationCase(
    "007-15-timeout-enter-blur",
    makeSettingsState({ user: makeRichUser({ timeoutMs: 25000 }) }),
    async (view, tree) => {
      let t = await act(view, () => fire(one(tree, ROLE.field, { field: "timeoutMs" }), "onChange", { target: { value: "18000" } }));
      t = await act(view, () => fire(one(t, ROLE.field, { field: "timeoutMs" }), "onKeyDown", { key: "Enter", preventDefault() {}, currentTarget: { value: "18000" } }));
      return act(view, () => fire(one(t, ROLE.field, { field: "timeoutMs" }), "onBlur", { currentTarget: { value: "18000" } }));
    },
    { verifySaved: (st) => assert.equal(st.user.timeoutMs, 18000) },
  );
});

test("O-SRH-007-16..18：commitHandshake 三态迁移（->off / off->relaxed / relaxed->strict）零触碰 L/E（Refs #218）", async () => {
  // O-SRH-007-16: relaxed -> off
  await runSaveIsolationCase(
    "007-16-hs-off",
    makeSettingsState({ user: makeRichUser({ handshakeTimeout: "relaxed" }) }),
    async (view, tree) => act(view, () => fire(one(tree, "handshake-timeout"), "onChange", { target: { value: "off" } })),
    { verifySaved: (st) => assert.equal(st.user.handshakeTimeout, "off") },
  );

  // O-SRH-007-17: off -> relaxed
  await runSaveIsolationCase(
    "007-17-hs-relaxed",
    makeSettingsState({ user: makeRichUser({ handshakeTimeout: "off" }) }),
    async (view, tree) => act(view, () => fire(one(tree, "handshake-timeout"), "onChange", { target: { value: "relaxed" } })),
    { verifySaved: (st) => assert.equal(st.user.handshakeTimeout, "relaxed") },
  );

  // O-SRH-007-18: relaxed -> strict
  await runSaveIsolationCase(
    "007-18-hs-strict",
    makeSettingsState({ user: makeRichUser({ handshakeTimeout: "relaxed" }) }),
    async (view, tree) => act(view, () => fire(one(tree, "handshake-timeout"), "onChange", { target: { value: "strict" } })),
    { verifySaved: (st) => assert.equal(st.user.handshakeTimeout, "strict") },
  );
});

test("O-SRH-007-19..23：commitEscalation（新增/替换/空输入cleanup）与 commitPacUnsandboxed（开关）零触碰 L/E（Refs #218）", async () => {
  // O-SRH-007-19: 全局代理首次录入
  await runSaveIsolationCase(
    "007-19-gp-new",
    makeSettingsState({ user: makeRichUser({ globalProxy: undefined }) }),
    async (view, tree) => {
      const t = await act(view, () => fire(one(tree, ROLE.globalProxyInput), "onChange", { target: { value: PROXY_URL_218 } }));
      return act(view, () => fire(one(t, ROLE.escalationSave), "onClick"));
    },
    {
      expectCredSet: true,
      verifySaved: (st) => {
        assert.equal(typeof st.user.globalProxy, "string");
        assert.ok(st.user.globalProxy.length > 0);
      },
    },
  );

  // O-SRH-007-20: 已有 globalProxy 替换新地址
  await runSaveIsolationCase(
    "007-20-gp-replace",
    makeSettingsState({ user: makeRichUser({ globalProxy: "OLD_GP_REF" }) }),
    async (view, tree) => {
      const t = await act(view, () => fire(one(tree, ROLE.globalProxyInput), "onChange", { target: { value: "http://proxy218.invalid:8888" } }));
      return act(view, () => fire(one(t, ROLE.escalationSave), "onClick"));
    },
    {
      expectCredSet: true,
      verifySaved: (st) => {
        assert.notEqual(st.user.globalProxy, "OLD_GP_REF");
      },
    },
  );

  // O-SRH-007-21: 空输入 persist 分支（别处有 legacy 明文 apiKey 需 cleanup）
  await runSaveIsolationCase(
    "007-21-gp-empty-cleanup",
    makeSettingsState({ user: makeRichUser({ apiKey: "sk-TEST-legacy-secret" }) }),
    async (view, tree) => act(view, () => fire(one(tree, ROLE.escalationSave), "onClick")),
    {
      expectCredSet: false,
      verifySaved: (st, _tree, ops) => {
        assert.equal(Object.hasOwn(st.user, "apiKey"), false, "legacy 明文 apiKey 必须被 cleanup");
        assert.ok(ops.some((op) => op.op === "unset" && op.path[0] === "apiKey"));
      },
    },
  );

  // O-SRH-007-22: allowUnsandboxedPac true -> false
  await runSaveIsolationCase(
    "007-22-pac-off",
    makeSettingsState({ user: makeRichUser({ allowUnsandboxedPac: true }) }),
    async (view, tree) => act(view, () => fire(one(tree, "pac-unsandboxed-toggle"), "onChange", { target: { checked: false } })),
    { verifySaved: (st) => assert.equal(st.user.allowUnsandboxedPac, false) },
  );

  // O-SRH-007-23: allowUnsandboxedPac false -> true
  await runSaveIsolationCase(
    "007-23-pac-on",
    makeSettingsState({ user: makeRichUser({ allowUnsandboxedPac: false }) }),
    async (view, tree) => act(view, () => fire(one(tree, "pac-unsandboxed-toggle"), "onChange", { target: { checked: true } })),
    { verifySaved: (st) => assert.equal(st.user.allowUnsandboxedPac, true) },
  );
});

test("O-SRH-007-SKIP-fetch-ui [SKIP]：fetch 编辑器保存路径不存在（#176 不可达格，Refs #218）", (t) => {
  const src = entrySource();
  assert.ok(src.includes("FETCH_CONFIG_KEYS"), "FETCH_CONFIG_KEYS 仅为保留键保护集合");
  t.skip("src/client-entry.js 当前不存在 fetch UI 保存入口；如未来新增必须同步补全写域隔离矩阵（Refs #218 / #176）");
});

test("O-SRH-007-SKIP-proxy-escalation [SKIP]：已退役 proxyEscalation 总闸写路（#176 不可达格，Refs #218）", (t) => {
  const src = entrySource();
  assert.equal(src.includes('data-role": "escalation-toggle"'), false, "proxyEscalation 总闸控件已退役");
  t.skip("proxyEscalation 总闸已退役，仅保留隐藏兼容读面，无现行写入控件（Refs #218 / #176）");
});

test("O-SRH-007-24：Component.contract.toOps 保护 L/E 不被 unset 且 finalizeOps 保留 L.hops[].key（Refs #218）", async () => {
  await withEnv(makeSettingsState(), async () => {
    const view = await loadSection("007-24-contract");
    const contract = view.rec.Component.contract;
    const current = {
      entries: fixtureEntries(),
      useOfficialDeepSeekSearch: true,
      timeoutMs: 25000,
      searchLog: sampleLogs(),
      searchLogEnabled: false,
    };
    // next 省略 searchLog & searchLogEnabled（既有写路行为）
    const next = {
      entries: fixtureEntries().map((e) => (e.id === "bing-c" ? { ...e, name: "Bing 改名" } : e)),
      useOfficialDeepSeekSearch: true,
      timeoutMs: 25000,
    };
    const ops = contract.toOps(next, current);
    assert.ok(ops.length >= 1, "改名必须生成 ops");
    for (const op of ops) {
      assert.equal(opTouchesSearchLog(op), false, `toOps 省略 L/E 时不得产生 unset/set L/E: ${JSON.stringify(op)}`);
    }
    const applied = applyOps(current, ops);
    assert.deepEqual(applied.searchLog, current.searchLog, "L 与 L.hops[].key 必须原样保留");
    assert.equal(applied.searchLogEnabled, false);
  });

  // 真实面板触发 finalizeOps（含 legacy apiKey 清理）时，L.hops[].key: {index, size} 必须完好保留
  await runSaveIsolationCase(
    "007-24-finalizeOps-keeps-hop-key",
    makeSettingsState({ user: makeRichUser({ apiKey: "sk-TEST-legacy-to-clean" }) }),
    async (view, tree) => act(view, () => fire(one(tree, ROLE.officialToggle), "onChange", { target: { checked: false } })),
    {
      verifySaved: (st, _tree, ops) => {
        assert.ok(ops.some((op) => op.op === "unset" && op.path[0] === "apiKey"), "legacy apiKey 必须被清理");
        assert.deepEqual(st.user.searchLog[0].hops[1].key, { index: 2, size: 3 }, "L.hops[].key {index,size} 不得被 secret 闭集误删");
      },
    },
  );
});

// ═══════════════════════════════════════════════════════════════════════════════
// §7.3 O-SRH-007-26 扩展矩阵（V1-a..f 覆盖 5 个既有发送面 + 2 个历史区发送面）
// ═══════════════════════════════════════════════════════════════════════════════

const ALL_7_SEND_SURFACES = [
  {
    name: "commitDiscrete (officialToggle)",
    expectCredSet: false,
    prepare: (_view, tree) => tree,
    trigger: (view, tree) => act(view, () => fire(one(tree, ROLE.officialToggle), "onChange", { target: { checked: false } })),
    verifyApplied: (st) => assert.equal(st.user.useOfficialDeepSeekSearch, false),
    expectNotice: null,
  },
  {
    name: "commitEscalation (globalProxy)",
    expectCredSet: true,
    prepare: async (view, tree) => act(view, () => fire(one(tree, ROLE.globalProxyInput), "onChange", { target: { value: PROXY_URL_218 } })),
    trigger: (view, tree) => act(view, () => fire(one(tree, ROLE.escalationSave), "onClick")),
    verifyApplied: (st) => assert.ok(typeof st.user.globalProxy === "string" && st.user.globalProxy !== "SRH218_GLOBAL_PROXY_OLD"),
    expectNotice: "已保存设置。",
  },
  {
    name: "commitPacUnsandboxed",
    expectCredSet: false,
    prepare: (_view, tree) => tree,
    trigger: (view, tree) => act(view, () => fire(one(tree, "pac-unsandboxed-toggle"), "onChange", { target: { checked: true } })),
    verifyApplied: (st) => assert.equal(st.user.allowUnsandboxedPac, true),
    expectNotice: "已保存设置。",
  },
  {
    name: "commitHandshake",
    expectCredSet: false,
    prepare: (_view, tree) => tree,
    trigger: (view, tree) => act(view, () => fire(one(tree, "handshake-timeout"), "onChange", { target: { value: "strict" } })),
    verifyApplied: (st) => assert.equal(st.user.handshakeTimeout, "strict"),
    expectNotice: "已保存设置。",
  },
  {
    name: "submitEditor",
    expectCredSet: true,
    prepare: async (view, tree) => {
      let t = await act(view, () => fire(one(tree, ROLE.edit, { entryId: "exa-b" }), "onClick"));
      t = await act(view, () => fire(one(t, ROLE.field, { field: "name" }), "onChange", { target: { value: "Exa 冲突重放" } }));
      t = await act(view, () => fire(one(t, ROLE.field, { field: "key" }), "onChange", { target: { value: KEY_A } }));
      return t;
    },
    trigger: (view, tree) => act(view, () => fire(one(tree, ROLE.editorSubmit), "onClick")),
    verifyApplied: (st) => assert.equal(st.user.entries.find((e) => e.id === "exa-b").name, "Exa 冲突重放"),
    expectNotice: "已保存 Exa 冲突重放。",
  },
  {
    name: "commitSearchLogEnabled",
    expectCredSet: false,
    needsSearchLogView: true, // ⑧b：触发钮在搜索记录视图内——V1 runner 仅此两面开视图
    prepare: (_view, tree) => tree,
    trigger: (view, tree) => act(view, () => fire(one(tree, ROLE.searchLogEnabled), "onChange", { target: { checked: true } })),
    verifyApplied: (st) => assert.equal(st.user.searchLogEnabled, true),
    expectNotice: null,
  },
  {
    name: "clearSearchLog",
    expectCredSet: false,
    isClearLog: true,
    needsSearchLogView: true, // ⑧b：清空钮/确认在调用记录视图内——仅此两面开视图
    prepare: async (view, tree) => act(view, () => fire(one(tree, ROLE.searchLogClear), "onClick")),
    trigger: (view, tree) => act(view, () => fire(one(tree, ROLE.searchLogConfirmClear), "onClick")),
    verifyApplied: (st) => {
      assert.deepEqual(st.user.searchLog, []);
      assert.deepEqual(st.user.fetchLog, []);
    },
    expectNotice: "已保存设置。",
  },
];

/** 本地包裹 globalThis.fetch（不修改 helper 语义），注入真实 settings/conflict wire 封套。 */
function installConflictWrapper(state, fetchStub, viewRef, { script }) {
  const baseFetch = globalThis.fetch;
  let mutateAttempt = 0;
  let transientErrorsObserved = 0;
  const conflictRecord = { ts: 1_700_000_099_000, q: "并发后台搜索", end: "OK", ms: 4, hops: [] };

  globalThis.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(String(init.body)) : null;
    if (body?.method === "settings/mutate" || String(url).includes("settings/mutate")) {
      mutateAttempt += 1;
      const mode = script[mutateAttempt - 1] ?? "ok";
      if (mode && typeof mode === "object" && mode.conflict) {
        // 同步推进 revision 并由后台写入 L（模拟真实宿主 volatile 写）
        state.revision = mode.actual;
        state.user.searchLog = [conflictRecord, ...(state.user.searchLog ?? [])];
        // 记录本次请求（复用 fetchStub 的 calls 记录格式）
        const pathName = new URL(String(url), "http://127.0.0.1:50606").pathname;
        fetchStub.calls.push({
          seq: fetchStub.calls.length,
          url: String(url),
          path: pathName,
          method: init.method,
          kind: "settings/mutate",
          body,
        });
        // 返回宿主真实 settings/conflict 拒绝封套
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: false,
            error: {
              code: "settings/conflict",
              message: `settings/conflict: expected revision ${mode.expected}, actual ${mode.actual}`,
              details: { expected: mode.expected, actual: mode.actual },
            },
          }),
          text: async () => "",
        };
      }
      if (mode === "save-failed") {
        const pathName = new URL(String(url), "http://127.0.0.1:50606").pathname;
        fetchStub.calls.push({ seq: fetchStub.calls.length, url: String(url), path: pathName, method: init.method, kind: "settings/mutate", body });
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: false, error: { code: "CONFIG_SAVE_FAILED", message: "synthetic save failure" } }),
          text: async () => "",
        };
      }
      if (mode === "throw") {
        const pathName = new URL(String(url), "http://127.0.0.1:50606").pathname;
        fetchStub.calls.push({ seq: fetchStub.calls.length, url: String(url), path: pathName, method: init.method, kind: "settings/mutate", body });
        throw new TypeError("synthetic network error");
      }
    }
    if (body?.method === "settings/describe" && viewRef.current && mutateAttempt > 0) {
      // 在第二次 mutate 之后、load(true) 之前抓一次瞬态错误（V1-a 零瞬时 alert 呈现）
      const midTree = viewRef.current.hook.render(viewRef.current.Component, { close() {} }).tree;
      if (byRole(midTree, ROLE.saveError).length > 0) transientErrorsObserved += 1;
    }
    return baseFetch(url, init);
  };

  return {
    conflictRecord,
    transientErrorsObserved: () => transientErrorsObserved,
    restore: () => {
      globalThis.fetch = baseFetch;
    },
  };
}

for (const surface of ALL_7_SEND_SURFACES) {
  test(`O-SRH-007-26 V1-a [${surface.name}]：首撞 settings/conflict(7→9) 同 ops 自动重放恰 1 次且零错误呈现（Refs #218）`, async () => {
    const state = makeSettingsState({ revision: 7, user: makeRichUser() });
    await withEnv(state, async ({ fetchStub }) => {
      const viewRef = { current: null };
      const wrapper = installConflictWrapper(state, fetchStub, viewRef, {
        script: [{ conflict: true, expected: 7, actual: 9 }, "ok"],
      });
      try {
        const { view, tree } = await openPanel(`v1a-${surface.name}`, state);
        viewRef.current = view;
        const openedTree = surface.needsSearchLogView ? await openSearchLogList(view, tree) : tree; // ⑧b：仅 searchlog 面开视图
        const prepared = await surface.prepare(view, openedTree);
        const descBefore = fetchStub.describes().length;
        const mutBefore = fetchStub.mutates().length;
        const credBefore = fetchStub.credentialSets().length;

        const afterTree = await surface.trigger(view, prepared);
        const muts = fetchStub.mutates().slice(mutBefore);
        const creds = fetchStub.credentialSets().slice(credBefore);

        assert.equal(muts.length, 2, `${surface.name}: V1-a 必须恰发出 2 次 mutate`);
        assert.equal(muts[0].body.payload.args.expectedRevision, 7);
        assert.equal(muts[1].body.payload.args.expectedRevision, 9, `${surface.name}: 第 2 次须使用 actual=9`);
        assert.deepEqual(opsOf(muts[1]), opsOf(muts[0]), `${surface.name}: 重放必须携逐字节相同 ops`);
        assert.equal(muts[1].body.payload.args.ns, "search-chain");
        assert.equal(byRole(afterTree, ROLE.saveError).length, 0, `${surface.name}: 终态零错误呈现`);
        assert.equal(wrapper.transientErrorsObserved(), 0, `${surface.name}: 重放成功前亦不得出现瞬时 alert`);
        assert.equal(fetchStub.describes().length - descBefore, 1, `${surface.name}: 成功后只 load(true) 一次`);
        assert.equal(creds.length, surface.expectCredSet ? 1 : 0, `${surface.name}: credentials/set 不得重复发送`);

        surface.verifyApplied(state);
        if (!surface.isClearLog) {
          assert.ok(state.user.searchLog.some((r) => r.q === "并发后台搜索"), `${surface.name}: 后台新落 L 不得丢失`);
        }
        if (surface.expectNotice) {
          assert.equal(textOf(one(afterTree, ROLE.saveStatus)), surface.expectNotice);
        } else {
          assert.equal(byRole(afterTree, ROLE.saveStatus).length, 0, `${surface.name}: 原无 notice 政策不变`);
        }
      } finally {
        wrapper.restore();
      }
    });
  });

  test(`O-SRH-007-26 V1-b [${surface.name}]：再撞硬止(7→9→10) 停在 2 次、呈错解锁、L 不丢（Refs #218）`, async () => {
    const state = makeSettingsState({ revision: 7, user: makeRichUser() });
    await withEnv(state, async ({ fetchStub }) => {
      const viewRef = { current: null };
      const wrapper = installConflictWrapper(state, fetchStub, viewRef, {
        script: [
          { conflict: true, expected: 7, actual: 9 },
          { conflict: true, expected: 9, actual: 10 },
          { conflict: true, expected: 10, actual: 11 },
        ],
      });
      try {
        const { view, tree } = await openPanel(`v1b-${surface.name}`, state);
        viewRef.current = view;
        const openedTree = surface.needsSearchLogView ? await openSearchLogList(view, tree) : tree; // ⑧b：仅 searchlog 面开视图
        const prepared = await surface.prepare(view, openedTree);
        const mutBefore = fetchStub.mutates().length;
        const afterTree = await surface.trigger(view, prepared);
        const muts = fetchStub.mutates().slice(mutBefore);

        assert.equal(muts.length, 2, `${surface.name}: 再撞必须停在 2 次，不得发第 3 次`);
        assert.ok(byRole(afterTree, ROLE.saveError).length >= 1, `${surface.name}: 再撞须呈既有错误 alert`);
        // busy 必须解除
        // ⑧b busy 探针按视图态分流：searchlog 视图态探刷新钮；设置视图态编辑器开（submitEditor，
        // add-tool 与编辑器互斥缺席）探编辑器名称字段；素设置视图探 add-tool（三者均 disabled:locked）。
        const busyNode = surface.needsSearchLogView
          ? one(afterTree, ROLE.searchLogRefresh)
          : surface.name === "submitEditor"
            ? one(afterTree, ROLE.field, { field: "name" })
            : one(afterTree, ROLE.add);
        assert.equal(busyNode.props.disabled, false, `${surface.name}: 再撞后 busy 须解除`);
        if (surface.name === "submitEditor") {
          assert.equal(one(afterTree, ROLE.field, { field: "name" }).props.value, "Exa 冲突重放", "编辑器名称草稿须保留");
          assert.equal(one(afterTree, ROLE.field, { field: "key" }).props.value, KEY_A, "编辑器 key 草稿须保留");
        }
      } finally {
        wrapper.restore();
      }
    });
  });

  test(`O-SRH-007-26 V1-c [${surface.name}]：首撞后重放遇 save-failed / 抛错停在 2 次且呈错（Refs #218）`, async () => {
    for (const secondMode of ["save-failed", "throw"]) {
      const state = makeSettingsState({ revision: 7, user: makeRichUser() });
      await withEnv(state, async ({ fetchStub }) => {
        const viewRef = { current: null };
        const wrapper = installConflictWrapper(state, fetchStub, viewRef, {
          script: [{ conflict: true, expected: 7, actual: 9 }, secondMode],
        });
        try {
          const { view, tree } = await openPanel(`v1c-${secondMode}-${surface.name}`, state);
          viewRef.current = view;
          const openedTree = surface.needsSearchLogView ? await openSearchLogList(view, tree) : tree; // ⑧b：仅 searchlog 面开视图（视图整页替换设置页——非 searchlog 面须设置视图）
          const prepared = await surface.prepare(view, openedTree);
          const mutBefore = fetchStub.mutates().length;
          const credBefore = fetchStub.credentialSets().length;
          const afterTree = await surface.trigger(view, prepared);

          assert.equal(fetchStub.mutates().length - mutBefore, 2, `${surface.name} (${secondMode}): 恰 2 次 mutate`);
          assert.equal(fetchStub.credentialSets().length - credBefore, surface.expectCredSet ? 1 : 0, "不得重复 credentials/set");
          assert.ok(byRole(afterTree, ROLE.saveError).length >= 1, `${surface.name} (${secondMode}): 错误槽 alert 在场`);
        } finally {
          wrapper.restore();
        }
      });
    }
  });

  test(`O-SRH-007-26 V1-d [${surface.name}]：首次非冲突拒绝（save-failed / throw）不重放（Refs #218）`, async () => {
    for (const firstMode of ["save-failed", "throw"]) {
      const state = makeSettingsState({ revision: 7, user: makeRichUser() });
      await withEnv(state, async ({ fetchStub }) => {
        const viewRef = { current: null };
        const wrapper = installConflictWrapper(state, fetchStub, viewRef, { script: [firstMode] });
        try {
          const { view, tree } = await openPanel(`v1d-${firstMode}-${surface.name}`, state);
          viewRef.current = view;
          const openedTree = surface.needsSearchLogView ? await openSearchLogList(view, tree) : tree; // ⑧b：仅 searchlog 面开视图（视图整页替换设置页——非 searchlog 面须设置视图）
          const prepared = await surface.prepare(view, openedTree);
          const mutBefore = fetchStub.mutates().length;
          const afterTree = await surface.trigger(view, prepared);
          assert.equal(fetchStub.mutates().length - mutBefore, 1, `${surface.name} (${firstMode}): 非冲突拒绝不得重放`);
          assert.ok(byRole(afterTree, ROLE.saveError).length >= 1);
        } finally {
          wrapper.restore();
        }
      });
    }
  });

  test(`O-SRH-007-26 V1-e [${surface.name}]：无冲突正常保存恰 1 次 mutate + 1 次 describe（Refs #218）`, async () => {
    const state = makeSettingsState({ revision: 7, user: makeRichUser() });
    await withEnv(state, async ({ fetchStub }) => {
      const { view, tree } = await openPanel(`v1e-${surface.name}`, state);
      const openedTree = surface.needsSearchLogView ? await openSearchLogList(view, tree) : tree; // ⑧b：仅 searchlog 面开视图
      const prepared = await surface.prepare(view, openedTree);
      const mutBefore = fetchStub.mutates().length;
      const descBefore = fetchStub.describes().length;
      await surface.trigger(view, prepared);
      assert.equal(fetchStub.mutates().length - mutBefore, 1);
      assert.equal(fetchStub.describes().length - descBefore, 1);
      assert.equal(fetchStub.mutates().at(-1).body.payload.args.expectedRevision, 7);
    });
  });
}

test("O-SRH-007-26 V1-d/f：校验拒绝 0 mutate；draftCacheApply 版本变化只提示保留草稿、不自动重放（Refs #218）", async () => {
  // 校验拒绝（无效超时值）→ 0 mutate
  await withEnv(makeSettingsState({ user: makeRichUser() }), async ({ fetchStub }) => {
    const { view, tree } = await openPanel("v1d-validation", {});
    let t = await act(view, () => fire(one(tree, ROLE.field, { field: "timeoutMs" }), "onChange", { target: { value: "0" } }));
    t = await act(view, () => fire(one(t, ROLE.field, { field: "timeoutMs" }), "onBlur", { currentTarget: { value: "0" } }));
    assert.equal(fetchStub.mutates().length, 0, "校验拒绝必须 0 mutate");
    assert.ok(byRole(t, ROLE.saveError).length >= 1);
  });

  // V1-f：draftCacheApply 版本变化 + 真实刷新均不自动重放 mutate
  const state = makeSettingsState({ revision: 7, user: makeRichUser() });
  await withEnv(state, async ({ fetchStub }) => {
    const { view, tree: tree0 } = await openPanel("v1f-draft", state);
    const contract = view.rec.Component.contract;
    const cache = new Map();
    cache.set("exa-b", { mode: "edit", type: "exa", fields: { name: "Exa 缓存草稿", credentialRef: "" }, key: SYNTH_KEY, baseRevision: 7 });
    const out = contract.draftCacheApply(cache, { revision: 9, base: {}, user: state.user }, {
      entries: fixtureEntries(),
      useOfficial: true,
      timeoutText: "25000",
    });
    assert.equal(out.conflicts.length, 1);
    assert.equal(out.conflicts[0].kind, "version");
    assert.equal(out.draft.entries.find((e) => e.id === "exa-b").name, "Exa 缓存草稿");

    // ⑧b 修注序列（agy 实证：编辑器态跨视图存活）：设置态先开编辑器造草稿 → 外部推进 revision →
    // 进视图 → 点手动刷新（视图内）→ 点「← 返回」→ 回设置态编辑器在场＋草稿字节保留。
    let t = await act(view, () => fire(one(tree0, ROLE.edit, { entryId: "exa-b" }), "onClick"));
    t = await act(view, () => fire(one(t, ROLE.field, { field: "name" }), "onChange", { target: { value: "Exa 缓存草稿" } }));
    state.revision = 9;
    state.user.searchLog = [{ ts: 1_700_000_888_000, q: "后台新落", end: "OK", ms: 3, hops: [] }, ...state.user.searchLog];

    // 进视图 → 手动刷新（视图内）：draftCache 版本冲突不得自动重放 mutate、呈冲突提示
    //（⑧b 修注：反馈槽跨视图共用入视图根，saveError 视图态可达——报错面不可吞）。
    const viewTree = await openSearchLogList(view, t);
    t = await act(view, () => fire(one(viewTree, ROLE.searchLogRefresh), "onClick"));
    assert.equal(fetchStub.mutates().length, 0, "draftCache 版本冲突不得自动重放 mutate");
    assert.match(textOf(one(t, ROLE.saveError)), /未静默丢弃|未自动重放/);

    // 点「← 返回」→ 回设置态：编辑器在场＋草稿字节保留（草稿跨视图存活）
    t = await act(view, () => fire(one(t, ROLE.searchLogBack), "onClick"));
    assert.equal(one(t, ROLE.field, { field: "name" }).props.value, "Exa 缓存草稿", "⑧b 修注：草稿跨视图存活——回设置态 name 字节保留");
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// O-SRH-007-27 & O-SRH-007-28
// ═══════════════════════════════════════════════════════════════════════════════

test("O-SRH-007-27：搜索记录清空与开关保存仅写各自单一键，其他所有配置键逐字节不变（Refs #218）", async () => {
  const state = makeSettingsState({ user: makeRichUser({ searchLogEnabled: false }) });
  const otherKeysSnapshot = Object.fromEntries(
    Object.entries(state.user)
      .filter(([k]) => !SEARCH_LOG_CONFIG_KEYS.includes(k))
      .map(([k, v]) => [k, JSON.stringify(v)]),
  );

  await withEnv(state, async ({ fetchStub }) => {
    const { view, tree: tree0 } = await openPanel("007-27", state);
    const tree = await openSearchLogList(view, tree0); // ⑦a：先开列表浮层
    let t = await act(view, () => fire(one(tree, ROLE.searchLogEnabled), "onChange", { target: { checked: true } }));
    assert.deepEqual(opsOf(fetchStub.mutates()[0]), [{ op: "set", path: ["searchLogEnabled"], value: true }]);
    for (const [k, raw] of Object.entries(otherKeysSnapshot)) {
      assert.equal(JSON.stringify(state.user[k]), raw, `拨开关不得改写 ${k}`);
    }

    t = await act(view, () => fire(one(t, ROLE.searchLogClear), "onClick"));
    t = await act(view, () => fire(one(t, ROLE.searchLogConfirmClear), "onClick"));
    assert.deepEqual(opsOf(fetchStub.mutates()[1]), [
      { op: "set", path: ["searchLog"], value: [] },
      { op: "set", path: ["fetchLog"], value: [] },
    ]);
    for (const [k, raw] of Object.entries(otherKeysSnapshot)) {
      assert.equal(JSON.stringify(state.user[k]), raw, `清空记录不得改写 ${k}`);
    }
    assert.equal(state.user.searchLogEnabled, true, "清空记录不得改写 searchLogEnabled");
  });
});

test("O-SRH-007-28：无变化同值提交、非法输入与取消操作均 0 mutate 且不触碰 L/E（Refs #218）", async () => {
  const user = makeRichUser({ searchLogEnabled: true });
  delete user.globalProxy;
  const state = makeSettingsState({ user });
  const beforeAll = JSON.stringify(state.user);

  await withEnv(state, async ({ fetchStub }) => {
    const { view, tree } = await openPanel("007-28", state);

    // 1) 同值 timeout 失焦
    let t = await act(view, () => fire(one(tree, ROLE.field, { field: "timeoutMs" }), "onBlur", { currentTarget: { value: "25000" } }));
    // 2) 非法 timeout
    t = await act(view, () => fire(one(t, ROLE.field, { field: "timeoutMs" }), "onChange", { target: { value: "-5" } }));
    t = await act(view, () => fire(one(t, ROLE.field, { field: "timeoutMs" }), "onBlur", { currentTarget: { value: "-5" } }));
    // 3) 干净快照下全局代理空输入点保存
    t = await act(view, () => fire(one(t, ROLE.escalationSave), "onClick"));
    // 4) 同值 handshake 选择
    t = await act(view, () => fire(one(t, "handshake-timeout"), "onChange", { target: { value: "relaxed" } }));
    // 5) 非法 handshake 值
    t = await act(view, () => fire(one(t, "handshake-timeout"), "onChange", { target: { value: "invalid-mode" } }));
    // 6) 打开编辑修改草稿后点取消
    t = await act(view, () => fire(one(t, ROLE.edit, { entryId: "exa-b" }), "onClick"));
    t = await act(view, () => fire(one(t, ROLE.field, { field: "name" }), "onChange", { target: { value: "取消草稿" } }));
    t = await act(view, () => fire(one(t, ROLE.editorCancel), "onClick"));
    // 7) 打开删除确认后取消
    t = await act(view, () => fire(one(t, ROLE.remove, { entryId: "exa-b" }), "onClick"));
    const dlg = findModal(t);
    t = await act(view, () => fire(modalButtons(dlg).find((b) => leafLabel(b) === "取消"), "onClick"));
    // 8) 边越界键盘重排（首项 ArrowUp）
    t = await act(view, () => fire(one(t, ROLE.dragHandle, { entryId: "tavily-a" }), "onKeyDown", { key: "ArrowUp", preventDefault() {} }));

    assert.equal(fetchStub.mutates().length, 0, "所有无变化/非法/取消格合计必须 0 mutate");
    assert.equal(JSON.stringify(state.user), beforeAll, "所有配置与 searchLog/searchLogEnabled 必须逐字节不变");
  });
});

/** 本地依赖感知 React hook 模拟器（不改动共享 helper）：按 deps 浅比对触发 useEffect 并支持 commit ref 挂载。 */
function makeDepAwareHookReact(onCommit) {
  const st = { hooks: [], index: 0, dirty: false, pendingEffects: [] };
  const depsEqual = (a, b) => {
    if (a === undefined || b === undefined) return false;
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!Object.is(a[i], b[i])) return false;
    }
    return true;
  };
  const React = {
    Fragment: Symbol("Fragment"),
    createElement(type, props, ...children) {
      return { type, props: props ?? null, children };
    },
    useState(initial) {
      const i = st.index++;
      if (!(i in st.hooks)) st.hooks[i] = typeof initial === "function" ? initial() : initial;
      const set = (v) => {
        st.hooks[i] = typeof v === "function" ? v(st.hooks[i]) : v;
        st.dirty = true;
      };
      return [st.hooks[i], set];
    },
    useEffect(fn, deps) {
      const i = st.index++;
      const prev = st.hooks[i];
      if (!prev || !depsEqual(prev.deps, deps)) {
        st.hooks[i] = { deps, cleanup: prev?.cleanup };
        st.pendingEffects.push({ i, fn });
      }
    },
    useCallback: (f) => f,
    useMemo(fn, deps) {
      const i = st.index++;
      const prev = st.hooks[i];
      if (!prev || !depsEqual(prev.deps, deps)) {
        const value = fn();
        st.hooks[i] = { deps, value };
      }
      return st.hooks[i].value;
    },
    useRef(init) {
      const i = st.index++;
      if (!(i in st.hooks)) st.hooks[i] = { current: init };
      return st.hooks[i];
    },
    useId() {
      const i = st.index++;
      if (!(i in st.hooks)) st.hooks[i] = `dsh-id-${i}`;
      return st.hooks[i];
    },
  };
  return {
    React,
    render(Component, props) {
      st.index = 0;
      st.dirty = false;
      st.pendingEffects = [];
      const tree = Component(props);
      onCommit?.(tree);
      const effects = st.pendingEffects.splice(0);
      for (const eff of effects) {
        const prevCleanup = st.hooks[eff.i]?.cleanup;
        if (typeof prevCleanup === "function") prevCleanup();
        const cleanup = eff.fn();
        if (st.hooks[eff.i]) st.hooks[eff.i].cleanup = cleanup;
      }
      return { tree, dirty: st.dirty };
    },
  };
}

test("O-SRH-003-4-focus-reuse：清空确认框复用 confirmDialogRef，打开聚焦 dialog、取消关闭回焦触发按钮（Refs #218）", async () => {
  // (a) 复用 confirmDialogRef：删除确认框（设置视图条目卡）与清空确认框（搜索记录视图）必须共享同一个 ref 对象
  //（⑧b：视图整页 DOM 替换设置页——两类确认框无法在同一开态到达，分两段：设置视图先发删除确认并取消，
  //  再开搜索记录视图发清空确认；confirmDialogRef 为组件级 ref，跨视图切换存续，ref 对象恒同）。
  {
    const state = makeSettingsState({ user: makeRichUser() });
    await withEnv(state, async () => {
      const { view, tree: tree0 } = await openPanel("003-4-reuse", state);
      // 设置视图段：删除确认框（条目卡 exa-b）→ 取消
      let t = await act(view, () => fire(one(tree0, ROLE.remove, { entryId: "exa-b" }), "onClick"));
      const dlgRemove = findModal(t);
      assert.ok(dlgRemove, "删除确认模态应打开");

      t = await act(view, () => fire(modalButtons(dlgRemove).find((b) => leafLabel(b) === "取消"), "onClick"));
      assert.equal(findModal(t), null, "取消后删除确认模态应关闭");

      // 搜索记录视图段：开视图 → 清空确认框（confirmDialogRef 组件级跨视图存续）
      const viewTree = await openSearchLogList(view, t);
      t = await act(view, () => fire(one(viewTree, ROLE.searchLogClear), "onClick"));
      const dlgClear = findModal(t);
      assert.ok(dlgClear, "清空记录确认模态应打开");
      assert.ok(
        dlgClear.props.ref && typeof dlgClear.props.ref === "object" && "current" in dlgClear.props.ref,
        "清空确认框必须挂载 ref 对象",
      );
      assert.equal(dlgClear.props.ref, dlgRemove.props.ref, "清空确认框必须复用 confirmDialogRef");
    });
  }

  // (b) 依赖感知 hook 模拟：打开时 focus({ preventScroll: true }) 落在弹窗，取消关闭后微任务回焦触发钮
  {
    const state = makeSettingsState({ user: makeRichUser() });
    await withEnv(state, async () => {
      const fakeDialogFocusCalls = [];
      const fakeDialog = {
        focus(opts) {
          fakeDialogFocusCalls.push(opts);
        },
      };
      const fakeTriggerFocusCalls = [];
      const fakeTriggerBtn = {
        focus(opts) {
          fakeTriggerFocusCalls.push(opts);
        },
      };

      let attachedClearRef = null;
      const hook = makeDepAwareHookReact((tree) => {
        const dlg = findModal(tree);
        const isClearModal = dlg && allNodes(dlg).some((n) => n?.props?.["data-role"] === ROLE.searchLogConfirmClear);
        if (isClearModal && dlg.props?.ref && typeof dlg.props.ref === "object") {
          dlg.props.ref.current = fakeDialog;
          attachedClearRef = dlg.props.ref;
        } else if (attachedClearRef) {
          attachedClearRef.current = null;
          attachedClearRef = null;
        }
      });

      const savedDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
      globalThis.document = {
        addEventListener() {},
        removeEventListener() {},
        contains(node) {
          return node === fakeTriggerBtn;
        },
      };

      try {
        const regs = await importSelfRegister(`srh218-003-4-focus-${++tagSeq}`);
        assert.equal(regs.length, 1);
        const require = (spec) => (spec === "react" ? hook.React : undefined);
        const product = regs[0].factory(require);
        const h = makeLiveCtx();
        product.apply(h.ctx);
        const rec = h.mountSlot(SECTION_SLOT);
        assert.ok(rec);
        const view = { h, hook, rec, Component: rec.Component, registration: rec.registration };

        let t = await settle(view);
        assert.equal(fakeDialogFocusCalls.length, 0);
        assert.equal(fakeTriggerFocusCalls.length, 0);
        t = await openSearchLogList(view, t); // ⑦a：先开列表浮层（清空记录钮在层内；part b dep-aware 挂载段）

        t = await act(view, () => fire(one(t, ROLE.searchLogClear), "onClick", { currentTarget: fakeTriggerBtn }));
        const dlgClear = findModal(t);
        assert.ok(dlgClear, "点击清空记录后确认弹窗应挂载");
        assert.ok(dlgClear.props?.ref && typeof dlgClear.props.ref === "object", "确认弹窗必须挂 ref");
        assert.equal(dlgClear.props.ref.current, fakeDialog, "挂载时 ref.current 须指向弹窗节点");
        assert.deepEqual(
          fakeDialogFocusCalls,
          [{ preventScroll: true }],
          "打开清空确认框时必须调用 dialog.focus({ preventScroll: true })",
        );

        t = await act(view, () => fire(modalButtons(dlgClear).find((b) => leafLabel(b) === "取消"), "onClick"));
        assert.equal(findModal(t), null, "点击取消后确认弹窗应卸载");
        await Promise.resolve();
        await Promise.resolve();
        assert.ok(fakeTriggerFocusCalls.length >= 1, "取消关闭后必须回焦触发清空记录按钮");
      } finally {
        if (savedDoc) Object.defineProperty(globalThis, "document", savedDoc);
        else delete globalThis.document;
      }
    });
  }
});
