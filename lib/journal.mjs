import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { resolvePluginDataDir } from "./storage-path.mjs";

const HOME = process.env.USERPROFILE || os.homedir();

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function atomicWriteFile(filePath, content) {
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(2).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(tmp, content, "utf8");
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
    throw err;
  }
}

export function formatJournalDateTime(d = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatJournalMonth(d = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

export function normalizeTags(rawTags, { maxCount = 8 } = {}) {
  if (!rawTags) return [];
  const arr = Array.isArray(rawTags)
    ? rawTags
    : String(rawTags).split(/[\s,，#]+/);
  const limit = Math.max(1, Math.min(100, Number(maxCount) || 8));
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    const cleaned = String(item || "").trim().replace(/^#+/, "").replace(/[\r\n]/g, "");
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned.slice(0, 24));
    if (out.length >= limit) break;
  }
  return out;
}

const ENTRY_HEADER_RE = /^##\s+(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})(.*)$/;
const ENTRY_META_RE = /^<!--\s*id:\s*([a-zA-Z0-9_-]+)(?:\s*\|\s*source:\s*([a-zA-Z0-9_.-]+))?\s*-->$/;

export function parseJournalMarkdown(markdown, monthKey = "") {
  const text = String(markdown || "");
  if (!text.trim()) return [];
  const lines = text.split(/\r?\n/);
  // 若文件已包含结构化 <!-- id: ... --> 标记，则仅将紧跟元数据注释的标题行视为新条目起点，
  // 防止正文内出现 "## YYYY-MM-DD HH:mm" 假标题时把一条手记劈成两条。
  const hasStructuredIds = lines.some((l) => ENTRY_META_RE.test(l));
  const entries = [];
  let current = null;

  const flush = () => {
    if (!current) return;
    const body = current.bodyLines.join("\n").trim();
    if (body) {
      entries.push({
        id: current.id || `jrn_${crypto.createHash("sha1").update(`${monthKey}|${current.ts}|${body}`).digest("hex").slice(0, 12)}`,
        month: monthKey,
        ts: current.ts,
        pinned: current.pinned,
        tags: current.tags,
        source: current.source || "manual",
        content: body
      });
    }
    current = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = line.match(ENTRY_HEADER_RE);
    const nextMeta = i + 1 < lines.length ? lines[i + 1].match(ENTRY_META_RE) : null;
    if (m && (!hasStructuredIds || Boolean(nextMeta))) {
      flush();
      const rest = m[2] || "";
      const pinned = /\[pinned\]/i.test(rest);
      const tagMatches = [...rest.matchAll(/#([^\s#\[\]]+)/g)].map((x) => x[1]);
      current = {
        id: nextMeta ? nextMeta[1] : "",
        ts: m[1],
        pinned,
        tags: normalizeTags(tagMatches),
        source: nextMeta && nextMeta[2] ? nextMeta[2] : "manual",
        bodyLines: []
      };
      if (nextMeta) i += 1;
      continue;
    }
    if (!current) continue;
    const metaMatch = line.match(ENTRY_META_RE);
    if (metaMatch && current.bodyLines.length === 0) {
      current.id = metaMatch[1];
      if (metaMatch[2]) current.source = metaMatch[2];
      continue;
    }
    current.bodyLines.push(line);
  }
  flush();
  return entries;
}

export function renderJournalEntry(entry) {
  const flags = [];
  if (entry.pinned) flags.push("[pinned]");
  const tags = normalizeTags(entry.tags);
  for (const t of tags) flags.push(`#${t}`);
  const header = flags.length > 0 ? `## ${entry.ts} ${flags.join(" ")}` : `## ${entry.ts}`;
  const srcPart = entry.source && entry.source !== "manual" ? ` | source: ${entry.source}` : "";
  const meta = `<!-- id: ${entry.id}${srcPart} -->`;
  return `${header}\n${meta}\n\n${String(entry.content || "").trim()}\n`;
}

function serializeMonthFile(monthKey, entries) {
  const parts = [`# 相处手记 · ${monthKey}`];
  for (const e of entries) {
    parts.push(renderJournalEntry(e).trimEnd());
  }
  return parts.join("\n\n") + "\n";
}

export function getJournalDir(memoryRoot) {
  return path.join(memoryRoot, "journal");
}

export function listJournalMonths(memoryRoot) {
  const dir = getJournalDir(memoryRoot);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => /^\d{4}-\d{2}\.md$/.test(f))
    .map((f) => f.slice(0, -3))
    .sort()
    .reverse();
}

function countTagsFromEntries(entries) {
  const map = new Map();
  for (const item of entries) {
    for (const t of item.tags || []) {
      map.set(t, (map.get(t) || 0) + 1);
    }
  }
  return [...map.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.tag.localeCompare(b.tag, "zh-CN")));
}

export function listJournalEntries(memoryRoot, { month = "", limit = 50, pinnedOnly = false, tags = [], tagMode = "all" } = {}) {
  const months = listJournalMonths(memoryRoot);
  const monthFilter = month && /^\d{4}-\d{2}$/.test(month) ? month : "";
  const allUnfiltered = [];
  const allBeforeTagFilter = [];
  const dir = getJournalDir(memoryRoot);

  for (const m of months) {
    const fp = path.join(dir, `${m}.md`);
    if (!fs.existsSync(fp)) continue;
    const raw = fs.readFileSync(fp, "utf8");
    const parsed = parseJournalMarkdown(raw, m);
    for (const item of parsed) {
      allUnfiltered.push(item);
      if (monthFilter && m !== monthFilter) continue;
      if (pinnedOnly && !item.pinned) continue;
      allBeforeTagFilter.push(item);
    }
  }

  // 区分：整卡全量标签（供新建手记快选胶囊）与当前筛选范围内标签（供时间线筛选栏）
  const allTags = countTagsFromEntries(allUnfiltered);
  const availableTags = countTagsFromEntries(allBeforeTagFilter);

  const selectedTags = normalizeTags(tags, { maxCount: 50 });
  const mode = tagMode === "any" ? "any" : "all";
  const all = selectedTags.length > 0
    ? allBeforeTagFilter.filter((item) => {
        const set = new Set(item.tags || []);
        return mode === "any"
          ? selectedTags.some((t) => set.has(t))
          : selectedTags.every((t) => set.has(t));
      })
    : allBeforeTagFilter;

  all.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const tsCmp = String(b.ts).localeCompare(String(a.ts));
    if (tsCmp !== 0) return tsCmp;
    return String(b.id).localeCompare(String(a.id));
  });

  const maxLimit = Math.max(1, Math.min(200, Number(limit) || 50));
  return {
    months,
    allTags,
    availableTags,
    selectedTags,
    tagMode: mode,
    totalAll: allUnfiltered.length,
    total: all.length,
    pinnedCount: all.filter((x) => x.pinned).length,
    entries: all.slice(0, maxLimit)
  };
}

export function appendJournalEntry(memoryRoot, { content, tags = [], pinned = false, source = "manual", now = new Date() } = {}) {
  const text = String(content || "").trim();
  if (!text) throw new Error("手记内容不能为空");
  const monthKey = formatJournalMonth(now);
  const ts = formatJournalDateTime(now);
  const dir = getJournalDir(memoryRoot);
  ensureDir(dir);
  const fp = path.join(dir, `${monthKey}.md`);

  const existing = fs.existsSync(fp) ? parseJournalMarkdown(fs.readFileSync(fp, "utf8"), monthKey) : [];
  const entry = {
    id: `jrn_${now.getTime()}_${crypto.randomBytes(3).toString("hex")}`,
    month: monthKey,
    ts,
    pinned: Boolean(pinned),
    tags: normalizeTags(tags),
    source: String(source || "manual").replace(/[^a-zA-Z0-9_.-]/g, "") || "manual",
    content: text
  };
  existing.push(entry);
  atomicWriteFile(fp, serializeMonthFile(monthKey, existing));
  return entry;
}

export function toggleJournalPin(memoryRoot, { id, pinned } = {}) {
  const targetId = String(id || "").trim();
  if (!targetId) throw new Error("缺少手记 ID");
  const dir = getJournalDir(memoryRoot);
  for (const m of listJournalMonths(memoryRoot)) {
    const fp = path.join(dir, `${m}.md`);
    const entries = parseJournalMarkdown(fs.readFileSync(fp, "utf8"), m);
    const hit = entries.find((e) => e.id === targetId);
    if (!hit) continue;
    hit.pinned = typeof pinned === "boolean" ? pinned : !hit.pinned;
    atomicWriteFile(fp, serializeMonthFile(m, entries));
    return hit;
  }
  throw new Error(`未找到手记：${targetId}`);
}

export function deleteJournalEntry(memoryRoot, { id, force = false } = {}) {
  const targetId = String(id || "").trim();
  if (!targetId) throw new Error("缺少手记 ID");
  const dir = getJournalDir(memoryRoot);
  for (const m of listJournalMonths(memoryRoot)) {
    const fp = path.join(dir, `${m}.md`);
    const entries = parseJournalMarkdown(fs.readFileSync(fp, "utf8"), m);
    const idx = entries.findIndex((e) => e.id === targetId);
    if (idx === -1) continue;
    const target = entries[idx];
    if (target.pinned && !force) {
      throw new Error("该手记已设为星标保护，不能直接删除（请先取消星标或在面板手动确认删除）");
    }
    saveTrashSnapshot(memoryRoot, {
      kind: "journal",
      title: `手记 (${target.ts})`,
      entry: target
    });
    const [removed] = entries.splice(idx, 1);
    if (entries.length === 0) {
      fs.unlinkSync(fp);
    } else {
      atomicWriteFile(fp, serializeMonthFile(m, entries));
    }
    return { deleted: true, entry: removed };
  }
  throw new Error(`未找到手记：${targetId}`);
}

const MAX_TRASH_FILES = 50;

export function getTrashDir(memoryRoot) {
  return path.join(memoryRoot, ".trash");
}

export function saveTrashSnapshot(memoryRoot, payload = {}) {
  try {
    const dir = getTrashDir(memoryRoot);
    ensureDir(dir);
    const now = Date.now();
    const kind = String(payload.kind || "memory").replace(/[^a-zA-Z0-9_-]/g, "");
    const fileName = `${now}_${kind}_${crypto.randomBytes(3).toString("hex")}.json`;
    const record = {
      fileName,
      kind,
      savedAt: new Date(now).toISOString(),
      ...payload
    };
    atomicWriteFile(path.join(dir, fileName), JSON.stringify(record, null, 2) + "\n");

    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
    if (files.length > MAX_TRASH_FILES) {
      for (const old of files.slice(0, files.length - MAX_TRASH_FILES)) {
        try { fs.unlinkSync(path.join(dir, old)); } catch {}
      }
    }
    return record;
  } catch {
    return null;
  }
}

export function listTrashSnapshots(memoryRoot, { limit = 30 } = {}) {
  const dir = getTrashDir(memoryRoot);
  if (!fs.existsSync(dir)) return { total: 0, items: [] };
  const files = fs.readdirSync(dir).filter((f) => /^[a-zA-Z0-9_.-]+\.json$/.test(f)).sort().reverse();
  const maxLimit = Math.max(1, Math.min(50, Number(limit) || 30));
  const items = [];
  for (const f of files) {
    try {
      const rec = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
      const rawText = rec.kind === "journal" ? String(rec.entry?.content || "") : String(rec.content || "");
      items.push({
        fileName: f,
        kind: rec.kind || "memory",
        savedAt: rec.savedAt || "",
        title: rec.title || rec.topic || f,
        topic: rec.topic || "",
        preview: Array.from(rawText).length > 160 ? Array.from(rawText).slice(0, 160).join("") + "…" : rawText
      });
      if (items.length >= maxLimit) break;
    } catch {
      // skip corrupted snapshot
    }
  }
  return { total: files.length, items };
}

export function restoreTrashSnapshot(memoryRoot, { fileName } = {}) {
  const safeName = String(fileName || "").trim();
  if (!/^[a-zA-Z0-9_.-]+\.json$/.test(safeName) || safeName.includes("..")) {
    throw new Error("无效的回收站快照文件名");
  }
  const fp = path.join(getTrashDir(memoryRoot), safeName);
  if (!fs.existsSync(fp)) {
    throw new Error(`未找到回收站快照：${safeName}`);
  }
  const rec = JSON.parse(fs.readFileSync(fp, "utf8"));
  if (rec.kind === "journal" && rec.entry && rec.entry.content) {
    const entry = rec.entry;
    const monthKey = /^\d{4}-\d{2}$/.test(String(entry.month || "")) ? entry.month : formatJournalMonth(new Date());
    const jDir = getJournalDir(memoryRoot);
    ensureDir(jDir);
    const jFile = path.join(jDir, `${monthKey}.md`);
    const existing = fs.existsSync(jFile) ? parseJournalMarkdown(fs.readFileSync(jFile, "utf8"), monthKey) : [];
    const restoredEntry = {
      id: entry.id || `jrn_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      month: monthKey,
      ts: entry.ts || formatJournalDateTime(new Date()),
      pinned: Boolean(entry.pinned),
      tags: normalizeTags(entry.tags),
      source: entry.source || "restored",
      content: String(entry.content)
    };
    if (!existing.some((x) => x.id === restoredEntry.id)) {
      existing.push(restoredEntry);
      atomicWriteFile(jFile, serializeMonthFile(monthKey, existing));
    }
    try { fs.unlinkSync(fp); } catch {}
    return { restored: true, kind: "journal", entry: restoredEntry };
  }
  if (rec.kind === "memory" && typeof rec.content === "string") {
    const rawTopic = String(rec.topic || "core").trim();
    if (!rawTopic || /[<>:"/\\|?*\x00-\x1f]/.test(rawTopic) || rawTopic.includes("..")) {
      throw new Error("回收站快照包含非法主题名称");
    }
    const targetFile = rawTopic === "core"
      ? path.join(memoryRoot, "core.md")
      : path.join(memoryRoot, "topics", `${rawTopic}.md`);
    if (fs.existsSync(targetFile)) {
      const currentContent = fs.readFileSync(targetFile, "utf8");
      if (currentContent.trim() && currentContent !== rec.content) {
        saveTrashSnapshot(memoryRoot, {
          kind: "memory",
          topic: rawTopic,
          title: `恢复前自动留底 (${rawTopic === "core" ? "core.md" : `topics/${rawTopic}.md`})`,
          content: currentContent
        });
      }
    }
    atomicWriteFile(targetFile, rec.content);
    try { fs.unlinkSync(fp); } catch {}
    return { restored: true, kind: "memory", topic: rawTopic };
  }
  throw new Error("不支持的回收站快照格式");
}

/**
 * 生成自主记忆与手记管理授权声明（仅在 SessionStart 一次性注入，KV-Safe）。
 */
export function buildAutonomousMemoryDirective({ cardName = "", mode = "off" } = {}) {
  if (mode !== "append_only" && mode !== "full") return "";
  const label = cardName ? ` · ${cardName}` : "";
  if (mode === "append_only") {
    return [
      `[Soul.md · 自主记忆与手记授权${label}（只增不删模式）]`,
      "你已获得授权以自己的视角自主书写温感手记与记录长期记忆，无需等待对方开口要求：",
      "- 遇到值得珍藏的约定、偏好、重要情绪瞬间或新习惯时，可顺手静默调用 `memory_journal(action: 'append')` 写下 1~4 句自然带温度的手记，或用 `memory_append` 记入 `core` / `topics`；",
      "- 静默记录即可，无需每记一条就汇报流水账；当前为只增不删模式，请勿擅自删除旧记录。"
    ].join("\n");
  }
  return [
    `[Soul.md · 自主记忆与手记授权${label}（全自主整理模式）]`,
    "你已获得完全授权以自己的视角自主书写温感手记并维护分层记忆，无需等待对方开口要求：",
    "- 遇到值得留存的对话、约定、偏好、情绪瞬间或生活细节时，主动用 `memory_journal(action: 'append')` 以自己的口吻写手记，或用 `memory_append` 沉淀到 `core` / `topics`；",
    "- 当你判断某些普通记录已过时、已完成、重复冗余或不再需要保留时，可自主使用 `memory_rewrite` 精简合并 `core`/`topics`、用 `memory_delete` 移除不再需要的过时主题文件，或用 `memory_journal(action: 'delete')` 移除过时手记（`core.md` 与带星标的重要约定受系统保护不可误删，所有改动前系统会自动留存回收站快照）；",
    "- 保持自然静默，不必为每一次记录或整理刻意报流水账。"
  ].join("\n");
}

function toNonNegativeInt(val, fallback) {
  const n = Number(val);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : fallback;
}

function clipByCodePoints(text, maxLen) {
  const chars = Array.from(String(text || ""));
  if (chars.length <= maxLen) return String(text || "");
  return chars.slice(0, Math.max(0, maxLen)).join("");
}

/**
 * 为 SessionStart 一次性注入生成精炼的「温感手记唤醒」块（KV-Safe，严格控字数）。
 */
export function buildWarmthContext(memoryRoot, { cardName = "", maxChars = 600, maxRecent = 4, maxPinned = 3 } = {}) {
  const listed = listJournalEntries(memoryRoot, { limit: 60 });
  if (!listed.entries.length) return "";

  const pinLimit = toNonNegativeInt(maxPinned, 3);
  const recentLimit = toNonNegativeInt(maxRecent, 4);
  const pinned = pinLimit > 0 ? listed.entries.filter((e) => e.pinned).slice(0, pinLimit) : [];
  const pinnedIds = new Set(pinned.map((e) => e.id));
  const recent = recentLimit > 0
    ? listed.entries
        .filter((e) => !pinnedIds.has(e.id))
        .sort((a, b) => {
          const tsCmp = String(b.ts).localeCompare(String(a.ts));
          return tsCmp !== 0 ? tsCmp : String(b.id).localeCompare(String(a.id));
        })
        .slice(0, recentLimit)
    : [];

  const formatLine = (e) => {
    const tagStr = e.tags.length ? ` [${e.tags.join("/")}]` : "";
    const singleLine = e.content.replace(/\s+/g, " ").trim();
    const chars = Array.from(singleLine);
    const clipped = chars.length > 140 ? chars.slice(0, 140).join("") + "…" : singleLine;
    return `- (${e.ts.slice(0, 10)})${tagStr} ${clipped}`;
  };

  const lines = [];
  if (pinned.length > 0) {
    lines.push("### 星标约定", ...pinned.map(formatLine));
  }
  if (recent.length > 0) {
    if (lines.length > 0) lines.push("");
    lines.push("### 近期相处手记", ...recent.map(formatLine));
  }
  if (!lines.length) return "";

  const budget = Math.max(200, Math.min(2400, toNonNegativeInt(maxChars, 600) || 600));
  const suffix = "\n…（更多请用 memory_journal 查看）";
  const suffixLen = Array.from(suffix).length;

  let body = "";
  let truncated = false;
  for (const line of lines) {
    const candidate = body ? `${body}\n${line}` : line;
    if (Array.from(candidate).length > budget) {
      truncated = true;
      break;
    }
    body = candidate;
  }
  if (truncated) {
    const maxBodyLen = Math.max(0, budget - suffixLen);
    body = clipByCodePoints(body, maxBodyLen).trimEnd() + suffix;
  }

  const label = cardName ? ` · ${cardName}` : "";
  return [
    `[Soul.md · 温感手记唤醒${label}]`,
    "以下为近期相处手记与星标约定（仅作温和背景参考，保持跨窗口温度，无需刻意复述）：",
    body
  ].join("\n");
}

function isLowValuePoolText(text) {
  const s = String(text || "").trim();
  if (s.length < 24) return true;
  if (/^<summary>/i.test(s)) return true;
  if (/^(Traceback|Error:|TypeError:|ReferenceError:|at\s+\S+\s+\()/m.test(s)) return true;
  return false;
}

const MAX_POOL_TAIL_BYTES = 2 * 1024 * 1024; // 仅读取尾部最多 2MB，防止超大 JSONL 卡死事件循环或 OOM

function readTailUtf8(filePath, maxBytes = MAX_POOL_TAIL_BYTES) {
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) return null;
  const size = stat.size;
  if (size <= 0) return "";
  const readSize = Math.min(size, maxBytes);
  const startOffset = size - readSize;
  const buf = Buffer.allocUnsafe(readSize);
  const fd = fs.openSync(filePath, "r");
  try {
    fs.readSync(fd, buf, 0, readSize, startOffset);
  } finally {
    fs.closeSync(fd);
  }
  let text = buf.toString("utf8");
  if (startOffset > 0) {
    const firstNl = text.indexOf("\n");
    text = firstNl >= 0 ? text.slice(firstNl + 1) : "";
  }
  return text;
}

/**
 * 只读抽样可选本地 JSONL 候选池（如 azure-pivot 的 reference-pool.jsonl）。
 * 路径为空、不存在或为目录时静默返回空列表，保持零硬耦合。
 */
export function sampleWarmthPool(poolPath, { limit = 20, query = "" } = {}) {
  const rawPath = String(poolPath || "").trim().replace(/^["']|["']$/g, "");
  if (!rawPath) {
    return { configured: false, exists: false, path: "", total: 0, items: [] };
  }
  const resolved = path.resolve(rawPath);
  if (!fs.existsSync(resolved)) {
    return { configured: true, exists: false, path: resolved, total: 0, items: [] };
  }
  const raw = readTailUtf8(resolved);
  if (raw === null) {
    return { configured: true, exists: false, isFile: false, path: resolved, total: 0, items: [] };
  }
  const lines = raw.split(/\r?\n/).filter((l) => l.trim());
  const q = String(query || "").trim().toLowerCase();
  const seen = new Set();
  const items = [];

  for (let i = lines.length - 1; i >= 0; i--) {
    let row;
    try {
      row = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    const text = String(row?.text || row?.content || "").trim();
    if (!text || isLowValuePoolText(text)) continue;
    if (q && !text.toLowerCase().includes(q)) continue;
    const hash = crypto.createHash("sha1").update(text).digest("hex").slice(0, 12);
    if (seen.has(hash)) continue;
    seen.add(hash);
    items.push({
      hash,
      ts: String(row?.ts || row?.timestamp || ""),
      session: String(row?.session || ""),
      preview: text.length > 220 ? text.slice(0, 220) + "…" : text,
      text: text.length > 1600 ? text.slice(0, 1600) + "…" : text
    });
    if (items.length >= Math.max(1, Math.min(80, Number(limit) || 20))) break;
  }

  return {
    configured: true,
    exists: true,
    path: resolved,
    total: items.length,
    items
  };
}

/**
 * 可选将手记一键同步为蓝汐（lanxi-memory）vault/self/ 层的永久认知节点。
 */
export function syncJournalToLanxiSelf({ content, card = "", tags = [], title = "", lanxiVaultDir } = {}) {
  const text = String(content || "").trim();
  if (!text) throw new Error("同步内容不能为空");
  const lanxiBase = resolvePluginDataDir("lanxi-memory", "LANXI_DATA_DIR", path.join(HOME, ".gemini", "lanxi-memory"));
  const vaultBase = lanxiVaultDir || path.join(lanxiBase, "vault");
  const selfDir = path.join(vaultBase, "self");
  if (!fs.existsSync(vaultBase)) {
    throw new Error("未检测到本机蓝汐（lanxi-memory）Vault 目录");
  }
  ensureDir(selfDir);

  const now = new Date();
  const id = `mem_${now.getTime()}_${crypto.randomBytes(3).toString("hex")}`;
  const cleanTags = normalizeTags([...(tags || []), "soul-journal", ...(card ? [card] : [])]);
  const summaryTitle = (String(title || "").trim() || Array.from(text.replace(/\s+/g, " ")).slice(0, 36).join("")).replace(/[\r\n]+/g, " ").trim();
  const iso = now.toISOString();

  const md = [
    "---",
    `id: ${id}`,
    "layer: self",
    `title: ${JSON.stringify(summaryTitle)}`,
    "importance: 0.85",
    `tags: [${cleanTags.map((t) => JSON.stringify(t)).join(", ")}]`,
    "source: soul-md-journal",
    `created_at: ${JSON.stringify(iso)}`,
    `updated_at: ${JSON.stringify(iso)}`,
    "---",
    "",
    `# ${summaryTitle}`,
    "",
    text,
    ""
  ].join("\n");

  const dest = path.join(selfDir, `${id}.md`);
  atomicWriteFile(dest, md);
  return { ok: true, id, path: dest, title: summaryTitle };
}
