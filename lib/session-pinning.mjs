import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DATA_DIR } from "./store.mjs";

const MAX_PIN_FILES = 128;
const SHORT_WINDOW_MS = 20000;

function resolvePinDir(dataDir) {
  return path.join(dataDir || DATA_DIR, "session-pins");
}

function pinFilePath(conversationId, dataDir) {
  const hash = crypto
    .createHash("sha256")
    .update(String(conversationId || ""), "utf8")
    .digest("hex")
    .slice(0, 16);
  return path.join(resolvePinDir(dataDir), `${hash}.json`);
}

function normalizeTurnKey(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean" || typeof value === "object") return null;
  const text = String(value).trim();
  if (!text) return null;
  const num = Number(text);
  return Number.isFinite(num) ? num : text;
}

export function clampSoulAnchorInterval(val, fallback = 1) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.floor(Math.min(48, Math.max(1, n)));
}

function readPinRaw(conversationId, dataDir) {
  const cid = String(conversationId || "").trim();
  if (!cid) return null;
  try {
    const fp = pinFilePath(cid, dataDir);
    if (!fs.existsSync(fp)) return null;
    const parsed = JSON.parse(fs.readFileSync(fp, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    if (String(parsed.conversationId || "") !== cid) return null;
    return parsed;
  } catch {
    return null;
  }
}

function pruneOldPins(dirPath) {
  try {
    if (!fs.existsSync(dirPath)) return;
    const files = fs
      .readdirSync(dirPath)
      .filter((f) => f.endsWith(".json"))
      .map((f) => {
        const full = path.join(dirPath, f);
        try {
          return { full, mtimeMs: fs.statSync(full).mtimeMs };
        } catch {
          return null;
        }
      })
      .filter(Boolean);
    if (files.length <= MAX_PIN_FILES) return;
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const stale of files.slice(MAX_PIN_FILES)) {
      try {
        fs.unlinkSync(stale.full);
      } catch {}
    }
  } catch {
    // fail-open
  }
}

function writePinRaw(conversationId, data, dataDir) {
  const cid = String(conversationId || "").trim();
  if (!cid) return false;
  let tmp = "";
  try {
    const dir = resolvePinDir(dataDir);
    fs.mkdirSync(dir, { recursive: true });
    const fp = pinFilePath(cid, dataDir);
    tmp = `${fp}.${process.pid}.${Date.now()}.${crypto.randomBytes(2).toString("hex")}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
    fs.renameSync(tmp, fp);
    pruneOldPins(dir);
    return true;
  } catch {
    try {
      if (tmp && fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
    return false;
  }
}

function normalizeSnapshot(snap) {
  if (!snap || typeof snap !== "object") return null;
  const cardName = String(snap.cardName || "").trim();
  if (!cardName) return null;
  return {
    cardName,
    cardContent: String(snap.cardContent || ""),
    coreMemory: String(snap.coreMemory || "")
  };
}

export function getSoulSessionPin(conversationId, { dataDir } = {}) {
  return readPinRaw(conversationId, dataDir);
}

export function clearSoulSessionPin(conversationId, { dataDir } = {}) {
  const cid = String(conversationId || "").trim();
  if (!cid) return false;
  try {
    const fp = pinFilePath(cid, dataDir);
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
    return true;
  } catch {
    return false;
  }
}

export function pinSoulSession(
  conversationId,
  snapshot,
  { dataDir, overwrite = false, nowMs, initialTurn = null } = {}
) {
  const cid = String(conversationId || "").trim();
  const snap = normalizeSnapshot(snapshot);
  if (!cid || !snap) return null;

  const existing = readPinRaw(cid, dataDir);
  if (existing && !overwrite) return existing;

  const ts = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const nowIso = new Date(ts).toISOString();
  const initTurnCount = initialTurn ? Math.max(0, Number(initialTurn.turnCount) || 0) : 0;
  const initTurnKey = initialTurn ? normalizeTurnKey(initialTurn.userTurnKey ?? null) : null;
  const initInv = initialTurn ? normalizeTurnKey(initialTurn.invocationNum ?? null) : null;
  const record = {
    conversationId: cid,
    snapshot: snap,
    turnCount: initTurnCount,
    lastTurnKey: initTurnKey,
    lastInvocationNum: initInv,
    lastAnchoredTurn: initTurnCount,
    lastAnchoredInvocationNum: initTurnCount > 0 ? initInv : null,
    pinnedAt: existing?.pinnedAt || nowIso,
    updatedAt: nowIso
  };
  writePinRaw(cid, record, dataDir);
  return record;
}

/**
 * 魂匣会话级快照锁定 + 外接模型阶梯定锚判定器：
 * 1) 开启 sessionPinningEnabled 时：
 *    - 同卡微调（cardName 相同）：老会话沿用首次锁定的 card + coreMemory 快照（保前缀缓存）；
 *    - 显式换卡 / 切到 __none__（cardName 变化）：立即失效旧快照并重钉新卡，防止新旧身份冲突；
 * 2) 同一用户轮次内严格去重（含 userTurnKey / invocationNum 缺省时的 20s 短时间窗去重，并精确比对 lastAnchoredInvocationNum 防跳过步骤重试误注）；
 * 3) 跨轮按 interval（1..48）控制完整身份锚注入步频，间隔期内仅按需透出动态 lorebook 主题记忆。
 */
export function evaluateSteppedSoulAnchor(input = {}, { dataDir } = {}) {
  const cid = String(input.conversationId || "").trim();
  const userTurnKey = normalizeTurnKey(input.userTurnKey ?? null);
  const invocationNum = normalizeTurnKey(input.invocationNum ?? null);
  const interval = clampSoulAnchorInterval(input.interval, 1);
  const sessionPinningEnabled = input.sessionPinningEnabled !== false;
  const shouldRecord = input.record !== false;
  const liveSnap = normalizeSnapshot(input.liveSnapshot);

  if (!cid) {
    if (!liveSnap) {
      return { skipFullAnchor: true, isSameTurn: false, reason: "no_card", effectiveSnapshot: null, turnCount: 0, pinned: false };
    }
    return {
      skipFullAnchor: false,
      isSameTurn: false,
      reason: "no_conversation",
      effectiveSnapshot: liveSnap,
      turnCount: 1,
      pinned: false
    };
  }

  // 当外部停用默认人设（defaultCard=null）或卡片文件被删除导致 liveSnap 为空时，立即清掉旧 pin 避免复活旧人设
  if (!liveSnap) {
    if (shouldRecord) clearSoulSessionPin(cid, { dataDir });
    return { skipFullAnchor: true, isSameTurn: false, reason: "no_card", effectiveSnapshot: null, turnCount: 0, pinned: false };
  }

  let rec = readPinRaw(cid, dataDir);
  const wasExisting = Boolean(rec);
  const pinnedCardName = rec?.snapshot?.cardName || "";
  const explicitCardSwitch = Boolean(
    wasExisting &&
      pinnedCardName &&
      liveSnap.cardName !== pinnedCardName
  );

  // 同卡沿用锁定快照保缓存；显式换卡/切 __none__ 立即切换为 liveSnap 并失效旧快照
  const effectiveSnapshot = explicitCardSwitch
    ? liveSnap
    : sessionPinningEnabled && pinnedCardName
      ? rec.snapshot
      : liveSnap;

  if (!effectiveSnapshot) {
    return { skipFullAnchor: true, isSameTurn: false, reason: "no_card", effectiveSnapshot: null, turnCount: 0, pinned: false };
  }

  const nowMs = Number.isFinite(Number(input.nowMs)) ? Number(input.nowMs) : Date.now();
  const nowIso = new Date(nowMs).toISOString();

  if (!rec || explicitCardSwitch) {
    rec = {
      conversationId: cid,
      snapshot: effectiveSnapshot,
      turnCount: rec ? Number(rec.turnCount) || 0 : 0,
      lastTurnKey: null,
      lastInvocationNum: null,
      lastAnchoredTurn: 0,
      lastAnchoredInvocationNum: null,
      pinnedAt: nowIso,
      updatedAt: nowIso
    };
  }

  const prevTurnKey = normalizeTurnKey(rec.lastTurnKey ?? null);
  const prevInv = normalizeTurnKey(rec.lastInvocationNum ?? null);
  const prevAnchoredInv = normalizeTurnKey(rec.lastAnchoredInvocationNum ?? null);
  const prevUpdatedMs = Date.parse(rec.updatedAt || "") || 0;
  const withinShortWindow = prevUpdatedMs > 0 && nowMs >= prevUpdatedMs && nowMs - prevUpdatedMs < SHORT_WINDOW_MS;

  const isSameTurn =
    !explicitCardSwitch &&
    ((userTurnKey !== null && prevTurnKey !== null && userTurnKey === prevTurnKey) ||
      (userTurnKey === null &&
        withinShortWindow &&
        Number(rec.turnCount) > 0 &&
        ((invocationNum !== null && prevInv !== null && invocationNum > prevInv) ||
          (invocationNum === null && prevInv === null))));

  let nextTurnCount = Number(rec.turnCount) || 0;
  let skipFullAnchor = false;
  let reason = explicitCardSwitch ? "card_switched_reanchor" : "initial_anchor";

  if (isSameTurn) {
    if (
      invocationNum !== null &&
      prevAnchoredInv !== null &&
      invocationNum === prevAnchoredInv &&
      nextTurnCount > 0 &&
      rec.lastAnchoredTurn === nextTurnCount
    ) {
      skipFullAnchor = false;
      reason = "reinject_same_step";
    } else {
      skipFullAnchor = true;
      reason = invocationNum !== null ? "same_turn_followup" : "same_turn_dedup";
    }
  } else {
    nextTurnCount += 1;
    const lastAnchored = Number(rec.lastAnchoredTurn) || 0;
    if (explicitCardSwitch) {
      skipFullAnchor = false;
      reason = "card_switched_reanchor";
    } else if (lastAnchored === 0) {
      skipFullAnchor = false;
      reason = "initial_anchor";
    } else if (nextTurnCount - lastAnchored >= interval) {
      skipFullAnchor = false;
      reason = interval === 1 ? "per_turn_anchor" : "stepped_relay";
    } else {
      skipFullAnchor = true;
      reason = "within_step_interval";
    }
  }

  if (shouldRecord) {
    const nextRec = {
      ...rec,
      snapshot: sessionPinningEnabled ? effectiveSnapshot : liveSnap,
      turnCount: nextTurnCount,
      lastTurnKey: userTurnKey,
      lastInvocationNum: invocationNum,
      lastAnchoredTurn: !skipFullAnchor ? nextTurnCount : Number(rec.lastAnchoredTurn) || 0,
      lastAnchoredInvocationNum: !skipFullAnchor ? invocationNum : prevAnchoredInv,
      updatedAt: nowIso
    };
    writePinRaw(cid, nextRec, dataDir);
  }

  return {
    skipFullAnchor,
    isSameTurn,
    reason,
    effectiveSnapshot,
    turnCount: nextTurnCount,
    pinned: sessionPinningEnabled && wasExisting && !explicitCardSwitch
  };
}
