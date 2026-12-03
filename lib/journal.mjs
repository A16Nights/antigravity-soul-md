import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";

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

export function normalizeTags(rawTags) {
  if (!rawTags) return [];
  const arr = Array.isArray(rawTags)
    ? rawTags
    : String(rawTags).split(/[\s,，#]+/);
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    const cleaned = String(item || "").trim().replace(/^#+/, "").replace(/[\r\n]/g, "");
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned.slice(0, 24));
    if (out.length >= 8) break;
  }
  return out;
}

export function parseJournalMarkdown(markdown, monthKey = "") {
  const text = String(markdown || "");
  if (!text.trim()) return [];
  const lines = text.split(/\r?\n/);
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

  for (const line of lines) {
    const m = line.match(/^##\s+(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})(.*)$/);
    if (m) {
      flush();
      const rest = m[2] || "";
      const pinned = /\[pinned\]/i.test(rest);
      const tagMatches = [...rest.matchAll(/#([^\s#\[\]]+)/g)].map((x) => x[1]);
      current = {
        id: "",
        ts: m[1],
        pinned,
        tags: normalizeTags(tagMatches),
        source: "manual",
        bodyLines: []
      };
      continue;
    }
    if (!current) continue;
    const metaMatch = line.match(/^<!--\s*id:\s*([a-zA-Z0-9_-]+)(?:\s*\|\s*source:\s*([a-zA-Z0-9_.-]+))?\s*-->$/);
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

export function listJournalEntries(memoryRoot, { month = "", limit = 50, pinnedOnly = false } = {}) {
  const months = listJournalMonths(memoryRoot);
  const targetMonths = month && /^\d{4}-\d{2}$/.test(month) ? months.filter((m) => m === month) : months;
  const all = [];
  const dir = getJournalDir(memoryRoot);

  for (const m of targetMonths) {
    const fp = path.join(dir, `${m}.md`);
    if (!fs.existsSync(fp)) continue;
    const raw = fs.readFileSync(fp, "utf8");
    const parsed = parseJournalMarkdown(raw, m);
    for (const item of parsed) {
      if (pinnedOnly && !item.pinned) continue;
      all.push(item);
    }
  }

  all.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return String(b.ts).localeCompare(String(a.ts));
  });

  const maxLimit = Math.max(1, Math.min(200, Number(limit) || 50));
  return {
    months,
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

export function deleteJournalEntry(memoryRoot, { id } = {}) {
  const targetId = String(id || "").trim();
  if (!targetId) throw new Error("缺少手记 ID");
  const dir = getJournalDir(memoryRoot);
  for (const m of listJournalMonths(memoryRoot)) {
    const fp = path.join(dir, `${m}.md`);
    const entries = parseJournalMarkdown(fs.readFileSync(fp, "utf8"), m);
    const idx = entries.findIndex((e) => e.id === targetId);
    if (idx === -1) continue;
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

/**
 * 为 SessionStart 一次性注入生成精炼的「温感手记唤醒」块（KV-Safe，严格控字数）。
 */
export function buildWarmthContext(memoryRoot, { cardName = "", maxChars = 600, maxRecent = 4, maxPinned = 3 } = {}) {
  const listed = listJournalEntries(memoryRoot, { limit: 60 });
  if (!listed.entries.length) return "";

  const pinned = listed.entries.filter((e) => e.pinned).slice(0, Math.max(0, Number(maxPinned) || 3));
  const pinnedIds = new Set(pinned.map((e) => e.id));
  const recent = listed.entries
    .filter((e) => !pinnedIds.has(e.id))
    .sort((a, b) => String(b.ts).localeCompare(String(a.ts)))
    .slice(0, Math.max(0, Number(maxRecent) || 4));

  const formatLine = (e) => {
    const tagStr = e.tags.length ? ` [${e.tags.join("/")}]` : "";
    const singleLine = e.content.replace(/\s+/g, " ").trim();
    const clipped = singleLine.length > 140 ? singleLine.slice(0, 140) + "…" : singleLine;
    return `- (${e.ts.slice(0, 10)})${tagStr} ${clipped}`;
  };

  const blocks = [];
  if (pinned.length > 0) {
    blocks.push("### 星标约定\n" + pinned.map(formatLine).join("\n"));
  }
  if (recent.length > 0) {
    blocks.push("### 近期相处手记\n" + recent.map(formatLine).join("\n"));
  }
  if (!blocks.length) return "";

  const budget = Math.max(200, Math.min(2400, Number(maxChars) || 600));
  let body = blocks.join("\n\n");
  if (body.length > budget) {
    body = body.slice(0, budget - 18).trimEnd() + "\n…（更多请用 memory_journal 查看）";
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

/**
 * 只读抽样可选本地 JSONL 候选池（如 azure-pivot 的 reference-pool.jsonl）。
 * 路径为空或不存在时静默返回空列表，保持零硬耦合。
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
  const raw = fs.readFileSync(resolved, "utf8");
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
  const vaultBase = lanxiVaultDir || path.join(HOME, ".gemini", "lanxi-memory", "vault");
  const selfDir = path.join(vaultBase, "self");
  if (!fs.existsSync(vaultBase)) {
    throw new Error("未检测到本机蓝汐（lanxi-memory）Vault 目录");
  }
  ensureDir(selfDir);

  const now = new Date();
  const id = `mem_${now.getTime()}_${crypto.randomBytes(3).toString("hex")}`;
  const cleanTags = normalizeTags([...(tags || []), "soul-journal", ...(card ? [card] : [])]);
  const summaryTitle = (String(title || "").trim() || text.replace(/\s+/g, " ").slice(0, 36)).replace(/["\r\n]/g, "");
  const iso = now.toISOString();

  const md = [
    "---",
    `id: ${id}`,
    "layer: self",
    `title: "${summaryTitle}"`,
    "importance: 0.85",
    `tags: [${cleanTags.map((t) => `"${t}"`).join(", ")}]`,
    "source: soul-md-journal",
    `created_at: "${iso}"`,
    `updated_at: "${iso}"`,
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
