#!/usr/bin/env node
// soul-md · 会话绑定、投递回执与开场提示
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { SoulStore, DATA_DIR, resolveEffectiveBinding } from "../lib/store.mjs";
import { resolveTranscriptPath, verifyInjectionInTranscript, buildTemporalWhisper, buildPersonaModeShield } from "../lib/delivery.mjs";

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

function patchState(conversationId, patch, statePath) {
  const cid = String(conversationId || "").trim();
  if (!cid) return;
  let tmp = "";
  try {
    const state = loadWsOverrideState(statePath);
    const prev = state[cid] && typeof state[cid] === "object" ? state[cid] : {};
    state[cid] = { ...prev, ...patch };
    let payload = state;
    const entries = Object.entries(state);
    if (entries.length > MAX_TRACKED_CONVERSATIONS) {
      entries.sort(([, a], [, b]) => (b.lastInteractionAt ?? b.at ?? 0) - (a.lastInteractionAt ?? a.at ?? 0));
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

export function markWsOverrideInjected(conversationId, fingerprint, statePath = OVERRIDE_STATE_PATH) {
  patchState(conversationId, { fp: String(fingerprint || ""), at: Date.now() }, statePath);
}

export function markWarmthInjected(conversationId, warmthFp, statePath = OVERRIDE_STATE_PATH, nowMs = Date.now()) {
  patchState(conversationId, { warmthFp: String(warmthFp || ""), at: nowMs }, statePath);
}

export function evaluateWorkspaceOverrideSession(input = {}, options = {}) {
  const { store, statePath = OVERRIDE_STATE_PATH, brainRoot, nowMs = Date.now() } = options;
  const s = store || new SoulStore();
  const cfg = s.getConfig();
  const binding = resolveEffectiveBinding(input, cfg);
  let text;
  if (binding.isOverride) {
    text = s.renderEffectiveOverrideText(binding, cfg);
  } else if (cfg.personaMode && cfg.personaMode !== "default") {
    text = buildPersonaModeShield(cfg.personaMode);
  } else if (binding.reanchorToken > 0) {
    text = cfg.defaultCard && cfg.defaultCard !== "__none__"
      ? `[Soul.md · 手动重锚] 请恢复当前默认人设「${cfg.defaultCard}」。\n${s.renderRuleForCard(cfg.defaultCard, cfg)}`
      : "[Soul.md · 手动重锚] 当前未启用人设，请保持中性专业的助手风格。";
  } else {
    return { shouldInject: false, binding };
  }
  const fp = sha16(`${binding.source}|${binding.workspace}|${binding.card}|${binding.reanchorToken}|${text}`);
  const cid = binding.conversationId;
  let recoveredFrom;
  if (cid) {
    const prev = loadWsOverrideState(statePath)[cid];
    const cached = prev?.fp === fp;
    const check = options.skipDeliveryCheck === true ? null : verifyInjectionInTranscript(
      resolveTranscriptPath(cid, brainRoot),
      { marker: "[Soul.md", minStepIndex: cached ? Number(prev.injectedStep) || 0 : 0 }
    );
    if (cached) {
      if (check?.compactDetected) recoveredFrom = "compact";
      else if (check?.status === "missing") recoveredFrom = "missing_delivery";
      else return { shouldInject: false, alreadyInjected: true, binding, fp };
    }
    patchState(cid, {
      fp, injectedStep: Math.max(0, check?.maxStep ?? 0), at: nowMs, lastInteractionAt: nowMs
    }, statePath);
  }
  return { shouldInject: true, binding, fp, text, ...(recoveredFrom && { recoveredFrom }) };
}

export function evaluateReunionWhisper(input = {}, cfg = {}, { statePath = OVERRIDE_STATE_PATH, nowMs = Date.now() } = {}) {
  const cid = String(input.conversationId || input.conversation_id || "").trim();
  if (!cid) return "";
  const prevLastAt = loadWsOverrideState(statePath)[cid]?.lastInteractionAt;
  const whisper = buildTemporalWhisper(prevLastAt, {
    nowMs, enabled: cfg.reunionWhisper?.enabled !== false, gapMinutes: cfg.reunionWhisper?.gapMinutes ?? 240
  });
  if (!Number.isFinite(prevLastAt) || nowMs - prevLastAt > 60000) {
    patchState(cid, { lastInteractionAt: nowMs }, statePath);
  }
  return whisper;
}

export function evaluateSessionStart(input = {}, options = {}) {
  const { store, statePath = OVERRIDE_STATE_PATH, nowMs = Date.now() } = options;
  const s = store || new SoulStore();
  const cfg = s.getConfig();
  // 覆写注入也会更新时间戳，须先计算重逢间隔。
  const whisper = evaluateReunionWhisper(input, cfg, { statePath, nowMs });
  const wsRes = evaluateWorkspaceOverrideSession(input, { ...options, store: s, nowMs });
  const activeCard = wsRes.binding.card;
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
      markWarmthInjected(cid, wfp, statePath, nowMs);
    }
  }

  const parts = [];
  if (wsRes.shouldInject && wsRes.text) parts.push(wsRes.text);
  if (warmthText) parts.push(warmthText);
  if (whisper) parts.push(whisper);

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
