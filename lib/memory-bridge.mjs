// 苍蓝魂匣 ↔ 蓝汐认知图谱 · 共享状态桥（Wave 3）
// 约定共享状态文件 ~/.gemini/azure-memory-bridge.json，让蓝汐及苍蓝套件实时感知活跃人设与记忆开关态。
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";

export function defaultBridgePath() {
  if (process.env.AZURE_MEMORY_BRIDGE_PATH) {
    return path.resolve(process.env.AZURE_MEMORY_BRIDGE_PATH);
  }
  return path.join(os.homedir(), ".gemini", "azure-memory-bridge.json");
}

export function buildMemoryBridgePayload(cfg = {}) {
  const defaultCard = cfg?.defaultCard || null;
  const disabled = Array.isArray(cfg?.memory?.disabledCards) ? cfg.memory.disabledCards : [];
  const cardMemoryEnabled = Boolean(
    cfg?.memory?.inject !== false &&
    defaultCard &&
    !disabled.includes(defaultCard)
  );
  return {
    version: 1,
    source: "soul-md",
    updatedAt: new Date().toISOString(),
    activeCard: defaultCard,
    cardMemoryEnabled,
    memoryScope: cfg?.memory?.scope || "persona",
    disabledCards: [...disabled],
    workspaceOverrides: cfg?.workspaceCards && typeof cfg.workspaceCards === "object" ? { ...cfg.workspaceCards } : {}
  };
}

export function writeMemoryBridgeState(cfg, bridgePath = defaultBridgePath()) {
  const payload = buildMemoryBridgePayload(cfg);
  const dir = path.dirname(bridgePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = `${bridgePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(2).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + "\n", "utf8");
    fs.renameSync(tmp, bridgePath);
  } catch (err) {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
    throw err;
  }
  return payload;
}

export function readMemoryBridgeState(bridgePath = defaultBridgePath()) {
  try {
    if (!fs.existsSync(bridgePath)) return null;
    const raw = JSON.parse(fs.readFileSync(bridgePath, "utf8"));
    return raw && typeof raw === "object" ? raw : null;
  } catch {
    return null;
  }
}
