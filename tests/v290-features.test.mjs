import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import { PLUGIN_DIR, SoulStore, resolveEffectiveBinding } from "../lib/store.mjs";
import { resolveTranscriptPath, verifyInjectionInTranscript, buildTemporalWhisper, buildPersonaModeShield } from "../lib/delivery.mjs";

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "soul-v290-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fixture(t) {
  const dir = temp(t);
  return new SoulStore({ dataDir: path.join(dir, "data"), pluginDir: path.join(dir, "plugin"), dshPatchPath: "" });
}

test("暂停 > 会话 > 工作区 > 全局，显式恢复默认卡覆盖工作区", t => {
  const cwd = temp(t);
  const input = { cwd, conversation_id: " chat " };
  const cfg = { defaultCard: "小仓唯" };
  const resolve = () => resolveEffectiveBinding(input, cfg);
  assert.deepEqual(resolve(), { source: "global", matched: false, isOverride: false, card: "小仓唯", workspace: "", conversationId: "chat", paused: false, reanchorToken: 0 });
  cfg.workspaceCards = { [cwd]: "猫娘" };
  assert.equal(resolve().source, "workspace");
  assert.equal(resolve().card, "猫娘");
  cfg.conversationCards = { chat: "小仓唯" };
  assert.equal(resolve().source, "conversation");
  assert.equal(resolve().card, "小仓唯");
  assert.equal(resolve().isOverride, true);
  assert.equal(resolveEffectiveBinding({ conversationId: "chat" }, cfg).isOverride, false);
  cfg.sessionControls = { chat: { paused: true, reanchorToken: 3 } };
  assert.deepEqual(resolve(), { source: "ooc_pause", matched: true, isOverride: true, card: "__none__", workspace: cwd, conversationId: "chat", paused: true, reanchorToken: 3 });
});

test("旧配置补齐、会话绑定校验及裁剪", t => {
  const store = fixture(t);
  store.saveConfig({ defaultCard: "旧卡", memory: { inject: false } });
  const cfg = store.getConfig();
  assert.deepEqual(cfg.conversationCards, {});
  assert.deepEqual(cfg.sessionControls, {});
  assert.equal(cfg.personaMode, "default");
  assert.deepEqual(cfg.reunionWhisper, { enabled: true, gapMinutes: 240 });
  assert.throws(() => store.setConversationCard("../bad", null));
  assert.throws(() => store.setConversationCard("chat", "不存在的卡"));
  store.setConversationCard("chat", "冷静工程助手");
  assert.equal(store.getConfig().conversationCards.chat, "冷静工程助手");
  store.setConversationCard("chat", "__none__");
  assert.equal(store.getConfig().conversationCards.chat, "__none__");
  store.setConversationCard("chat", null);
  assert.deepEqual(store.getConfig().conversationCards, {});
  cfg.conversationCards = Object.fromEntries(Array.from({ length: 256 }, (_, i) => [`chat${i}`, "旧卡"]));
  store.saveConfig(cfg);
  store.setConversationCard("newchat", "__none__");
  const saved = store.getConfig();
  assert.equal(Object.keys(saved.conversationCards).length, 256);
  assert.equal(saved.conversationCards.chat0, undefined);
  assert.equal(saved.conversationCards.newchat, "__none__");
  assert.equal(saved.memory.inject, false);
  assert.equal(saved.defaultCard, "旧卡");
  assert.equal(fs.existsSync(store.globalRulePath), false);
});

test("暂停、重锚、模式与时间配置原子保存，规则文件不变", t => {
  const store = fixture(t);
  assert.throws(() => store.setSessionPause("chat", 1));
  assert.throws(() => store.triggerSessionReanchor(""));
  store.setSessionPause("chat", true);
  store.triggerSessionReanchor("chat");
  store.triggerSessionReanchor("chat");
  const ctrl = store.getConfig().sessionControls.chat;
  assert.equal(ctrl.paused, true);
  assert.equal(ctrl.reanchorToken, 2);
  assert.ok(ctrl.updatedAt > 0);
  store.setSessionPause("chat", false);
  assert.deepEqual(store.getConfig().sessionControls.chat, { ...ctrl, paused: false });
  for (const mode of ["companion", "immersive", "default"]) {
    store.setPersonaMode(mode);
    assert.equal(store.getConfig().personaMode, mode);
  }
  assert.throws(() => store.setPersonaMode("bad"));
  store.setReunionWhisper({ enabled: false, gapMinutes: 15 });
  store.setReunionWhisper({ gapMinutes: 10080 });
  for (const gapMinutes of [14, 10081, 15.5]) assert.throws(() => store.setReunionWhisper({ enabled: true, gapMinutes }));
  assert.throws(() => store.setReunionWhisper({ enabled: "false" }));
  assert.deepEqual(store.getConfig().reunionWhisper, { enabled: false, gapMinutes: 10080 });
  assert.equal(fs.existsSync(store.globalRulePath), false);
});

test("覆写文本保留默认工作区格式，按模式附加护盾", t => {
  const store = fixture(t);
  const cfg = store.getConfig();
  const card = "冷静工程助手";
  const render = source => store.renderEffectiveOverrideText({ source, card }, cfg);
  assert.equal(render("workspace"), store.renderWorkspaceOverrideText(card, cfg));
  cfg.personaMode = "companion";
  assert.match(render("conversation"), /\[Soul.md · 会话专属人设覆盖\][\s\S]*冷静工程助手[\s\S]*产物纯净护盾/);
  assert.match(render("workspace"), /产物纯净护盾/);
  assert.match(render("ooc_pause"), /\[Soul.md · OOC 临时暂停\]/);
});

test("日志路径限制 ID，拒绝穿越", t => {
  const root = temp(t);
  assert.equal(resolveTranscriptPath("cid_1-2", root), path.join(root, "cid_1-2", ".system_generated", "logs", "transcript.jsonl"));
  for (const id of ["../abc", "..\\abc", "abc", "a".repeat(129), null]) assert.equal(resolveTranscriptPath(id, root), "");
});

test("日志三态、残行、检查点边界及最大步号", t => {
  const dir = temp(t);
  const file = path.join(dir, "transcript.jsonl");
  const verify = minStepIndex => verifyInjectionInTranscript(file, { minStepIndex });
  const unknown = { status: "unknown", maxStep: -1, compactDetected: false };
  assert.deepEqual(verifyInjectionInTranscript(dir), unknown);
  assert.deepEqual(verify(), unknown);
  for (const data of ["", "not-json\n{"]) {
    fs.writeFileSync(file, data);
    assert.deepEqual(verify(), unknown);
  }
  fs.writeFileSync(file, [
    { step_index: 2, content: "[Soul.md 时间感知]" },
    { stepIndex: 3, type: "CHECKPOINT" },
    { step_index: 7, nested: { text: "custom" } }
  ].map(e => JSON.stringify(e)).join("\n") + "\n{\"step_index\":99");
  assert.deepEqual(verify(2), { status: "found", maxStep: 7, compactDetected: true });
  assert.deepEqual(verify(3), { status: "missing", maxStep: 7, compactDetected: false });
  assert.deepEqual(verify(8), { status: "unknown", maxStep: 7, compactDetected: false });
  assert.equal(verifyInjectionInTranscript(file, { marker: "custom" }).status, "found");
  fs.writeFileSync(file, JSON.stringify({ stepIndex: 4, system_message: "<CONTEXT_SUMMARY>" }));
  assert.deepEqual(verify(3), { status: "missing", maxStep: 4, compactDetected: true });
});

test("超大日志只扫描末尾，忽略开头的标记", t => {
  const file = path.join(temp(t), "large.jsonl");
  fs.writeFileSync(file, '{"stepIndex":100,"text":"[Soul.md"}\n' + "x".repeat(2 * 1024 * 1024) + '\n{"stepIndex":5}\n');
  assert.deepEqual(verifyInjectionInTranscript(file), { status: "missing", maxStep: 5, compactDetected: false });
  fs.appendFileSync(file, '{"stepIndex":6,"text":"[Soul.md"}');
  assert.equal(verifyInjectionInTranscript(file).status, "found");
});

test("时间提示使用本地时间，遵循开关与阈值", () => {
  const nowMs = new Date(2026, 0, 5, 9, 3).getTime();
  const ago = minutes => nowMs - minutes * 60000;
  assert.equal(buildTemporalWhisper(0, { nowMs }), "");
  assert.equal(buildTemporalWhisper(ago(300), { nowMs, enabled: false }), "");
  assert.equal(buildTemporalWhisper(ago(239), { nowMs }), "");
  assert.equal(buildTemporalWhisper(ago(14), { nowMs, gapMinutes: 1 }), "");
  assert.match(buildTemporalWhisper(ago(300), { nowMs }), /2026-01-05 09:03.*约 5 小时/);
  assert.match(buildTemporalWhisper(ago(2880), { nowMs }), /约 2 天/);
});

test("人设模式默认不注入", () => {
  assert.equal(buildPersonaModeShield(), "");
  assert.match(buildPersonaModeShield("companion"), /产物纯净护盾.*Git Commit.*工具参数/);
  assert.match(buildPersonaModeShield("immersive"), /沉浸陪伴模式/);
});

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { evaluateSessionStart, loadWsOverrideState } from "../hooks/session-start.mjs";
import { handlePreInvocation } from "../hooks/pre-invocation.mjs";

function hookFixture(t) {
  const store = fixture(t);
  const statePath = path.join(store.dataDir, "state.json");
  const input = { conversationId: "chat", initialNumSteps: 1 };
  const opts = { store, statePath, overrideStatePath: statePath, brainRoot: temp(t), nowMs: 1700000000000, isExternalModel: () => false };
  const start = () => evaluateSessionStart(input, opts);
  const pre = () => {
    const res = handlePreInvocation(input, opts);
    if (!res.injectSteps) return "";
    const msg = res.injectSteps[0].systemMessage;
    assert.deepEqual(Object.keys(msg), ["systemMessage"]);
    return msg.systemMessage;
  };
  return { store, opts, start, pre, state: () => loadWsOverrideState(statePath).chat };
}

for (const hook of ["start", "pre"]) {
  test(`${hook}: 补投缺失回执，检查点和摘要后重新定锚`, t => {
    const { store, opts, start, pre, state } = hookFixture(t);
    store.setConversationCard("chat", "冷静工程助手");
    const file = resolveTranscriptPath("chat", opts.brainRoot);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const log = (stepIndex, fields) => fs.appendFileSync(file, JSON.stringify({ stepIndex, ...fields }) + "\n");
    const inject = reason => {
      if (hook === "pre") return pre();
      const result = start().wsOverride;
      assert.equal(result.recoveredFrom, reason);
      return result.text || "";
    };
    log(5, { text: "user" });
    assert.match(inject(), /会话专属/);
    assert.equal(state().injectedStep, 5);
    opts.skipDeliveryCheck = true;
    assert.equal(inject(), "");
    opts.skipDeliveryCheck = false;
    assert.match(inject("missing_delivery"), /会话专属/);
    log(6, { text: "[Soul.md" });
    assert.equal(inject(), "");
    log(7, { type: "CHECKPOINT" });
    assert.match(inject("compact"), /会话专属/);
    assert.equal(state().injectedStep, 7);
    log(8, { text: "[Soul.md" });
    assert.equal(inject(), "");
    log(9, { text: "<CONTEXT_SUMMARY>" });
    assert.match(inject("compact"), /会话专属/);
    assert.equal(state().injectedStep, 9);
  });
}

test("外接模型同步暂停、恢复，递增 token 重注", t => {
  const { store, opts, pre, state } = hookFixture(t);
  opts.isExternalModel = () => true;
  store.setConversationCard("chat", "冷静工程助手");
  assert.match(pre(), /会话专属/);
  store.setSessionPause("chat", true);
  assert.match(pre(), /OOC 临时暂停/);
  assert.equal(pre(), "");
  store.setSessionPause("chat", false);
  assert.match(pre(), /会话专属/);
  for (let i = 0; i < 2; i++) {
    const fp = state().fp;
    store.triggerSessionReanchor("chat");
    assert.match(pre(), /会话专属/);
    assert.notEqual(state().fp, fp);
    assert.equal(pre(), "");
  }
});

test("默认会话护盾和手动重锚仅注入一次", t => {
  const { store, start, pre } = hookFixture(t);
  store.setPersonaMode("companion");
  assert.match(start().text, /产物纯净护盾/);
  assert.equal(pre(), "");
  store.setPersonaMode("default");
  store.triggerSessionReanchor("chat");
  assert.match(pre(), /手动重锚/);
  assert.equal(pre(), "");
});

test("久别重逢跨 hook 去重，60 秒内不写盘且保留指纹", t => {
  const { store, opts, start, pre, state } = hookFixture(t);
  store.setConversationCard("chat", "冷静工程助手");
  start();
  const initial = state();
  opts.nowMs += 5 * 3600000;
  assert.match(pre(), /约 5 小时/);
  assert.deepEqual(state(), { ...initial, lastInteractionAt: opts.nowMs });
  fs.utimesSync(opts.statePath, 100, 100);
  const stamp = fs.statSync(opts.statePath).mtimeMs;
  opts.nowMs += 60000;
  assert.equal(pre(), "");
  assert.equal(start().text, "");
  assert.equal(fs.statSync(opts.statePath).mtimeMs, stamp);
  opts.nowMs += 5 * 3600000;
  store.triggerSessionReanchor("chat");
  assert.match(start().text, /时间感知/);
  assert.equal(pre(), "");
});

test("MCP stdio: 会话绑定、暂停、重锚、恢复与列表", t => {
  const dir = temp(t);
  const conversationId = "chat";
  const args = [
    { scope: "conversation", conversationId, name: "冷静工程助手" },
    { conversationId, pause: true }, { conversationId, reanchor: true },
    { conversationId, pause: false }, null,
    { scope: "conversation", conversationId, name: "__inherit__" }
  ];
  const requests = args.map((a, id) => JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call",
    params: { name: a ? "soul_switch" : "soul_list", arguments: a || {} } }));
  const proc = spawnSync(process.execPath, [fileURLToPath(new URL("../mcp-server.mjs", import.meta.url))], {
    env: { ...process.env, HOME: dir, USERPROFILE: dir, SOUL_MD_DATA_DIR: path.join(dir, "data") },
    input: requests.join("\n") + "\n", encoding: "utf8", timeout: 15000
  });
  assert.equal(proc.status, 0, proc.stderr);
  const results = proc.stdout.trim().split(/\r?\n/).map(line => {
    const { result } = JSON.parse(line);
    assert.equal(result.isError, false, result.content[0].text);
    return JSON.parse(result.content[0].text);
  });
  assert.equal(results[0].conversationCards.chat, "冷静工程助手");
  assert.equal(results[1].sessionControls.chat.paused, true);
  assert.equal(results[2].sessionControls.chat.reanchorToken, 1);
  assert.equal(results[3].sessionControls.chat.paused, false);
  assert.deepEqual(results[4].sessionControls, results[3].sessionControls);
  assert.deepEqual(results[4].conversationCards, results[0].conversationCards);
  assert.equal(results[4].personaMode, "default");
  assert.equal(results[4].reunionWhisper.gapMinutes, 240);
  assert.deepEqual(results[5].conversationCards, {});
});

test("显式全局规则路径优先于插件目录", t => {
  const dir = temp(t);
  const target = path.join(dir, "custom", "rule.md");
  const pluginDir = path.join(dir, "plugin");
  const store = new SoulStore({ dataDir: dir, pluginDir, globalRulePath: path.relative(process.cwd(), target) });
  assert.equal(store.globalRulePath, target);
  store.setDefaultCard("冷静工程助手");
  assert.ok(fs.existsSync(target));
  assert.ok(!fs.existsSync(path.join(pluginDir, "rules", "AGENTS.md")));
});

test("独立数据目录不写入已安装插件", t => {
  const dir = temp(t);
  const previous = process.env.SOUL_MD_PLUGIN_DIR;
  const previousData = process.env.SOUL_MD_DATA_DIR;
  delete process.env.SOUL_MD_PLUGIN_DIR;
  try {
    const store = new SoulStore({ dataDir: dir });
    assert.equal(store.globalRulePath, path.join(dir, ".isolated-plugin-rules", "AGENTS.md"));
    assert.notEqual(store.globalRulePath, path.join(PLUGIN_DIR, "rules", "AGENTS.md"));
    store.syncGlobalRule();
    assert.ok(fs.existsSync(store.globalRulePath));

    const envDir = path.join(dir, "env-only");
    process.env.SOUL_MD_DATA_DIR = envDir;
    const envStore = new SoulStore();
    assert.equal(envStore.globalRulePath, path.join(envDir, ".isolated-plugin-rules", "AGENTS.md"));
    assert.equal(envStore.dshPatchPath, "");

    const migDir = path.join(dir, "migrate-strip");
    const migPlugin = path.join(dir, "migrate-plugin");
    fs.mkdirSync(path.join(migPlugin, "rules"), { recursive: true });
    fs.writeFileSync(
      path.join(migPlugin, "rules", "AGENTS.md"),
      "<!-- soul-md:card=旧卡 -->\n<!-- soul-md:global-default -->\n> **工作区特例优先级说明**：说明文本。\n\n# 纯净正文\n\n<!-- soul-md-memory-start -->\n记忆",
      "utf8"
    );
    const migStore = new SoulStore({ dataDir: migDir, pluginDir: migPlugin, dshPatchPath: "" });
    const migrated = fs.readFileSync(migStore.cardPath("默认工程助手"), "utf8");
    assert.equal(migrated, "# 纯净正文\n");
  } finally {
    if (previous !== undefined) process.env.SOUL_MD_PLUGIN_DIR = previous;
    else delete process.env.SOUL_MD_PLUGIN_DIR;
    if (previousData !== undefined) process.env.SOUL_MD_DATA_DIR = previousData;
    else delete process.env.SOUL_MD_DATA_DIR;
  }
});

test("初始化只修复已存在且卡标记缺失或错误的全局规则", t => {
  const store = fixture(t);
  const file = store.globalRulePath;
  const read = () => fs.readFileSync(file, "utf8");
  store.saveConfig({ ...store.getConfig(), defaultCard: "冷静工程助手" });
  store.ensureInitialized();
  assert.equal(fs.existsSync(file), false);
  store.syncGlobalRule();
  const expected = read();
  assert.ok(expected.startsWith("<!-- soul-md:card=冷静工程助手 -->\n"));
  for (const overwritten of ["# 默认工程助手", "<!-- soul-md:card=默认工程助手 -->", "x".repeat(512) + expected]) {
    fs.writeFileSync(file, overwritten);
    store.ensureInitialized();
    assert.equal(read(), expected);
  }
  fs.appendFileSync(file, "unchanged");
  store.ensureGlobalRuleSynced();
  assert.equal(read(), expected + "unchanged");
  store.saveConfig({ ...store.getConfig(), defaultCard: "不存在" });
  fs.writeFileSync(file, "keep");
  store.ensureGlobalRuleSynced();
  assert.equal(read(), "keep");
  store.saveConfig({ ...store.getConfig(), defaultCard: "__none__" });
  store.ensureGlobalRuleSynced();
  assert.ok(read().startsWith("<!-- soul-md:card=__none__ -->\n"));

  const nextData = path.join(temp(t), "rebound");
  fs.mkdirSync(path.join(nextData, "cards"), { recursive: true });
  fs.writeFileSync(path.join(nextData, "cards", "冷静工程助手.md"), "# 切换目录后的同名新卡\n", "utf8");
  fs.writeFileSync(path.join(nextData, "config.json"), JSON.stringify({ defaultCard: "冷静工程助手" }), "utf8");
  store.saveConfig({ ...store.getConfig(), defaultCard: "冷静工程助手" });
  store.syncGlobalRule();
  store.rebindDataDir(nextData);
  assert.match(read(), /切换目录后的同名新卡/);
});

test("全局规则按 UTF-8 字节裁剪核心记忆，保留完整卡、索引和结束标记", t => {
  const store = fixture(t);
  const card = "预算";
  store.saveCard(card, "# 预算\n" + "文字🌍".repeat(1200));
  store.setDefaultCard(card);
  store.setWorkspaceCard(temp(t), "冷静工程助手");
  store.memoryRewrite({ card, topic: "core", content: "起点" + "🌍文".repeat(10000) + "终点" });
  store.memoryRewrite({ card, topic: "notes", content: "# 主题\n" + "a".repeat(119) + "🌍" });
  const cfg = store.getConfig();
  const base = fs.readFileSync(store.cardPath(card), "utf8");
  store.syncGlobalRule();
  const raw = fs.readFileSync(store.globalRulePath);
  assert.ok(raw.length <= 23800);
  const rule = new TextDecoder("utf-8", { fatal: true }).decode(raw);
  assert.ok(rule.startsWith("<!-- soul-md:card=预算 -->\n<!-- soul-md:global-default -->"));
  assert.ok(rule.includes(base));
  assert.match(rule, /起点[\s\S]*超出规则文件字节预算[\s\S]*终点[\s\S]*### 主题记忆索引[\s\S]*notes[\s\S]*<!-- soul-md-memory-end -->\s*$/);
  assert.ok(!rule.includes("\uFFFD"));
  assert.equal(store.buildMemorySection(card, cfg, { maxBytes: 10 }), "");
  for (const maxBytes of [1001, 1002, 1003, 1004]) {
    const section = store.buildMemorySection(card, cfg, { maxBytes });
    assert.ok(Buffer.byteLength(section) <= maxBytes);
    assert.ok(section.isWellFormed());
    assert.match(section, /起点[\s\S]*终点[\s\S]*notes/);
  }
  const byChars = store.buildMemorySection(card, cfg);
  assert.ok(byChars.isWellFormed());
  assert.match(byChars, /超出注入预算[\s\S]*notes/);
  const large = "A".repeat(23650);
  store.saveCard(card, large);
  const exhausted = fs.readFileSync(store.globalRulePath, "utf8");
  assert.ok(exhausted.includes(large));
  assert.ok(Buffer.byteLength(exhausted) <= 23800);
  assert.ok(!exhausted.includes("soul-md-memory-start"));
});
