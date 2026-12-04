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
import { assertNoSecrets, assertNoCredentialUserinfo } from "./helpers/redact.js";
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
// 净室审阅整改 P1-3（Refs #226，SRH-002/Oracle §2/§8.1）：结构层隐私负扫秘密集——程序自有秘密
//（池凭据值/带认证代理 URL 本体/认证段/代理域名）。结构层用例以无秘密 q/name 运行——自由文本
// 注入用例与结构层隔离（逐字段 equal(sanitizeLogText(input)) 语义不动，不误禁 SRH-002(b) 裸串留存边界）。
const STRUCT_SECRETS_226 = [KEY_A, KEY_B, PROXY_URL_218, "srh-user", "srh-pass", "srh-token", "srh-frag", "secret-path", "proxy218.invalid"];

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
    if ("searchLog" in op.value || "searchLogEnabled" in op.value) return true;
  }
  return false;
}

function snapshotLogFields(state) {
  return {
    hasUserL: Object.hasOwn(state.user ?? {}, "searchLog"),
    userL: JSON.stringify(state.user?.searchLog),
    hasUserE: Object.hasOwn(state.user ?? {}, "searchLogEnabled"),
    userE: JSON.stringify(state.user?.searchLogEnabled),
    base: JSON.stringify(state.base ?? {}),
  };
}

function assertLogFieldsUnchanged(before, state, label) {
  assert.equal(Object.hasOwn(state.user ?? {}, "searchLog"), before.hasUserL, `${label}: user.searchLog 存在性不得改变`);
  assert.equal(JSON.stringify(state.user?.searchLog), before.userL, `${label}: user.searchLog 字节不得改变`);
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

test("O-SRH-003-3：点击清空记录 → 确认前零写；确认后 ops=[set searchLog []]、base 不复活、其他键逐字节不变（Refs #218）", async () => {
  const baseLogs = [{ ts: 1_700_000_000_001, q: "继承旧记录", end: "OK", ms: 5, hops: [] }];
  const state = makeSettingsState({
    base: { searchLog: structuredClone(baseLogs), searchLogEnabled: true },
    user: makeRichUser({ searchLogEnabled: true }),
  });
  const sentinelSnapshot = Object.fromEntries(
    Object.entries(state.user)
      .filter(([k]) => k !== "searchLog")
      .map(([k, v]) => [k, JSON.stringify(v)]),
  );
  const baseSnapshot = JSON.stringify(state.base);

  await withEnv(state, async ({ fetchStub }) => {
    const { view, tree } = await openPanel("003-3", state);
    assert.equal(byRole(tree, ROLE.searchLogRow).length, 2, "初始应呈现 2 条历史行");

    const clearBtn = one(tree, ROLE.searchLogClear);
    let t = await act(view, () => fire(clearBtn, "onClick"));
    const dlg = findModal(t);
    assert.ok(dlg, "点击清空记录后必须弹出确认框 role=alertdialog");
    assert.equal(dlg.props["aria-modal"], "true");
    assert.equal(fetchStub.mutates().length, 0, "确认前不得发送 mutate");
    assert.equal(state.user.searchLog.length, 2, "确认前 searchLog 不得改动");

    const confirmBtn = one(dlg, ROLE.searchLogConfirmClear);
    assert.ok(String(confirmBtn.props.className).includes("sc-button-danger"), "确认清空钮必须含 sc-button-danger");
    assert.ok(String(confirmBtn.props.className).includes("sc-delete-confirm"), "确认清空钮必须含 sc-delete-confirm");

    t = await act(view, () => fire(confirmBtn, "onClick"));
    assert.equal(findModal(t), null, "确认清空后弹窗须关闭");
    assert.equal(fetchStub.mutates().length, 1, "确认清空须恰发出 1 次 mutate");
    const call = fetchStub.mutates()[0];
    assert.equal(call.body?.payload?.args?.ns, "search-chain");
    assert.equal(typeof call.body?.payload?.args?.expectedRevision, "number");
    assert.deepEqual(opsOf(call), [{ op: "set", path: ["searchLog"], value: [] }], "必须以 set [] 清空（不得用 unset 致 base 复活）");
    assert.deepEqual(state.user.searchLog, [], "读回与持久 user.searchLog 必须为空数组");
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
      const { view, tree } = await openPanel(`003-4-${mode.name}`, state);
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
    const { view, tree } = await openPanel("003-5-default", state);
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
      const { tree } = await openPanel("003-5-prio", {});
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
      const { view, tree } = await openPanel(`003-6-${c.label}`, {});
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
    const { view, tree } = await openPanel("003-7-toggle", stToggle);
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
    const { view, tree } = await openPanel("003-7-clear", stClear);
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
// 限高流水列表＋详情两态——「展开/全貌」全文=点「详情」进详情视图，原地展开废止）
// ═══════════════════════════════════════════════════════════════════════════════

test("O-SRH-005-1：DOM 序位于 cards 与 add-tool 之后，属同 section，ROLE 全覆盖且唯一可定位（Refs #218）", async () => {
  const state = makeSettingsState({ user: makeRichUser({ searchLogEnabled: true }) });
  await withEnv(state, async () => {
    const view = await loadSection("005-1");
    assert.equal(view.h.injects.filter((x) => x.name === "settings.section").length, 1, "不得另行注册第二张 section");
    const tree = await settle(view);
    const nodes = allNodes(tree);
    const panelNode = nodes.find((n) => typeof n?.props?.className === "string" && n.props.className.split(/\s+/).includes("sc-panel"));
    assert.ok(panelNode, "必须存在 .sc-panel 根容器");

    const section = one(tree, ROLE.searchLogSection);
    assert.ok(allNodes(panelNode).includes(section), "searchlog-section 必须位于 .sc-panel 内部");
    const title = one(section, ROLE.searchLogTitle);
    assert.ok(textOf(title).includes("搜索记录"), "区块标题必须含「搜索记录」");

    const idxOf = (node) => nodes.indexOf(node);
    const cards = byRole(tree, ROLE.card);
    assert.equal(cards.length, 3);
    const lastCardIdx = idxOf(cards.at(-1));
    const addBtnIdx = idxOf(one(tree, ROLE.add));
    const secIdx = idxOf(section);
    assert.ok(secIdx > lastCardIdx, "searchlog-section 必须位于全部旧 card 之后");
    assert.ok(secIdx > addBtnIdx, "searchlog-section 必须位于 add-tool 之后");

    // 旧区控件顺序未变
    assert.deepEqual(cardOrder(tree), fixtureEntries().map((e) => e.id));

    // 新区静态/呈现核心 ROLE 全部在场（Refs #226：＋限高滚动容器 searchlog-list）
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
      assert.equal(byRole(tree, r).length, 1, `ROLE ${r} 必须恰好 1 个`);
    }
    const rows = byRole(tree, ROLE.searchLogRow);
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
  });
});

test("O-SRH-005-2（改版）：限高滚动容器＋行序 ts 降序＋行字段（时刻/标题/最终供应商四态精确值钉/终态/详情钮）＋负钉零逐跳面＋空态（Refs #218/#226 净室审阅整改）", async () => {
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
    const { view, tree } = await openPanel("005-2", state);

    // 限高滚动容器：唯一可定位＋内联样式含 max-height 与溢出滚动（O-SRH-005-2 容器断言）
    const list = one(tree, ROLE.searchLogList);
    const listStyle = list.props.style ?? {};
    assert.ok(typeof listStyle.maxHeight === "string" && listStyle.maxHeight.length > 0, "流水容器内联样式必须含 max-height");
    assert.ok(["auto", "scroll"].includes(listStyle.overflowY), "流水容器必须溢出可滚动（overflowY 内联样式）");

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
      const { tree: emptyTree } = await openPanel("005-2-empty", emptyState);
      assert.ok(one(emptyTree, ROLE.searchLogEmpty), "零记录态空态提示必须在场");
      assert.equal(byRole(emptyTree, ROLE.searchLogRow).length, 0, "零记录态不得渲染假行");
    });
  });
});

test("O-SRH-005-frozen-copy：冻结正字面六→八（＋「详情」「返回」）且按钮文案逐字（Refs #218/#226）", async () => {
  const state = makeSettingsState({ user: makeRichUser({ searchLogEnabled: true }) });
  await withEnv(state, async () => {
    const { view, tree } = await openPanel("005-copy8", state);
    // 既有六条
    assert.ok(textOf(one(tree, ROLE.searchLogTitle)).includes("搜索记录"), "冻结正字面「搜索记录」");
    const secText = textOf(one(tree, ROLE.searchLogSection));
    assert.ok(secText.includes("记录搜索历史"), "冻结正字面「记录搜索历史」（开关行）");
    assert.ok(secText.includes("尝试次数"), "冻结正字面「尝试次数」（聚合卡）");
    assert.ok(secText.includes("出站请求数（估算）"), "冻结正字面「出站请求数（估算）」（聚合卡）");
    assert.equal(leafLabel(one(tree, ROLE.searchLogRefresh)), "刷新", "按钮文案必须恰为「刷新」");
    assert.equal(leafLabel(one(tree, ROLE.searchLogClear)), "清空记录", "按钮文案必须恰为「清空记录」");
    // 新增两条（六→八）：按钮文案就用这两个词
    const detailBtns = byRole(tree, ROLE.searchLogDetail);
    assert.ok(detailBtns.length >= 1, "流水行「详情」按钮在场");
    for (const b of detailBtns) assert.equal(leafLabel(b), "详情", "按钮文案必须恰为「详情」（冻结正字面六→八）");
    const t = await act(view, () => fire(detailBtns[0], "onClick"));
    assert.equal(leafLabel(one(t, ROLE.searchLogBack)), "返回", "按钮文案必须恰为「返回」（冻结正字面六→八）");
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
      const { tree } = await openPanel("005-3-empty", {});
      assert.ok(one(tree, ROLE.searchLogEmpty), "空态提示须恰 1 个");
      assert.equal(byRole(tree, ROLE.searchLogRow).length, 0, "空态不得渲染假行");
      assert.equal(textOf(one(tree, ROLE.searchLogSection)).includes("NaN"), false, "不得出现 NaN");
    });
  }

  // E=false 且仍有旧历史：保留显示旧行 + 「记录已关闭」状态提示
  await withEnv(makeSettingsState({ user: makeRichUser({ searchLogEnabled: false }) }), async () => {
    const { tree } = await openPanel("005-3-disabled-with-history", {});
    assert.equal(byRole(tree, ROLE.searchLogRow).length, 2, "关闭态有历史时旧行必须继续展示");
    const dis = one(tree, ROLE.searchLogDisabled);
    assert.ok(textOf(dis).includes("记录已关闭"), "关闭态必须显示「记录已关闭」");
    assert.equal(byRole(tree, ROLE.searchLogEmpty).length, 0);
  });
});

test("O-SRH-005-4：手动刷新恰发 1 次 describe(args:{})、拉取外部新历史、保留未提交草稿且零写（Refs #218）", async () => {
  const state = makeSettingsState({ user: makeRichUser({ searchLogEnabled: true }) });
  await withEnv(state, async ({ fetchStub, hostStub }) => {
    const { view, tree } = await openPanel("005-4", state);
    assert.equal(fetchStub.describes().length, 1);

    // 制造未提交草稿：打开 exa-b 编辑器修改 name/key + 修改超时 + 修改全局代理输入
    let t = await act(view, () => fire(one(tree, ROLE.edit, { entryId: "exa-b" }), "onClick"));
    t = await act(view, () => fire(one(t, ROLE.field, { field: "name" }), "onChange", { target: { value: "未提交草稿名称" } }));
    t = await act(view, () => fire(one(t, ROLE.field, { field: "key" }), "onChange", { target: { value: SYNTH_KEY } }));
    t = await act(view, () => fire(one(t, ROLE.field, { field: "timeoutMs" }), "onChange", { target: { value: "12345" } }));
    t = await act(view, () => fire(one(t, ROLE.globalProxyInput), "onChange", { target: { value: "http://proxy218.invalid:8080" } }));

    // 外部（后台搜索）向 state.user.searchLog 追加一条新记录，不通知组件
    state.user.searchLog = [
      { ts: 1_700_000_009_000, q: "外部新记录_218", end: "OK", ms: 7, hops: [] },
      ...state.user.searchLog,
    ];

    // 点击手动刷新
    t = await act(view, () => fire(one(t, ROLE.searchLogRefresh), "onClick"));
    assert.equal(fetchStub.describes().length, 2, "手动刷新必须恰增 1 次 describe");
    const lastDesc = fetchStub.describes().at(-1);
    assert.equal(lastDesc.body?.method, "settings/describe");
    assert.deepEqual(lastDesc.body?.payload?.args, {}, "describe 的 args 必须恰为 {}");

    assert.equal(fetchStub.mutates().length, 0, "手动刷新零 mutate");
    assert.equal(fetchStub.credentialCalls().length, 0, "手动刷新零 credentials 调用");
    assert.equal(hostStub.calls.length, 0, "手动刷新零 host.call");
    assert.equal(byRole(t, ROLE.searchLogRow).length, 3, "刷新后新历史记录必须可见");
    assert.ok(textOf(byRole(t, ROLE.searchLogRow)[0]).includes("外部新记录_218"));

    // 未提交草稿全部保留
    assert.equal(one(t, ROLE.field, { field: "name" }).props.value, "未提交草稿名称");
    assert.equal(one(t, ROLE.field, { field: "key" }).props.value, SYNTH_KEY);
    assert.equal(one(t, ROLE.field, { field: "timeoutMs" }).props.value, "12345");
    assert.equal(one(t, ROLE.globalProxyInput).props.value, "http://proxy218.invalid:8080");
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
      const { view, tree: initialTree } = await openPanel("005-5", state);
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
      mustMatch: /官方.*不记录|不经.*搜索链/,
    },
    {
      trigger: ROLE.searchLogLimitHelp,
      bubble: ROLE.searchLogLimitDisclosure,
      mustMatch: /200/,
    },
  ];

  const state = makeSettingsState({ user: makeRichUser({ searchLogEnabled: true }) });
  await withEnv(state, async () => {
    const { view, tree } = await openPanel("005-6", state);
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
  ]);

  const src = entrySource();
  const cssMatch = src.match(/const PANEL_CSS = `([\s\S]*?)`;/);
  assert.ok(cssMatch, "PANEL_CSS 必须存在");
  const strippedCss = cssMatch[1].replace(/\/\*[\s\S]*?\*\//g, "");
  const selectors = [...strippedCss.matchAll(/([^{}@]+)\{/g)]
    .map((m) => m[1].trim())
    .filter((s) => !s.startsWith("media "));
  for (const sel of selectors) {
    assert.ok(BASELINE_CSS_SELECTORS.has(sel), `PANEL_CSS 禁止新增未批准选择器: ${JSON.stringify(sel)}`);
  }

  // 检查各态节点类名
  const state = makeSettingsState({ user: makeRichUser({ searchLogEnabled: false }) });
  await withEnv(state, async () => {
    const { view, tree } = await openPanel("005-7", state);
    const sec = one(tree, ROLE.searchLogSection);
    assert.equal(allNodes(sec).filter((n) => n.type === "select").length, 0, "搜索记录区不得新增 <select>");

    // 列表态：详情按钮两件套类名（Refs #226：详情/返回按钮 sc-button sc-button-secondary）
    const detailBtnCls = String(byRole(tree, ROLE.searchLogDetail)[0].props.className || "");
    assert.ok(detailBtnCls.includes("sc-button") && detailBtnCls.includes("sc-button-secondary"), "详情按钮须用 sc-button sc-button-secondary");

    // 打开第 1 行详情后检查按钮和徽标类名（原地展开废止，详情两态锚）
    const expanded = await act(view, () => fire(byRole(byRole(tree, ROLE.searchLogRow)[0], ROLE.searchLogDetail)[0], "onClick"));
    const expSec = one(expanded, ROLE.searchLogSection);
    const backCls = String(one(expSec, ROLE.searchLogBack).props.className || "");
    assert.ok(backCls.includes("sc-button") && backCls.includes("sc-button-secondary"), "返回按钮须用 sc-button sc-button-secondary");
    const refreshCls = String(one(expSec, ROLE.searchLogRefresh).props.className || "");
    assert.ok(refreshCls.includes("sc-button") && refreshCls.includes("sc-button-secondary"), "刷新按钮须用 sc-button sc-button-secondary");
    const clearCls = String(one(expSec, ROLE.searchLogClear).props.className || "");
    assert.ok(clearCls.includes("sc-button-danger"), "清空按钮须用 sc-button-danger");

    // 确认对话框危险钮类
    const withConfirm = await act(view, () => fire(one(expSec, ROLE.searchLogClear), "onClick"));
    const confirmCls = String(one(withConfirm, ROLE.searchLogConfirmClear).props.className || "");
    assert.ok(confirmCls.includes("sc-button-danger") && confirmCls.includes("sc-delete-confirm"));

    // 徽标类沿用 sc-type-badge / sc-pin-badge（详情视图徽标同族）
    const badges = allNodes(expSec).filter(
      (n) => typeof n?.props?.className === "string" && (n.props.className.includes("sc-type-badge") || n.props.className.includes("sc-pin-badge")),
    );
    assert.ok(badges.length > 0, "记录行与聚合卡徽标须复用 sc-type-badge / sc-pin-badge 家族");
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

test("O-SRH-005-2 视觉钉（#228）：流水行去卡片化五列单行＋标题 ellipsis 字数上限＋供应商列上限＋四钮同形（Refs #228）", async () => {
  const src = entrySource();
  // 静态钉①：260px 标题写死删除（标题上限改字数等效值，列册在案）——钉代码形态而非散文：
  // 旧常量形态 `maxWidth: "260px"` 不得在场（注释提及不构成违约；动态面另钉标题列样式值）。
  assert.equal(src.includes('maxWidth: "260px"'), false, "260px 标题写死必须删除（#228 目检否决面）");
  // 静态钉②：PANEL_CSS 新选择器仅限预批白名单两枚族选择器在场（列级样式走内联，零列级新选择器）。
  const cssMatch = src.match(/const PANEL_CSS = `([\s\S]*?)`;/);
  assert.ok(cssMatch, "PANEL_CSS 必须存在");
  const strippedCss = cssMatch[1].replace(/\/\*[\s\S]*?\*\//g, "");
  const selectors = [...strippedCss.matchAll(/([^{}@]+)\{/g)]
    .map((m) => m[1].trim())
    .filter((s) => !s.startsWith("media "));
  for (const sel of [".sc-searchlog-list", ".sc-searchlog-row"]) {
    assert.ok(selectors.includes(sel), `PANEL_CSS 必须含预批选择器 ${sel}（#228 流水行族）`);
  }

  const state = makeSettingsState({ user: makeRichUser({ searchLogEnabled: true }) });
  await withEnv(state, async () => {
    const { view, tree } = await openPanel("005-2-visual", state);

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

    // 四钮同形家族（#176 同形格＝同声明集）：详情/返回/刷新/清空——两件套类名＋flex:none＋nowrap＋同尺寸。
    const detailBtn = byRole(rows[0], ROLE.searchLogDetail)[0];
    const detailTree = await act(view, () => fire(detailBtn, "onClick"));
    const family = [
      ["详情", detailBtn, "sc-button-secondary"],
      ["返回", one(detailTree, ROLE.searchLogBack), "sc-button-secondary"],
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
    assert.equal(new Set(declSets).size, 1, "详情/返回/刷新/清空四钮必须同声明集（同形家族＝同声明集，#176 同形格）");

    // 祖先负钉：详情/返回不得再落入带 flex-wrap 的父族（sc-card-actions 或任何内联 wrap 祖先）。
    for (const [name, btn, ownerTree] of [["详情", detailBtn, tree], ["返回", one(detailTree, ROLE.searchLogBack), detailTree]]) {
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

test("O-SRH-005-10 视觉钉（#228）：详情视图去卡片化＋逐跳紧凑单行＋查询全文可换行（Refs #228）", async () => {
  const state = makeSettingsState({ user: makeRichUser({ searchLogEnabled: true }) });
  await withEnv(state, async () => {
    const { view, tree } = await openPanel("005-10-visual", state);
    const rows = byRole(tree, ROLE.searchLogRow);
    const detailTree = await act(view, () => fire(byRole(rows[0], ROLE.searchLogDetail)[0], "onClick"));
    const panel = one(detailTree, ROLE.searchLogDetailPanel);
    // 详情容器去卡片化：不属 sc-card 家族（大卡片形态废止）。
    const cls = String(panel.props.className || "").split(/\s+/);
    assert.equal(cls.includes("sc-card"), false, "详情容器不得属 sc-card 家族（#228 去卡片化）");
    // 详情内零 flexWrap:"wrap" 内联（逐跳/徽标行紧凑单行）。
    assert.equal(
      allNodes(panel).filter((n) => n?.props?.style?.flexWrap === "wrap").length,
      0,
      "详情视图内不得存在 flexWrap:\"wrap\" 内联（#228）",
    );
    // 逐跳行复用 sc-key-slot-row 既有紧凑行家族（复用优先直令）。
    const hops = byRole(panel, ROLE.searchLogHop);
    assert.ok(hops.length >= 1, "详情逐跳行在场");
    for (const [i, hop] of hops.entries()) {
      const hopCls = String(hop.props.className || "").split(/\s+/);
      assert.ok(hopCls.includes("sc-key-slot-row"), `逐跳行 ${i + 1} 必须复用 sc-key-slot-row 家族（#228）`);
    }
    // 查询全文可换行：详情＝完整信息，不得强制单行截断。
    const queryNode = allNodes(panel).find((n) => typeof n.children?.[0] === "string" && n.children[0].startsWith("查询："));
    assert.ok(queryNode, "详情查询全文节点在场");
    assert.notEqual(queryNode.props?.style?.whiteSpace, "nowrap", "详情查询全文不得强制单行（#228：可换行）");
  });
});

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

test("O-SRH-005-9：describes() 计数矩阵——open=1、详情开合/hover/草稿/失败/无op=0、各保存与刷新=+1（Refs #218/#226）", async () => {
  const state = makeSettingsState({ user: makeRichUser({ searchLogEnabled: true }) });
  await withEnv(state, async ({ fetchStub }) => {
    const { view, tree } = await openPanel("005-9", state);
    assert.equal(fetchStub.describes().length, 1, "open = 1");

    // 详情打开/返回 + hover tooltip + 草稿输入 = 0（Refs #226：原地展开废止，详情两态=纯局部态）
    const row0 = byRole(tree, ROLE.searchLogRow)[0];
    let t = await act(view, () => fire(byRole(row0, ROLE.searchLogDetail)[0], "onClick"));
    assert.equal(fetchStub.describes().length, 1, "详情打开 = +0");
    t = await act(view, () => fire(one(t, ROLE.searchLogBack), "onClick"));
    assert.equal(fetchStub.describes().length, 1, "详情返回 = +0");
    const tip = await hoverHelpTip(view, t, ROLE.searchLogBillingHelp, ROLE.searchLogBillingDisclosure);
    t = await act(view, () => fire(tip.trigger, "onMouseLeave"));
    t = await act(view, () => fire(one(t, ROLE.field, { field: "timeoutMs" }), "onChange", { target: { value: "26000" } }));
    assert.equal(fetchStub.describes().length, 1, "详情/hover/输入草稿 = +0");

    // 无 op 同值失焦 timeout = 0
    t = await act(view, () => fire(one(t, ROLE.field, { field: "timeoutMs" }), "onChange", { target: { value: "25000" } }));
    t = await act(view, () => fire(one(t, ROLE.field, { field: "timeoutMs" }), "onBlur", { currentTarget: { value: "25000" } }));
    assert.equal(fetchStub.describes().length, 1, "无 op 提交 = +0");

    // 失败保存 = 0
    state.mutateMode = "save-failed";
    t = await act(view, () => fire(one(t, ROLE.searchLogEnabled), "onChange", { target: { checked: false } }));
    assert.equal(fetchStub.describes().length, 1, "失败保存 = +0");
    state.mutateMode = "ok";

    // 成功保存历史开关 = +1
    t = await act(view, () => fire(one(t, ROLE.searchLogEnabled), "onChange", { target: { checked: false } }));
    assert.equal(fetchStub.describes().length, 2, "保存历史开关 = +1");

    // 成功清空历史 = +1
    t = await act(view, () => fire(one(t, ROLE.searchLogClear), "onClick"));
    t = await act(view, () => fire(one(t, ROLE.searchLogConfirmClear), "onClick"));
    assert.equal(fetchStub.describes().length, 3, "清空历史 = +1");

    // 成功保存既有区域一项 = +1
    t = await act(view, () => fire(one(t, ROLE.officialToggle), "onChange", { target: { checked: false } }));
    assert.equal(fetchStub.describes().length, 4, "保存旧区一项 = +1");

    // 手动刷新 = +1
    t = await act(view, () => fire(one(t, ROLE.searchLogRefresh), "onClick"));
    assert.equal(fetchStub.describes().length, 5, "手动刷新 = +1");
  });
});

test("O-SRH-005-10：点第 1 行「详情」→ 列表态隐藏、详情视图=「返回」先于内容＋记录全貌逐字段等值零换算（三型跳逐字段各自断言＋结构层隐私负扫）（Refs #218/#226 净室审阅整改）", async (t) => {
  // 素材（e9a3c6d 修订）：首记录 3 跳=成功跳＋失败跳＋跳过跳三型齐备，含池位次与改道腿。
  const logs = [
    {
      ts: 1_700_000_003_000,
      q: "详情三跳_池改道",
      end: "OK",
      ms: 48,
      hops: [
        { entryId: "e-direct", name: "直连条目一", type: "tavily", code: ENTRY_CODES.NETWORK, reason: "直连失败_合成", out: 1, ms: 12, path: "直连" },
        { entryId: "e-skip", name: "跳过条目二", type: "openai", code: SKIPPED_MIN_BUDGET, reason: "低于预算下限_合成", out: 0, ms: 0, path: "直连" },
        { entryId: "e-pool-esc", name: "池改道条目三", type: "openai", code: "OK", out: 3, ms: 25, path: "经全局代理", key: { index: 2, size: 3 } },
      ],
    },
    {
      ts: 1_700_000_001_000,
      q: "第二行_失败记录",
      end: CHAIN_CODES.UPSTREAM_FAILURES,
      ms: 9,
      hops: [
        { entryId: "bing-c", name: "Bing 公开", type: "bing", code: ENTRY_CODES.TIMEOUT, reason: "超时 9ms", out: 1, ms: 9, path: "直连" },
      ],
    },
  ];
  const state = makeSettingsState({ user: makeRichUser({ searchLog: logs, searchLogEnabled: true }) });

  await withEnv(state, async ({ fetchStub }) => {
    const { view, tree } = await openPanel("005-10", state);
    const rows = byRole(tree, ROLE.searchLogRow);
    assert.equal(rows.length, 2);
    const recordIdsBefore = rows.map((r) => r.props["data-record-id"]);

    // 点第 1 行（最新 ts）「详情」（树变量名避开 TestContext t——负扫断言需要 t）
    const detailBtn = byRole(rows[0], ROLE.searchLogDetail)[0];
    const detailOpenTree = await act(view, () => fire(detailBtn, "onClick"));

    // 列表态整块隐藏（两态互斥，无残留双视图并存节点）
    assert.equal(byRole(detailOpenTree, ROLE.searchLogList).length, 0, "详情打开后流水列表容器必须隐藏");
    assert.equal(byRole(detailOpenTree, ROLE.searchLogRow).length, 0, "详情打开后流水行必须隐藏");

    // 详情视图在场；「返回」按钮文案逐字＋DOM 序先于详情内容节点
    const detail = one(detailOpenTree, ROLE.searchLogDetailPanel);
    const backBtn = one(detailOpenTree, ROLE.searchLogBack);
    assert.equal(leafLabel(backBtn), "返回", "「返回」按钮文案必须恰为「返回」（冻结正字面六→八）");
    const nodesInDetail = allNodes(detail);
    const backIdx = nodesInDetail.indexOf(backBtn);
    assert.ok(backIdx >= 0, "「返回」按钮必须在详情容器内");
    const hopNodes = byRole(detail, ROLE.searchLogHop);
    assert.equal(hopNodes.length, 3, "详情必须呈现该记录全部 3 个逐跳行");
    for (const hopNode of hopNodes) {
      assert.ok(backIdx < nodesInDetail.indexOf(hopNode), "「返回」按钮必须先于逐跳内容节点（DOM 序钉）");
    }

    // 详情=存储记录全貌逐字段等值零换算
    const detailText = textOf(detail);
    const expectedTsLabel = new Date(1_700_000_003_000).toISOString().replace("T", " ").slice(0, 19) + "Z";
    assert.ok(detailText.includes(expectedTsLabel), "详情时刻必须为存储 ts 的渲染值");
    assert.ok(detailText.includes("查询：详情三跳_池改道"), "详情查询全文=存储 q 原样（无补齐）");
    const endBadge = nodesInDetail.find((n) => n.props?.["data-end"] === "OK");
    assert.ok(endBadge, "详情终态徽标（data-end=OK）在场");
    assert.ok(textOf(endBadge).includes("成功"), "终态徽标标签=成功（存储 end 码展示映射）");
    assert.ok(detailText.includes("总耗时 48ms"), "详情总耗时=存储 ms 原值");
    const queryNodeIdx = nodesInDetail.findIndex((n) => typeof n.children?.[0] === "string" && n.children[0].startsWith("查询："));
    assert.ok(backIdx < queryNodeIdx, "「返回」按钮必须先于查询内容节点（DOM 序钉）");

    // 逐跳 3 行（失败/跳过/成功三型齐备）逐字段值等值、每字段各自断言（净室审阅整改 P1-2：
    // 漏型或漏字段不算钉；任一字段注入错值须杀死本用例——审阅变异②。徽标面以精确序列 deepEqual 钉，
    // 名称/reason 以精确值钉；「成功跳省略 reason」钉 reason 键不渲染，而非特定文本 not-includes）
    const badgeTextsOf = (hopNode) =>
      allNodes(hopNode)
        .filter((n) => typeof n?.props?.className === "string" && n.props.className.split(/\s+/).includes("sc-type-badge"))
        .map((n) => textOf(n));
    const nameTextOf = (hopNode) => {
      const cell = allNodes(hopNode).find((n) => typeof n?.props?.className === "string" && n.props.className.split(/\s+/).includes("sc-card-name"));
      assert.ok(cell, "hop 行必须具条目名单元格");
      return textOf(cell);
    };
    const reasonTextsOf = (hopNode) =>
      allNodes(hopNode)
        .filter((n) => typeof n?.props?.className === "string" && n.props.className.split(/\s+/).includes("sc-proxy-hint"))
        .map((n) => textOf(n));

    // hop1 失败型：条目名/type/code/reason 在场/ms/路径词/out 逐字段精确值
    assert.equal(nameTextOf(hopNodes[0]), "直连条目一", "hop1 条目名精确值");
    assert.deepEqual(
      badgeTextsOf(hopNodes[0]),
      ["e-direct", "tavily", ENTRY_CODES.NETWORK, "直连", "12ms", "出站 1"],
      "hop1 徽标面精确值序列（entryId/type/code/路径词/ms/out——任一字段注入错值须被杀死）",
    );
    assert.deepEqual(reasonTextsOf(hopNodes[0]), ["直连失败_合成"], "hop1 reason 在场（失败跳）精确值");

    // hop2 跳过型：reason 在场（跳过跳）、out=0 原值（跳过=0）
    assert.equal(nameTextOf(hopNodes[1]), "跳过条目二", "hop2 条目名精确值");
    assert.deepEqual(
      badgeTextsOf(hopNodes[1]),
      ["e-skip", "openai", SKIPPED_MIN_BUDGET, "直连", "0ms", "出站 0"],
      "hop2 徽标面精确值序列（跳过型：out=0 原值）",
    );
    assert.deepEqual(reasonTextsOf(hopNodes[1]), ["低于预算下限_合成"], "hop2 reason 在场（跳过跳）精确值");

    // hop3 成功型（池位次＋改道腿）：池位次「第 N/M 把」零换算；成功跳 reason 键不存在→零渲染
    assert.equal(nameTextOf(hopNodes[2]), "池改道条目三", "hop3 条目名精确值");
    assert.deepEqual(
      badgeTextsOf(hopNodes[2]),
      ["e-pool-esc", "openai", "OK", "经全局代理", "25ms", "出站 3", "第 2/3 把 key"],
      "hop3 徽标面精确值序列（成功型：池位次 N/M 零换算＋改道腿路径词＋code=OK）",
    );
    assert.deepEqual(reasonTextsOf(hopNodes[2]), [], "成功跳省略 reason：reason 键不存在→零渲染（存储封闭集成功本无 reason 键，详情不新造）");

    // 结构层隐私负扫（净室审阅整改 P1-3，SRH-002/Oracle §2/§8.1）：详情态渲染树（props＋文本）与
    // 记录 JSON 负扫程序自有秘密；本用例以无秘密 q/name 运行（自由文本注入用例隔离，双层纪律）。
    // agg 004-19 专项（闸后 entryId 不还原）不等价于本负扫，两处并存。
    assertNoSecrets(t, detail, STRUCT_SECRETS_226, "O-SRH-005-10 详情渲染树（props＋文本）");
    assertNoSecrets(t, JSON.stringify(detail), STRUCT_SECRETS_226, "O-SRH-005-10 详情渲染树 JSON（键名面）");
    assertNoSecrets(t, state.user.searchLog, STRUCT_SECRETS_226, "O-SRH-005-10 记录 JSON");
    assertNoSecrets(t, JSON.stringify(state.user.searchLog), STRUCT_SECRETS_226, "O-SRH-005-10 记录 JSON 字符串");
    assertNoCredentialUserinfo(t, detail, "O-SRH-005-10 详情 userinfo");

    // 点「返回」→ 回列表态，数据不丢
    const backTree = await act(view, () => fire(one(detailOpenTree, ROLE.searchLogBack), "onClick"));
    assert.equal(byRole(backTree, ROLE.searchLogDetailPanel).length, 0, "「返回」后详情容器不在场");
    assert.equal(byRole(backTree, ROLE.searchLogList).length, 1, "「返回」后列表容器恢复");
    assert.deepEqual(
      byRole(backTree, ROLE.searchLogRow).map((r) => r.props["data-record-id"]),
      recordIdsBefore,
      "「返回」后行集与返回前一致（数据不丢）",
    );

    // 详情开合纯局部态：零 describe/mutate
    assert.equal(fetchStub.describes().length, 1, "详情打开/返回零额外 describe");
    assert.equal(fetchStub.mutates().length, 0, "详情打开/返回零 mutate");
  });
});

test("O-SRH-005-11：详情打开/停留全程纯局部态——describe/mutate 增量=0、零新 timer；返回后行集一致（Refs #218/#226）", async () => {
  const state = makeSettingsState({ user: makeRichUser({ searchLogEnabled: true }) });
  let timerRegs = 0;
  const origSetTimeout = globalThis.setTimeout;
  const origSetInterval = globalThis.setInterval;
  globalThis.setTimeout = (...args) => { timerRegs += 1; return origSetTimeout(...args); };
  globalThis.setInterval = (...args) => { timerRegs += 1; return origSetInterval(...args); };
  try {
    await withEnv(state, async ({ fetchStub }) => {
      const { view, tree } = await openPanel("005-11", state);
      assert.equal(fetchStub.describes().length, 1);
      const rows = byRole(tree, ROLE.searchLogRow);
      assert.equal(rows.length, 2);
      const rowIdsBefore = rows.map((r) => r.props["data-record-id"]);

      const descBefore = fetchStub.describes().length;
      const mutBefore = fetchStub.mutates().length;
      const timerBefore = timerRegs;

      // 打开详情（第 1 行）
      let t = await act(view, () => fire(byRole(rows[0], ROLE.searchLogDetail)[0], "onClick"));
      assert.equal(byRole(t, ROLE.searchLogDetailPanel).length, 1, "详情视图必须在场");
      // 停留（再沉降重渲染，详情数据全部来自已加载投影）
      t = await settle(view, 4);
      assert.equal(byRole(t, ROLE.searchLogDetailPanel).length, 1, "停留期间详情视图持续在场");
      // 点「返回」
      t = await act(view, () => fire(one(t, ROLE.searchLogBack), "onClick"));

      assert.equal(fetchStub.describes().length, descBefore, "详情打开/停留/返回全程 describe 增量必须=0");
      assert.equal(fetchStub.mutates().length, mutBefore, "详情打开/停留/返回全程 mutate 必须=0");
      assert.equal(timerRegs, timerBefore, "详情打开/停留/返回全程零新 timer");
      assert.equal(byRole(t, ROLE.searchLogDetailPanel).length, 0, "返回后详情容器不在场");
      assert.deepEqual(
        byRole(t, ROLE.searchLogRow).map((r) => r.props["data-record-id"]),
        rowIdsBefore,
        "返回后列表态恢复、行集与返回前一致",
      );
    });
  } finally {
    globalThis.setTimeout = origSetTimeout;
    globalThis.setInterval = origSetInterval;
  }
});

test("O-SRH-005-12：三刷新时刻（手动刷新/打开面板/本面板成功保存）均回列表态且各恰 describe+1、无双视图残留（Refs #218/#226）", async () => {
  const makeState = () => makeSettingsState({ user: makeRichUser({ searchLogEnabled: true }) });

  // 1) 手动「刷新」：详情打开态 → 刷新 → 回列表态＋恰 describe+1
  await withEnv(makeState(), async ({ fetchStub }) => {
    const { view, tree } = await openPanel("005-12-refresh", {});
    const row0 = byRole(tree, ROLE.searchLogRow)[0];
    let t = await act(view, () => fire(byRole(row0, ROLE.searchLogDetail)[0], "onClick"));
    assert.equal(byRole(t, ROLE.searchLogDetailPanel).length, 1, "前置：详情态打开");
    assert.equal(fetchStub.describes().length, 1);
    t = await act(view, () => fire(one(t, ROLE.searchLogRefresh), "onClick"));
    assert.equal(fetchStub.describes().length, 2, "手动刷新必须恰 describe+1");
    assert.equal(byRole(t, ROLE.searchLogDetailPanel).length, 0, "手动刷新必须回列表态（详情容器不在场）");
    assert.equal(byRole(t, ROLE.searchLogList).length, 1, "手动刷新后列表容器唯一（无残留双视图并存节点）");
    assert.equal(byRole(t, ROLE.searchLogRow).length, 2, "列表态行集完整");
  });

  // 2) 打开面板（视图态不持久化：新装面板直接列表态起，其初始 load 恰 describe+1）
  await withEnv(makeState(), async ({ fetchStub }) => {
    const { view, tree } = await openPanel("005-12-open-a", {});
    const row0 = byRole(tree, ROLE.searchLogRow)[0];
    const t = await act(view, () => fire(byRole(row0, ROLE.searchLogDetail)[0], "onClick"));
    assert.equal(byRole(t, ROLE.searchLogDetailPanel).length, 1, "前置：面板 A 详情态打开");
    // 模拟打开面板（新装载=新会话，视图态不得跨面板持久化）
    const panelB = await openPanel("005-12-open-b", {});
    assert.equal(fetchStub.describes().length, 2, "打开面板时刻恰 describe+1（面板 B 初始 load）");
    assert.equal(byRole(panelB.tree, ROLE.searchLogDetailPanel).length, 0, "打开面板必须列表态起（视图态不持久化）");
    assert.equal(byRole(panelB.tree, ROLE.searchLogRow).length, 2, "面板 B 列表态行集完整");
  });

  // 3) 本面板成功保存（记录开关）→ load(true) → 回列表态＋恰 describe+1
  await withEnv(makeState(), async ({ fetchStub }) => {
    const { view, tree } = await openPanel("005-12-save", {});
    const row0 = byRole(tree, ROLE.searchLogRow)[0];
    let t = await act(view, () => fire(byRole(row0, ROLE.searchLogDetail)[0], "onClick"));
    assert.equal(byRole(t, ROLE.searchLogDetailPanel).length, 1, "前置：详情态打开");
    t = await act(view, () => fire(one(t, ROLE.searchLogEnabled), "onChange", { target: { checked: false }, currentTarget: { checked: false } }));
    assert.equal(fetchStub.mutates().length, 1, "开关保存必须发出 mutate");
    assert.equal(fetchStub.describes().length, 2, "本面板成功保存后必须恰 describe+1");
    assert.equal(byRole(t, ROLE.searchLogDetailPanel).length, 0, "成功保存后必须回列表态（详情容器不在场）");
    assert.equal(byRole(t, ROLE.searchLogList).length, 1, "保存后列表容器唯一（无残留双视图并存节点）");
    assert.equal(byRole(t, ROLE.searchLogRow).length, 2, "保存后列表态行集完整");
    assert.equal(one(t, ROLE.searchLogEnabled).props.checked, false, "开关保存态正确回显");
  });
});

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
    prepare: (_view, tree) => tree,
    trigger: (view, tree) => act(view, () => fire(one(tree, ROLE.searchLogEnabled), "onChange", { target: { checked: true } })),
    verifyApplied: (st) => assert.equal(st.user.searchLogEnabled, true),
    expectNotice: null,
  },
  {
    name: "clearSearchLog",
    expectCredSet: false,
    isClearLog: true,
    prepare: async (view, tree) => act(view, () => fire(one(tree, ROLE.searchLogClear), "onClick")),
    trigger: (view, tree) => act(view, () => fire(one(tree, ROLE.searchLogConfirmClear), "onClick")),
    verifyApplied: (st) => assert.deepEqual(st.user.searchLog, []),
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
        const prepared = await surface.prepare(view, tree);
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
        const prepared = await surface.prepare(view, tree);
        const mutBefore = fetchStub.mutates().length;
        const afterTree = await surface.trigger(view, prepared);
        const muts = fetchStub.mutates().slice(mutBefore);

        assert.equal(muts.length, 2, `${surface.name}: 再撞必须停在 2 次，不得发第 3 次`);
        assert.ok(byRole(afterTree, ROLE.saveError).length >= 1, `${surface.name}: 再撞须呈既有错误 alert`);
        // busy 必须解除
        assert.equal(one(afterTree, ROLE.searchLogRefresh).props.disabled, false, `${surface.name}: 再撞后 busy 须解除`);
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
          const prepared = await surface.prepare(view, tree);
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
          const prepared = await surface.prepare(view, tree);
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
      const prepared = await surface.prepare(view, tree);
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
    const { view, tree } = await openPanel("v1f-draft", state);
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

    // 真实面板在编草稿下，外部推进 revision 后点击手动刷新 → 保留草稿、提示冲突、0 mutate
    let t = await act(view, () => fire(one(tree, ROLE.edit, { entryId: "exa-b" }), "onClick"));
    t = await act(view, () => fire(one(t, ROLE.field, { field: "name" }), "onChange", { target: { value: "Exa 缓存草稿" } }));
    state.revision = 9;
    state.user.searchLog = [{ ts: 1_700_000_888_000, q: "后台新落", end: "OK", ms: 3, hops: [] }, ...state.user.searchLog];
    t = await act(view, () => fire(one(t, ROLE.searchLogRefresh), "onClick"));
    assert.equal(fetchStub.mutates().length, 0, "draftCache 版本冲突不得自动重放 mutate");
    assert.match(textOf(one(t, ROLE.saveError)), /未静默丢弃|未自动重放/);
    assert.equal(one(t, ROLE.field, { field: "name" }).props.value, "Exa 缓存草稿");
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
    const { view, tree } = await openPanel("007-27", state);
    let t = await act(view, () => fire(one(tree, ROLE.searchLogEnabled), "onChange", { target: { checked: true } }));
    assert.deepEqual(opsOf(fetchStub.mutates()[0]), [{ op: "set", path: ["searchLogEnabled"], value: true }]);
    for (const [k, raw] of Object.entries(otherKeysSnapshot)) {
      assert.equal(JSON.stringify(state.user[k]), raw, `拨开关不得改写 ${k}`);
    }

    t = await act(view, () => fire(one(t, ROLE.searchLogClear), "onClick"));
    t = await act(view, () => fire(one(t, ROLE.searchLogConfirmClear), "onClick"));
    assert.deepEqual(opsOf(fetchStub.mutates()[1]), [{ op: "set", path: ["searchLog"], value: [] }]);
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
  // (a) 复用 confirmDialogRef：删除确认框与清空确认框必须共享同一个 ref 对象
  {
    const state = makeSettingsState({ user: makeRichUser() });
    await withEnv(state, async () => {
      const { view, tree } = await openPanel("003-4-reuse", state);
      let t = await act(view, () => fire(one(tree, ROLE.remove, { entryId: "exa-b" }), "onClick"));
      const dlgRemove = findModal(t);
      assert.ok(dlgRemove, "删除确认模态应打开");

      t = await act(view, () => fire(modalButtons(dlgRemove).find((b) => leafLabel(b) === "取消"), "onClick"));
      assert.equal(findModal(t), null, "取消后删除确认模态应关闭");

      t = await act(view, () => fire(one(t, ROLE.searchLogClear), "onClick"));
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
