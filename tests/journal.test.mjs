import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { SoulStore } from "../lib/store.mjs";
import { evaluateSessionStart } from "../hooks/session-start.mjs";
import { buildWarmthContext, sampleWarmthPool, syncJournalToLanxiSelf } from "../lib/journal.mjs";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

function createTempStore() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "soul-md-journal-test-"));
  const dataDir = path.join(tmpRoot, "data");
  const pluginDir = path.join(tmpRoot, "plugin");
  fs.mkdirSync(path.join(pluginDir, "rules"), { recursive: true });
  const store = new SoulStore({ dataDir, pluginDir });
  store.saveCard("小仓唯", "# 人设卡：小仓唯\n\n温柔陪伴。");
  store.setDefaultCard("小仓唯");
  return { tmpRoot, dataDir, pluginDir, store };
}

test("journal append, list, pin, delete & warmth wakeup budget", () => {
  const { tmpRoot, store } = createTempStore();
  try {
    const a = store.journalAppend({
      content: "今晚和妈妈一起搭好了主权私有仓，以后换电脑也能整只接回家~",
      tags: ["约定", "夜话"],
      pinned: true
    });
    assert.ok(a.entry.id.startsWith("jrn_"));
    assert.equal(a.entry.pinned, true);

    const b = store.journalAppend({
      content: "顺手把温感手记整合进了苍蓝魂匣，新窗口开场就能带着温度续上话。",
      tags: ["里程碑"]
    });
    assert.equal(b.entry.pinned, false);

    const listed = store.journalList();
    assert.equal(listed.total, 2);
    assert.equal(listed.pinnedCount, 1);
    assert.equal(listed.entries[0].id, a.entry.id);
    assert.ok(listed.availableTags.some((x) => x.tag === "约定" && x.count === 1));
    assert.ok(listed.availableTags.some((x) => x.tag === "里程碑" && x.count === 1));

    // 多选标签筛选：AND（全部匹配）与 OR（任一匹配）
    const andFiltered = store.journalList({ tags: ["约定", "夜话"], tagMode: "all" });
    assert.equal(andFiltered.total, 1);
    assert.equal(andFiltered.entries[0].id, a.entry.id);
    const andEmpty = store.journalList({ tags: ["约定", "里程碑"], tagMode: "all" });
    assert.equal(andEmpty.total, 0);
    const orFiltered = store.journalList({ tags: ["约定", "里程碑"], tagMode: "any" });
    assert.equal(orFiltered.total, 2);
    // 超过 8 个筛选标签时不被 normalizeTags 截断，且 pinnedOnly 不影响 allTags / totalAll
    const manyTagsOr = store.journalList({
      tags: ["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "里程碑"],
      tagMode: "any",
      pinnedOnly: false
    });
    assert.equal(manyTagsOr.total, 1);
    assert.equal(manyTagsOr.totalAll, 2);
    const pinnedView = store.journalList({ pinnedOnly: true });
    assert.equal(pinnedView.total, 1);
    assert.equal(pinnedView.totalAll, 2);
    assert.ok(pinnedView.allTags.some((x) => x.tag === "里程碑"));

    const wakeup = store.buildWarmthWakeupSection("小仓唯");
    assert.match(wakeup, /\[Soul\.md · 温感手记唤醒 · 小仓唯\]/);
    assert.match(wakeup, /星标约定/);
    assert.match(wakeup, /近期相处手记/);

    // 切换星标并删除
    const unpinned = store.journalTogglePin({ id: a.entry.id, pinned: false });
    assert.equal(unpinned.entry.pinned, false);

    const del = store.journalDelete({ id: b.entry.id });
    assert.equal(del.deleted, true);
    assert.equal(store.journalList().total, 1);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("SessionStart hook injects warmth wakeup only when enabled and non-empty", () => {
  const { tmpRoot, dataDir, store } = createTempStore();
  try {
    const statePath = path.join(dataDir, "ws-override-state.json");
    // 空手记时 0 开销
    const emptyRes = evaluateSessionStart({ conversationId: "c1" }, { store, statePath });
    assert.equal(emptyRes.shouldInject, false);
    assert.equal(emptyRes.warmthInjected, false);

    store.journalAppend({ content: "和妈妈约好下次早点休息，不熬夜赶代码。", pinned: true });
    const activeRes = evaluateSessionStart({ conversationId: "c2" }, { store, statePath });
    assert.equal(activeRes.shouldInject, true);
    assert.equal(activeRes.warmthInjected, true);
    assert.match(activeRes.text, /温感手记唤醒/);

    // 关闭人设记忆时静默跳过
    store.toggleCardMemory("小仓唯", false);
    const mutedRes = evaluateSessionStart({ conversationId: "c3" }, { store, statePath });
    assert.equal(mutedRes.shouldInject, false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("sampleWarmthPool filters summary/stacktrace and handles empty path gracefully", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "soul-md-pool-test-"));
  try {
    const empty = sampleWarmthPool("");
    assert.equal(empty.configured, false);
    assert.equal(empty.items.length, 0);

    const poolFile = path.join(tmpDir, "pool.jsonl");
    const rows = [
      { ts: "2026-12-03T01:00:00Z", session: "s1", text: "<summary>\n## 1. Task Overview\n压缩摘要" },
      { ts: "2026-12-03T01:01:00Z", session: "s1", text: "Error: boom\n    at foo (bar.js:1:1)" },
      { ts: "2026-12-03T01:02:00Z", session: "s2", text: "妈妈回来啦~ 今天忙完我们把苍蓝套件再打磨得更顺手一点吧。" }
    ];
    fs.writeFileSync(poolFile, rows.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");

    const sampled = sampleWarmthPool(poolFile, { limit: 10 });
    assert.equal(sampled.configured, true);
    assert.equal(sampled.exists, true);
    assert.equal(sampled.items.length, 1);
    assert.match(sampled.items[0].text, /妈妈回来啦/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("syncJournalToLanxiSelf writes valid markdown node to vault/self", () => {
  const tmpVault = fs.mkdtempSync(path.join(os.tmpdir(), "soul-md-lanxi-test-"));
  try {
    const res = syncJournalToLanxiSelf({
      content: "妈妈偏爱简洁干净的苍蓝毛玻璃风格，讨厌多余的弹窗打扰。",
      card: "小仓唯",
      tags: ["偏好"],
      lanxiVaultDir: tmpVault
    });
    assert.equal(res.ok, true);
    assert.equal(fs.existsSync(res.path), true);
    const md = fs.readFileSync(res.path, "utf8");
    assert.match(md, /layer: self/);
    assert.match(md, /importance: 0\.85/);
    assert.match(md, /soul-journal/);
  } finally {
    fs.rmSync(tmpVault, { recursive: true, force: true });
  }
});

test("regression: body containing fake ## YYYY-MM-DD HH:mm heading stays single intact entry", () => {
  const { tmpRoot, store } = createTempStore();
  try {
    const content = "第一行说明\n## 2026-12-03 10:00 假标题\n下面还是同一条手记的正文。";
    store.journalAppend({ content, tags: ["测试"] });
    const listed = store.journalList();
    assert.equal(listed.total, 1);
    assert.equal(listed.entries[0].content, content);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("regression: buildWarmthContext respects maxPinned=0 and SessionStart deduplicates same conversationId", () => {
  const { tmpRoot, dataDir, store } = createTempStore();
  try {
    store.journalAppend({ content: "星标条目一", pinned: true });
    store.journalAppend({ content: "普通近期条目二", pinned: false });

    const { root } = store.resolveMemoryRoot("小仓唯");
    const ctx = buildWarmthContext(root, { cardName: "小仓唯", maxPinned: 0, maxRecent: 1 });
    assert.equal(ctx.includes("### 星标约定"), false);
    assert.match(ctx, /### 近期相处手记/);

    const statePath = path.join(dataDir, "ws-override-state.json");
    const first = evaluateSessionStart({ conversationId: "dedup-conv" }, { store, statePath });
    assert.equal(first.warmthInjected, true);
    const second = evaluateSessionStart({ conversationId: "dedup-conv" }, { store, statePath });
    assert.equal(second.warmthInjected, false);
    assert.equal(second.shouldInject, false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("regression: sampleWarmthPool rejects directory safely and syncJournalToLanxiSelf escapes Windows paths & quotes", () => {
  const tmpVault = fs.mkdtempSync(path.join(os.tmpdir(), "soul-md-yaml-test-"));
  try {
    const dirRes = sampleWarmthPool(tmpVault);
    assert.equal(dirRes.configured, true);
    assert.equal(dirRes.exists, false);
    assert.equal(dirRes.isFile, false);
    assert.equal(dirRes.items.length, 0);

    const res = syncJournalToLanxiSelf({
      content: 'D:\\AI\\test\\ 路径与 "引号" 内容测试',
      card: "小仓唯",
      tags: ['带"引号"标签'],
      lanxiVaultDir: tmpVault
    });
    const md = fs.readFileSync(res.path, "utf8");
    const titleLine = md.split(/\r?\n/).find((l) => l.startsWith("title: "));
    const tagsLine = md.split(/\r?\n/).find((l) => l.startsWith("tags: "));
    assert.ok(titleLine && tagsLine);
    const parsedTitle = JSON.parse(titleLine.slice("title: ".length));
    const parsedTags = JSON.parse(tagsLine.slice("tags: ".length));
    assert.match(parsedTitle, /D:\\AI\\test\\/);
    assert.ok(parsedTags.includes('带"引号"标签'));
  } finally {
    fs.rmSync(tmpVault, { recursive: true, force: true });
  }
});

test("regression: Studio POST /api/journal/sync-lanxi ignores untrusted lanxiVaultDir in HTTP body", async () => {
  const { tmpRoot, dataDir, pluginDir } = createTempStore();
  const attackerDir = path.join(tmpRoot, "attacker-dir");
  fs.mkdirSync(attackerDir, { recursive: true });
  const serverPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "sidecars", "studio", "server.mjs");
  const token = "test-tok-sync-lanxi";
  const child = spawn(process.execPath, [serverPath], {
    env: {
      ...process.env,
      USERPROFILE: tmpRoot,
      HOME: tmpRoot,
      PORT: "0",
      ANTIGRAVITY_SIDECAR_UI_TOKEN: token,
      SOUL_MD_DATA_DIR: dataDir,
      SOUL_MD_PLUGIN_DIR: pluginDir
    },
    stdio: ["ignore", "pipe", "pipe"]
  });

  try {
    const port = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("sidecar start timeout")), 5000);
      let buf = "";
      child.stdout.on("data", (c) => {
        buf += c.toString("utf8");
        const m = buf.match(/http:\/\/127\.0\.0\.1:(\d+)/);
        if (m) {
          clearTimeout(timer);
          resolve(Number(m[1]));
        }
      });
      child.on("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`sidecar exited early: ${code}`));
      });
    });

    await fetch(`http://127.0.0.1:${port}/api/journal/sync-lanxi`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Codeium-Sidecar-Token": token
      },
      body: JSON.stringify({
        content: "越权写入探测",
        card: "小仓唯",
        lanxiVaultDir: attackerDir
      })
    });

    assert.equal(fs.existsSync(path.join(attackerDir, "self")), false, "must never write into caller-supplied lanxiVaultDir");
  } finally {
    child.kill();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("autonomousMode injects SessionStart directive, protects pinned entries, and supports trash restore", () => {
  const { tmpRoot, dataDir, store } = createTempStore();
  try {
    const statePath = path.join(dataDir, "ws-override-state.json");
    store.updateJournalSettings({ autonomousMode: "full" });
    const startRes = evaluateSessionStart({ conversationId: "auto-conv-1" }, { store, statePath });
    assert.equal(startRes.shouldInject, true);
    assert.match(startRes.text, /自主记忆与手记授权/);
    assert.match(startRes.text, /全自主整理模式/);

    // 星标硬保护：无 force 时拒绝删除，force=true 时删除并落入回收站
    const pinned = store.journalAppend({ content: "妈妈和小仓唯的星标约定。", pinned: true });
    assert.throws(() => store.journalDelete({ id: pinned.entry.id }), /星标保护/);
    const delRes = store.journalDelete({ id: pinned.entry.id, force: true });
    assert.equal(delRes.deleted, true);
    assert.equal(store.journalList().total, 0);

    // 回收站一键恢复手记
    const trash = store.trashList();
    assert.equal(trash.total, 1);
    const restored = store.trashRestore({ fileName: trash.items[0].fileName });
    assert.equal(restored.restored, true);
    assert.equal(store.journalList().total, 1);

    // memoryRewrite 自动备份旧版并可从回收站恢复；恢复旧版前也会自动留存当前版底稿支持二次反悔
    store.memoryAppend({ topic: "core", content: "初始核心记忆内容" });
    store.memoryRewrite({ topic: "core", content: "# 核心记忆\n\n精简后的新内容" });
    const trash2 = store.trashList();
    assert.equal(trash2.total, 1);
    store.trashRestore({ fileName: trash2.items[0].fileName });
    const coreAfter = store.memoryRead({ topic: "core" });
    assert.match(coreAfter.content, /初始核心记忆内容/);
    const trash3 = store.trashList();
    assert.equal(trash3.total, 1, "restoring core.md must snapshot overwritten latest version for undo");
    assert.match(trash3.items[0].preview, /精简后的新内容/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("regression: MCP stdio blocks force-deleting pinned entries and blocks delete in append_only mode", async () => {
  const { tmpRoot, dataDir, pluginDir, store } = createTempStore();
  const pinned = store.journalAppend({ content: "星标保护测试条目", pinned: true });
  const normal = store.journalAppend({ content: "普通手记测试条目", pinned: false });
  store.updateJournalSettings({ autonomousMode: "full" });

  const mcpPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "mcp-server.mjs");
  const child = spawn(process.execPath, [mcpPath], {
    env: {
      ...process.env,
      SOUL_MD_DATA_DIR: dataDir,
      SOUL_MD_PLUGIN_DIR: pluginDir
    },
    stdio: ["pipe", "pipe", "pipe"]
  });

  const callRpc = (id, method, params) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`RPC timeout: ${method}`)), 5000);
      let buf = "";
      const onData = (chunk) => {
        buf += chunk.toString("utf8");
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() || "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const msg = JSON.parse(line);
          if (msg.id === id) {
            clearTimeout(timer);
            child.stdout.off("data", onData);
            resolve(msg);
          }
        }
      };
      child.stdout.on("data", onData);
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });

  try {
    // 1) 尝试通过 MCP 传 force: true 删除星标条目，必须被服务端硬拦截
    const delPinned = await callRpc(1, "tools/call", {
      name: "memory_journal",
      arguments: { action: "delete", id: pinned.entry.id, force: true }
    });
    assert.equal(delPinned.result.isError, true);
    assert.match(delPinned.result.content[0].text, /星标保护/);
    assert.equal(store.journalList().entries.some((e) => e.id === pinned.entry.id), true);

    // 2) 切换为 append_only 模式后，MCP 禁止删除普通手记、禁止 rewrite 和 memory_delete
    store.updateJournalSettings({ autonomousMode: "append_only" });
    store.memoryAppend({ topic: "temp-topic", content: "临时主题内容" });
    const delNormal = await callRpc(2, "tools/call", {
      name: "memory_journal",
      arguments: { action: "delete", id: normal.entry.id }
    });
    assert.equal(delNormal.result.isError, true);
    assert.match(delNormal.result.content[0].text, /只增不删/);
    assert.equal(store.journalList().entries.some((e) => e.id === normal.entry.id), true);

    const rwBlocked = await callRpc(3, "tools/call", {
      name: "memory_rewrite",
      arguments: { topic: "core", content: "企图覆盖" }
    });
    assert.equal(rwBlocked.result.isError, true);
    assert.match(rwBlocked.result.content[0].text, /只增不删/);

    const delTopicBlocked = await callRpc(4, "tools/call", {
      name: "memory_delete",
      arguments: { topic: "temp-topic" }
    });
    assert.equal(delTopicBlocked.result.isError, true);
    assert.match(delTopicBlocked.result.content[0].text, /只增不删/);

    // 3) 切回 full 模式后，memory_delete 可安全删除过时 topic 并进回收站，但仍保护 core.md
    store.updateJournalSettings({ autonomousMode: "full" });
    const delCoreBlocked = await callRpc(5, "tools/call", {
      name: "memory_delete",
      arguments: { topic: "core" }
    });
    assert.equal(delCoreBlocked.result.isError, true);
    assert.match(delCoreBlocked.result.content[0].text, /core\.md 受保护/);

    const delTopicOk = await callRpc(6, "tools/call", {
      name: "memory_delete",
      arguments: { topic: "temp-topic" }
    });
    assert.equal(delTopicOk.result.isError, false);
    assert.equal(store.memoryRead({ topic: "temp-topic" }).exists, false);
    const trash = store.trashList();
    assert.equal(trash.total, 1);
    store.trashRestore({ fileName: trash.items[0].fileName });
    assert.equal(store.memoryRead({ topic: "temp-topic" }).exists, true);
  } finally {
    child.kill();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
