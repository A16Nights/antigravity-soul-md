#!/usr/bin/env node
// soul-md · SessionStart Hook（工作区专属人设覆盖 · 所有模型生效）
// 职责：仅当当前工作区命中「工作区特例绑定」（不同于全局默认人设，或显式禁用人设 __none__）时，
// 在新会话开场一次性注入完整覆写人设正文，确保原生模型与外接模型均 100% 稳定切换，普通工作区 0 开销。
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { SoulStore, DATA_DIR, resolveWorkspaceBinding } from "../lib/store.mjs";

const OVERRIDE_STATE_PATH = path.join(DATA_DIR, "ws-override-state.json");
const MAX_TRACKED_CONVERSATIONS = 128;

function readStdin(timeoutMs = 500) {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) return resolve("");
    let data = "";
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(data.trim());
    };
    const timer = setTimeout(done, timeoutMs);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => { data += c; });
    process.stdin.on("end", done);
    process.stdin.on("error", done);
  });
}

function sha16(text) {
  return crypto.createHash("sha256").update(String(text || "")).digest("hex").slice(0, 16);
}

export function loadWsOverrideState(statePath = OVERRIDE_STATE_PATH) {
  try {
    if (!fs.existsSync(statePath)) return {};
    const raw = JSON.parse(fs.readFileSync(statePath, "utf8"));
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

export function markWsOverrideInjected(conversationId, fingerprint, statePath = OVERRIDE_STATE_PATH) {
  const cid = String(conversationId || "").trim();
  if (!cid) return;
  let tmp = "";
  try {
    const state = loadWsOverrideState(statePath);
    const prev = state[cid] && typeof state[cid] === "object" ? state[cid] : {};
    state[cid] = { ...prev, fp: String(fingerprint || ""), at: Date.now() };
    let payload = state;
    const entries = Object.entries(state);
    if (entries.length > MAX_TRACKED_CONVERSATIONS) {
      entries.sort((a, b) => (Number(b[1]?.at) || 0) - (Number(a[1]?.at) || 0));
      payload = {};
      for (const [k, v] of entries.slice(0, MAX_TRACKED_CONVERSATIONS)) payload[k] = v;
    }
    fs.mkdirSync(path.dirname(statePath), { recursive: true });
    tmp = `${statePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(2).toString("hex")}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + "\n", "utf8");
    fs.renameSync(tmp, statePath);
  } catch {
    try { if (tmp && fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
    // fail-open
  }
}

export function evaluateWorkspaceOverrideSession(input = {}, { store, statePath = OVERRIDE_STATE_PATH } = {}) {
  const s = store || new SoulStore();
  const cfg = s.getConfig();
  const binding = resolveWorkspaceBinding(input, cfg);
  if (!binding.matched || !binding.isOverride) {
    return { shouldInject: false, binding };
  }
  const text = s.renderWorkspaceOverrideText(binding.card, cfg, binding.workspace);
  const fp = sha16(`${binding.workspace}|${binding.card}|${text}`);
  const cid = String(input.conversationId || input.conversation_id || "").trim();
  if (cid) {
    const state = loadWsOverrideState(statePath);
    if (state[cid] && state[cid].fp === fp) {
      return { shouldInject: false, alreadyInjected: true, binding, fp };
    }
    markWsOverrideInjected(cid, fp, statePath);
  }
  return { shouldInject: true, binding, fp, text };
}

export function markWarmthInjected(conversationId, warmthFp, statePath = OVERRIDE_STATE_PATH) {
  const cid = String(conversationId || "").trim();
  if (!cid) return;
  let tmp = "";
  try {
    const state = loadWsOverrideState(statePath);
    const prev = state[cid] && typeof state[cid] === "object" ? state[cid] : {};
    state[cid] = { ...prev, warmthFp: String(warmthFp || ""), at: Date.now() };
    let payload = state;
    const entries = Object.entries(state);
    if (entries.length > MAX_TRACKED_CONVERSATIONS) {
      entries.sort((a, b) => (Number(b[1]?.at) || 0) - (Number(a[1]?.at) || 0));
      payload = {};
      for (const [k, v] of entries.slice(0, MAX_TRACKED_CONVERSATIONS)) payload[k] = v;
    }
    fs.mkdirSync(path.dirname(statePath), { recursive: true });
    tmp = `${statePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(2).toString("hex")}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + "\n", "utf8");
    fs.renameSync(tmp, statePath);
  } catch {
    try { if (tmp && fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
  }
}

export function evaluateSessionStart(input = {}, { store, statePath = OVERRIDE_STATE_PATH } = {}) {
  const s = store || new SoulStore();
  const cfg = s.getConfig();
  const wsRes = evaluateWorkspaceOverrideSession(input, { store: s, statePath });
  const activeCard = wsRes.binding?.matched ? wsRes.binding.card : cfg.defaultCard;
  const warmthOnly = s.buildWarmthWakeupSection(activeCard, cfg);
  const autoDirective = s.buildAutonomousDirectiveSection(activeCard, cfg);
  let warmthText = [warmthOnly, autoDirective].filter(Boolean).join("\n\n");

  const cid = String(input.conversationId || input.conversation_id || "").trim();
  if (warmthText && cid) {
    const wfp = sha16(`${activeCard || ""}|${warmthText}`);
    const state = loadWsOverrideState(statePath);
    if (state[cid] && state[cid].warmthFp === wfp) {
      warmthText = "";
    } else {
      markWarmthInjected(cid, wfp, statePath);
    }
  }

  const parts = [];
  if (wsRes.shouldInject && wsRes.text) parts.push(wsRes.text);
  if (warmthText) parts.push(warmthText);

  if (parts.length === 0) {
    return { shouldInject: false, wsOverride: wsRes, warmthInjected: false, text: "" };
  }
  return {
    shouldInject: true,
    wsOverride: wsRes,
    warmthInjected: Boolean(warmthText),
    text: parts.join("\n\n")
  };
}

async function main() {
  const raw = await readStdin();
  let input = {};
  if (raw) {
    try { input = JSON.parse(raw) || {}; } catch {}
  }
  const res = evaluateSessionStart(input);
  if (!res.shouldInject || !res.text) {
    process.stdout.write("{}\n");
    return;
  }
  const output = {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: res.text
        }
      }
    ]
  };
  process.stdout.write(JSON.stringify(output) + "\n");
}

import { fileURLToPath } from "node:url";
const isDirect = (() => {
  try {
    if (!process.argv[1]) return false;
    const selfPath = path.resolve(fileURLToPath(import.meta.url));
    const argPath = path.resolve(process.argv[1]);
    return process.platform === "win32"
      ? selfPath.toLowerCase() === argPath.toLowerCase()
      : selfPath === argPath;
  } catch {
    return false;
  }
})();

if (isDirect) {
  main().catch(() => {
    process.stdout.write("{}\n");
  });
}
