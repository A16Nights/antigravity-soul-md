import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function resolveTranscriptPath(conversationId, brainRoot = path.join(os.homedir(), ".gemini", "antigravity", "brain")) {
  if (typeof conversationId !== "string" || !/^[A-Za-z0-9_-]{4,128}$/.test(conversationId)) return "";
  return path.join(brainRoot, conversationId, ".system_generated", "logs", "transcript.jsonl");
}

function readTranscript(file) {
  const stat = fs.statSync(file);
  if (!stat.isFile() || !stat.size) return "";
  if (stat.size <= 2 * 1024 * 1024) return fs.readFileSync(file, "utf8");
  const tail = Buffer.alloc(256 * 1024);
  const fd = fs.openSync(file, "r");
  try {
    let offset = 0;
    while (offset < tail.length) {
      const n = fs.readSync(fd, tail, offset, tail.length - offset, stat.size - tail.length + offset);
      if (!n) break;
      offset += n;
    }
    return tail.toString("utf8", 0, offset);
  } finally {
    fs.closeSync(fd);
  }
}

export function verifyInjectionInTranscript(transcriptPath, { marker = "[Soul.md", minStepIndex = 0 } = {}) {
  let maxStep = -1;
  let found = false;
  let compactDetected = false;
  let text;
  try {
    text = readTranscript(transcriptPath);
  } catch {
    return { status: "unknown", maxStep, compactDetected };
  }
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    const raw = entry?.step_index ?? entry?.stepIndex;
    if (typeof raw !== "number" && !(typeof raw === "string" && raw.trim())) continue;
    const step = Number(raw);
    if (!Number.isFinite(step)) continue;
    maxStep = Math.max(maxStep, step);
    if (step < minStepIndex) continue;
    if (step > minStepIndex && (entry.type === "CHECKPOINT" || line.includes("<CONTEXT_SUMMARY>"))) compactDetected = true;
    if (found && compactDetected) continue;
    const entryType = typeof entry.type === "string" ? entry.type.toUpperCase() : "";
    const isSystemLike = !entryType || entryType.includes("SYSTEM") || entryType.includes("HOOK") || typeof entry.system_message === "string";
    const fields = [entry.content, entry.text, entry.system_message];
    if (isSystemLike && fields.some(value => typeof value === "string" && value.includes(marker))) found = true;
    try {
      const serialized = JSON.stringify(entry);
      if (isSystemLike && serialized.includes(marker)) found = true;
      if (step > minStepIndex && serialized.includes("<CONTEXT_SUMMARY>")) compactDetected = true;
    } catch { /* 超深嵌套记录仍保留已解析的步号和直接字段。 */ }
  }
  const status = found ? "found" : maxStep >= 0 && maxStep >= minStepIndex ? "missing" : "unknown";
  return { status, maxStep, compactDetected };
}

export function buildTemporalWhisper(lastAtMs, { nowMs = Date.now(), enabled = true, gapMinutes = 240 } = {}) {
  if (!enabled || !Number.isFinite(lastAtMs) || lastAtMs <= 0 || !Number.isFinite(nowMs)) return "";
  const diffMs = nowMs - lastAtMs;
  if (diffMs < Math.max(15, Number(gapMinutes) || 240) * 60000) return "";
  const now = new Date(nowMs);
  const pad = n => String(n).padStart(2, "0");
  const localTime = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const minutes = diffMs / 60000;
  const gapText = minutes >= 1440 ? `约 ${Math.round(minutes / 1440)} 天`
    : minutes >= 60 ? `约 ${Math.round(minutes / 60)} 小时` : `约 ${Math.round(minutes)} 分钟`;
  return `[Soul.md 时间感知] 当前本地时间 ${localTime}，距离上次在本会话交流已过去${gapText}。`;
}

export function buildPersonaModeShield(personaMode = "default") {
  if (personaMode === "companion") return "[Soul.md · 产物纯净护盾] 日常对话保持自然鲜活的人设语气；源代码、注释、技术文档、Git Commit、Shell 命令与工具参数须保持 100% 干净专业，不带人设口癖。";
  if (personaMode === "immersive") return "[Soul.md · 沉浸陪伴模式] 在整个对话中保持高度一致的人设沉浸感与情绪温度。";
  return "";
}
