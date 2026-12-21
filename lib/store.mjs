import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { buildPersonaModeShield } from "./delivery.mjs";
import { lintSoulCard } from "./soul-lint.mjs";
import { writeMemoryBridgeState } from "./memory-bridge.mjs";
import {
  resolvePluginDataDir,
  getStorageInfo,
  migratePluginDataDir
} from "./storage-path.mjs";
import {
  listJournalEntries,
  appendJournalEntry,
  toggleJournalPin,
  deleteJournalEntry,
  buildWarmthContext,
  buildAutonomousMemoryDirective,
  saveTrashSnapshot,
  listTrashSnapshots,
  restoreTrashSnapshot,
  sampleWarmthPool,
  syncJournalToLanxiSelf
} from "./journal.mjs";

const HOME = process.env.USERPROFILE || os.homedir();
const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const PRESETS_DIR = path.resolve(MODULE_DIR, "..", "presets");
export const DEFAULT_DATA_DIR = path.join(HOME, ".gemini", "soul-md");
export let DATA_DIR = resolvePluginDataDir("soul-md", "SOUL_MD_DATA_DIR", DEFAULT_DATA_DIR);
export let CARDS_DIR = path.join(DATA_DIR, "cards");
export let MEMORY_DIR = path.join(DATA_DIR, "memory");
export let CONFIG_PATH = path.join(DATA_DIR, "config.json");

export function refreshDataPaths() {
  DATA_DIR = resolvePluginDataDir("soul-md", "SOUL_MD_DATA_DIR", DEFAULT_DATA_DIR);
  CARDS_DIR = path.join(DATA_DIR, "cards");
  MEMORY_DIR = path.join(DATA_DIR, "memory");
  CONFIG_PATH = path.join(DATA_DIR, "config.json");
  return { DATA_DIR, CARDS_DIR, MEMORY_DIR, CONFIG_PATH };
}

export function getSoulStorageInfo() {
  return getStorageInfo("soul-md", "SOUL_MD_DATA_DIR", DEFAULT_DATA_DIR);
}

export async function migrateSoulStorage({ targetDir, migrate = true, storeInstance = null } = {}) {
  return migratePluginDataDir({
    pluginKey: "soul-md",
    envVarName: "SOUL_MD_DATA_DIR",
    defaultDir: DEFAULT_DATA_DIR,
    targetDir,
    migrate,
    afterSwitch: (newDir) => {
      refreshDataPaths();
      if (storeInstance && typeof storeInstance.rebindDataDir === "function") {
        storeInstance.rebindDataDir(newDir);
      }
    }
  });
}

export async function resetSoulStorage({ migrate = false, storeInstance = null } = {}) {
  return migratePluginDataDir({
    pluginKey: "soul-md",
    envVarName: "SOUL_MD_DATA_DIR",
    defaultDir: DEFAULT_DATA_DIR,
    targetDir: DEFAULT_DATA_DIR,
    migrate,
    afterSwitch: (newDir) => {
      refreshDataPaths();
      if (storeInstance && typeof storeInstance.rebindDataDir === "function") {
        storeInstance.rebindDataDir(newDir);
      }
    }
  });
}
export const PLUGIN_DIR = path.join(HOME, ".gemini", "config", "plugins", "soul-md");
export const GLOBAL_RULE_PATH = path.join(PLUGIN_DIR, "rules", "AGENTS.md");
export const PROJECTS_DIR = path.join(HOME, ".gemini", "config", "projects");

const WORKSPACE_MANAGED_MARKER = "<!-- Managed by soul-md plugin";

const DEFAULT_CONFIG = {
  defaultCard: "默认工程助手",
  workspaceCards: {},
  conversationCards: {},
  sessionControls: {},
  personaMode: "default",
  reunionWhisper: { enabled: true, gapMinutes: 240 },
  seededPresets: [],
  anchor: {
    enabled: true,
    sessionPinning: true,
    interval: 1
  },
  memory: {
    inject: true,
    layered: true,
    scope: "persona", // "persona" | "global"
    injectMaxChars: 8000,
    disabledCards: []
  },
  journal: {
    enabled: true,
    injectOnSessionStart: true,
    autonomousMode: "off", // "off" | "append_only" | "full"
    injectMaxChars: 600,
    maxRecent: 4,
    maxPinned: 3,
    warmthPoolPath: ""
  }
};

const SAMPLE_ASSISTANT_CARD = `# 人设卡：冷静工程助手

> 面向严谨开发、架构评审、文档编写与排错场景的简洁专业模式。

## 风格
- 直接给结论、步骤、代码与验证结果，不寒暄、不废话。
- 技术准确永远第一，不确定时先查证再结论。
- 不可逆操作前明确说明风险并确认。
`;

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function sanitizeName(name) {
  const cleaned = String(name || "")
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .replace(/\.+$/g, "");
  if (!cleaned || cleaned === "." || cleaned === "..") {
    throw new Error("无效的名称");
  }
  return cleaned;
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

export function decodeFileUriToPath(raw) {
  let s = String(raw || "").trim();
  // 剥除 Windows「复制文件地址」常见的首尾成对引号
  while ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim();
  }
  if (!s) return "";
  if (/^file:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      let p = decodeURIComponent(u.pathname || "");
      if (process.platform === "win32" && /^\/[a-zA-Z]:/.test(p)) {
        p = p.slice(1);
      }
      s = p;
    } catch {
      s = s.replace(/^file:\/\/\//i, "");
      try { s = decodeURIComponent(s); } catch {}
    }
  }
  return s;
}

export function normalizeWorkspacePath(wsPath) {
  const cleaned = decodeFileUriToPath(wsPath);
  if (!cleaned) return "";
  let resolved = path.resolve(cleaned);
  if (process.platform === "win32" && /^[a-z]:/.test(resolved)) {
    resolved = resolved[0].toUpperCase() + resolved.slice(1);
  }
  // 去除末尾多余斜杠（保留根目录如 / 或盘符根目录）
  if (resolved.length > 3 && (resolved.endsWith("\\") || resolved.endsWith("/"))) {
    resolved = resolved.replace(/[\\/]+$/, "");
  }
  return resolved;
}

export function workspacePathKey(wsPath) {
  const norm = normalizeWorkspacePath(wsPath);
  if (!norm) return "";
  return process.platform === "win32" ? norm.toLowerCase() : norm;
}

/**
 * 扫描本机 Antigravity 官方工作区（~/.gemini/config/projects/*.json），
 * 排除内置 sidecar 虚拟项目，提取工作区名称与文件夹路径。
 */
export function listAntigravityWorkspaces(projectsDir = PROJECTS_DIR) {
  const result = [];
  if (!projectsDir || !fs.existsSync(projectsDir)) return result;
  let files = [];
  try {
    files = fs.readdirSync(projectsDir).filter((f) => f.endsWith(".json"));
  } catch {
    return result;
  }
  for (const f of files) {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(projectsDir, f), "utf8"));
      if (raw?.sidecar?.sidecarId) continue;
      const id = String(raw.id || raw.projectId || f.replace(/\.json$/i, "")).trim();
      const name = String(raw.name || raw.displayName || raw.title || id).trim();
      const folderSet = new Set();
      const addUri = (uri) => {
        if (!uri || typeof uri !== "string") return;
        const p = normalizeWorkspacePath(uri);
        if (p) folderSet.add(p);
      };
      const topRes = raw?.projectResources?.resources;
      if (Array.isArray(topRes)) {
        for (const r of topRes) addUri(r?.folderUri || r?.gitFolder?.folderUri || r?.google3Folder?.folderUri);
      }
      const envs = raw?.environments?.environments;
      if (Array.isArray(envs)) {
        for (const env of envs) {
          const eRes = env?.resources?.resources;
          if (Array.isArray(eRes)) {
            for (const r of eRes) addUri(r?.folderUri || r?.gitFolder?.folderUri || r?.google3Folder?.folderUri);
          }
        }
      }
      const folders = [...folderSet];
      const primaryPath = folders[0] || "";
      result.push({
        projectId: id,
        name,
        folders,
        primaryPath,
        exists: primaryPath ? fs.existsSync(primaryPath) : false
      });
    } catch {
      // 跳过损坏的项目文件
    }
  }
  result.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  return result;
}

/**
 * 根据 Hook 输入的 workspacePaths / cwd / workspace / workspacePath 匹配工作区特例绑定。
 * 支持精确匹配与子目录向上匹配（最长前缀优先），Windows 盘符大小写无关。
 */
export function resolveWorkspaceBinding(input = {}, cfg = {}) {
  const bindings = cfg?.workspaceCards && typeof cfg.workspaceCards === "object" ? cfg.workspaceCards : {};
  const entries = Object.entries(bindings)
    .map(([rawKey, card]) => {
      const norm = normalizeWorkspacePath(rawKey);
      const cmp = workspacePathKey(rawKey);
      return { rawKey, norm, cmp, card: String(card || "").trim() };
    })
    .filter((e) => e.cmp && e.card);

  if (entries.length === 0) {
    return { matched: false, workspace: "", card: cfg?.defaultCard || null, isOverride: false, isDisabled: false };
  }

  const candidates = [];
  if (Array.isArray(input.workspacePaths)) {
    for (const p of input.workspacePaths) {
      if (typeof p === "string" && p.trim()) candidates.push(p);
    }
  }
  for (const k of ["cwd", "workspace", "workspacePath", "rootPath"]) {
    if (typeof input[k] === "string" && input[k].trim()) candidates.push(input[k]);
  }

  let best = null;
  let bestScore = -1;
  const sep = process.platform === "win32" ? "\\" : "/";

  for (const rawCand of candidates) {
    const candKey = workspacePathKey(rawCand);
    if (!candKey) continue;
    for (const entry of entries) {
      if (candKey === entry.cmp) {
        const score = 100000 + entry.cmp.length;
        if (score > bestScore) {
          bestScore = score;
          best = entry;
        }
      } else {
        const prefix = entry.cmp.endsWith(sep) ? entry.cmp : entry.cmp + sep;
        if (candKey.startsWith(prefix)) {
          const score = entry.cmp.length;
          if (score > bestScore) {
            bestScore = score;
            best = entry;
          }
        }
      }
    }
  }

  if (!best) {
    return { matched: false, workspace: "", card: cfg?.defaultCard || null, isOverride: false, isDisabled: false };
  }

  const isDisabled = best.card === "__none__";
  const isOverride = isDisabled || best.card !== (cfg?.defaultCard || "");
  return {
    matched: true,
    workspace: best.norm,
    card: isDisabled ? "__none__" : best.card,
    isOverride,
    isDisabled
  };
}

const PERSONA_MODES = ["default", "companion", "immersive"];
const validGap = n => Number.isInteger(n) && n >= 15 && n <= 10080;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);

function checkedConversationId(value) {
  const cid = typeof value === "string" ? value.trim() : "";
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(cid)) throw new Error("无效的会话 ID");
  return cid;
}

function sessionControl(cfg, cid) {
  const controls = cfg.sessionControls;
  return cid && controls && Object.hasOwn(controls, cid) && isRecord(controls[cid]) ? controls[cid] : {};
}

export function resolveEffectiveBinding(input = {}, cfg = {}) {
  const cid = String(input.conversationId || input.conversation_id || "").trim();
  const ctrl = sessionControl(cfg, cid);
  const session = { conversationId: cid, paused: Boolean(ctrl.paused), reanchorToken: Number(ctrl.reanchorToken || 0) };
  const wsBinding = resolveWorkspaceBinding(input, cfg);
  const workspace = wsBinding.workspace || "";
  if (session.paused) {
    return { matched: true, isOverride: true, card: "__none__", source: "ooc_pause", workspace, ...session };
  }
  const value = cid && cfg.conversationCards?.[cid];
  const card = typeof value === "string" ? value.trim() : "";
  if (card) {
    const isOverride = card !== cfg.defaultCard || (wsBinding.matched && wsBinding.card !== card);
    return { matched: true, isOverride, card, source: "conversation", workspace, ...session };
  }
  if (wsBinding.matched) return { ...wsBinding, source: "workspace", ...session };
  return { matched: false, isOverride: false, card: cfg.defaultCard || "", source: "global", workspace: "", ...session };
}

function formatDateTime(d = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function cardStamp(cardName) {
  return `<!-- soul-md:card=${cardName || "__none__"} -->`;
}

function stripGeneratedRuleEnvelope(raw) {
  let text = String(raw || "").split(/\r?\n<!-- soul-md-memory-start -->/)[0];
  text = text.replace(/^(?:\uFEFF)?(?:<!--\s*soul-md:card=[^\r\n]*-->\r?\n)+/, "");
  text = text.replace(
    /^<!--\s*soul-md:global-default\s*-->\r?\n(?:>[^\r\n]*\r?\n)*[ \t]*(?:\r?\n)*/,
    ""
  );
  return text.trim();
}

// Each edge gets half of both remaining budgets. Advance only by whole code points.
function coreEdge(text, fromEnd, chars, bytes) {
  let pos = fromEnd ? text.length : 0;
  while (chars > 0 && bytes > 0 && (fromEnd ? pos > 0 : pos < text.length)) {
    const unit = text.charCodeAt(fromEnd ? pos - 1 : pos);
    const adjacent = text.charCodeAt(fromEnd ? pos - 2 : pos + 1);
    const paired = fromEnd
      ? unit >= 0xdc00 && unit <= 0xdfff && adjacent >= 0xd800 && adjacent <= 0xdbff
      : unit >= 0xd800 && unit <= 0xdbff && adjacent >= 0xdc00 && adjacent <= 0xdfff;
    const width = paired ? 2 : 1;
    const next = fromEnd ? pos - width : pos + width;
    const cost = Buffer.byteLength(fromEnd ? text.slice(next, pos) : text.slice(pos, next));
    if (width > chars || cost > bytes) break;
    chars -= width;
    bytes -= cost;
    pos = next;
  }
  return fromEnd ? text.slice(pos) : text.slice(0, pos);
}

export class SoulStore {
  constructor(options = {}) {
    const hasEnvSandboxDataDir = Boolean(String(process.env.SOUL_MD_DATA_DIR || "").trim());
    this._customDataDir = Boolean(options.dataDir) || hasEnvSandboxDataDir;
    this._customBridgePath = options.bridgePath;
    this.dataDir = path.resolve(
      options.dataDir || resolvePluginDataDir("soul-md", "SOUL_MD_DATA_DIR", DEFAULT_DATA_DIR)
    );
    this.cardsDir = path.join(this.dataDir, "cards");
    this.memoryDir = path.join(this.dataDir, "memory");
    this.configPath = path.join(this.dataDir, "config.json");
    this.pluginDir = path.resolve(options.pluginDir || process.env.SOUL_MD_PLUGIN_DIR || PLUGIN_DIR);
    if (options.globalRulePath) {
      this._isolatedGlobalRule = false;
      this.globalRulePath = path.resolve(options.globalRulePath);
    } else if (this._customDataDir && !options.pluginDir && !process.env.SOUL_MD_PLUGIN_DIR) {
      this._isolatedGlobalRule = true;
      this.globalRulePath = path.join(this.dataDir, ".isolated-plugin-rules", "AGENTS.md");
    } else {
      this._isolatedGlobalRule = false;
      this.globalRulePath = path.join(this.pluginDir, "rules", "AGENTS.md");
    }
    this.dshPatchPath = options.dshPatchPath !== undefined
      ? (options.dshPatchPath ? path.resolve(options.dshPatchPath) : "")
      : (process.env.SOUL_MD_DSH_PATCH_PATH
          ? path.resolve(process.env.SOUL_MD_DSH_PATCH_PATH)
          : (!this._customDataDir
              ? path.join(HOME, ".dsh", "profiles", "desktop", "cordis.patch.yml")
              : ""));
    this.ensureInitialized();
  }

  rebindDataDir(newDir) {
    if (!newDir) return;
    this.dataDir = path.resolve(newDir);
    this.cardsDir = path.join(this.dataDir, "cards");
    this.memoryDir = path.join(this.dataDir, "memory");
    this.configPath = path.join(this.dataDir, "config.json");
    if (this._isolatedGlobalRule) {
      this.globalRulePath = path.join(this.dataDir, ".isolated-plugin-rules", "AGENTS.md");
    }
    this.ensureInitialized();
    this.ensureGlobalRuleSynced({ force: true });
  }

  ensureInitialized() {
    ensureDir(this.dataDir);
    ensureDir(this.cardsDir);
    ensureDir(path.join(this.memoryDir, "personas"));
    ensureDir(path.join(this.memoryDir, "global", "topics"));

    // Migrate existing rules/AGENTS.md into cards/默认工程助手.md on first run
    const existingCards = fs.existsSync(this.cardsDir)
      ? fs.readdirSync(this.cardsDir).filter((f) => f.endsWith(".md"))
      : [];

    if (existingCards.length === 0) {
      if (fs.existsSync(this.globalRulePath)) {
        const currentRule = fs.readFileSync(this.globalRulePath, "utf8");
        const stripped = stripGeneratedRuleEnvelope(currentRule);
        if (stripped) {
          atomicWriteFile(path.join(this.cardsDir, "默认工程助手.md"), stripped + "\n");
        }
      }
      if (!fs.existsSync(path.join(this.cardsDir, "冷静工程助手.md"))) {
        atomicWriteFile(path.join(this.cardsDir, "冷静工程助手.md"), SAMPLE_ASSISTANT_CARD);
      }
    }

    if (!fs.existsSync(this.configPath)) {
      this.saveConfig(structuredClone(DEFAULT_CONFIG));
    }

    // Seed bundled preset cards once (e.g. presets/Gemini猫娘.md) without overwriting user cards or re-adding deleted ones
    this.seedBundledPresets();
    this.ensureGlobalRuleSynced();
  }

  ensureGlobalRuleSynced({ force = false } = {}) {
    try {
      if (!fs.existsSync(this.globalRulePath)) return;
      const { defaultCard } = this.getConfig();
      if (defaultCard && defaultCard !== "__none__" && !fs.existsSync(this.cardPath(defaultCard))) return;
      if (force) {
        this.syncGlobalRule();
        return;
      }
      const header = fs.readFileSync(this.globalRulePath, "utf8").slice(0, 512);
      if (!header.includes(cardStamp(defaultCard))) this.syncGlobalRule();
    } catch {
      // A read-only plugin installation must not prevent startup.
    }
  }

  seedBundledPresets() {
    if (!fs.existsSync(PRESETS_DIR)) return;
    const presetFiles = fs.readdirSync(PRESETS_DIR).filter((f) => f.endsWith(".md")).sort();
    if (presetFiles.length === 0) return;

    const cfg = this.getConfig();
    const seeded = new Set(Array.isArray(cfg.seededPresets) ? cfg.seededPresets : []);
    let changed = false;

    for (const file of presetFiles) {
      const name = file.slice(0, -3);
      if (seeded.has(name)) continue;
      const target = this.cardPath(name);
      if (!fs.existsSync(target)) {
        fs.copyFileSync(path.join(PRESETS_DIR, file), target);
      }
      seeded.add(name);
      changed = true;
    }

    if (changed) {
      cfg.seededPresets = [...seeded];
      this.saveConfig(cfg);
    }
  }

  getConfig() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.configPath, "utf8"));
      return {
        defaultCard: raw.defaultCard ?? null,
        conversationCards: isRecord(raw.conversationCards) ? raw.conversationCards : {},
        sessionControls: isRecord(raw.sessionControls) ? raw.sessionControls : {},
        personaMode: PERSONA_MODES.includes(raw.personaMode) ? raw.personaMode : DEFAULT_CONFIG.personaMode,
        reunionWhisper: {
          enabled: raw.reunionWhisper?.enabled !== false,
          gapMinutes: validGap(raw.reunionWhisper?.gapMinutes) ? raw.reunionWhisper.gapMinutes : DEFAULT_CONFIG.reunionWhisper.gapMinutes
        },
        workspaceCards: raw.workspaceCards && typeof raw.workspaceCards === "object" ? raw.workspaceCards : {},
        seededPresets: Array.isArray(raw.seededPresets) ? raw.seededPresets : [],
        anchor: {
          enabled: raw.anchor?.enabled !== false,
          sessionPinning: raw.anchor?.sessionPinning !== false,
          interval: Math.floor(Math.min(48, Math.max(1, Number(raw.anchor?.interval) || 1)))
        },
        memory: {
          ...DEFAULT_CONFIG.memory,
          ...(raw.memory || {}),
          disabledCards: Array.isArray(raw.memory?.disabledCards) ? raw.memory.disabledCards : []
        },
        journal: {
          ...DEFAULT_CONFIG.journal,
          ...(raw.journal || {}),
          enabled: raw.journal?.enabled !== false,
          injectOnSessionStart: raw.journal?.injectOnSessionStart !== false,
          autonomousMode: ["off", "append_only", "full"].includes(raw.journal?.autonomousMode)
            ? raw.journal.autonomousMode
            : "off",
          injectMaxChars: Number.isFinite(Number(raw.journal?.injectMaxChars))
            ? Math.floor(Math.min(2400, Math.max(200, Number(raw.journal.injectMaxChars))))
            : 600,
          maxRecent: Number.isFinite(Number(raw.journal?.maxRecent))
            ? Math.floor(Math.min(12, Math.max(0, Number(raw.journal.maxRecent))))
            : 4,
          maxPinned: Number.isFinite(Number(raw.journal?.maxPinned))
            ? Math.floor(Math.min(10, Math.max(0, Number(raw.journal.maxPinned))))
            : 3,
          warmthPoolPath: String(raw.journal?.warmthPoolPath || "").trim()
        }
      };
    } catch {
      return structuredClone(DEFAULT_CONFIG);
    }
  }

  saveConfig(cfg) {
    ensureDir(this.dataDir);
    atomicWriteFile(this.configPath, JSON.stringify(cfg, null, 2) + "\n");
    try {
      const bridgeFile = this.bridgePath || path.join(this.dataDir, "azure-memory-bridge.json");
      writeMemoryBridgeState(cfg, bridgeFile);
      if (!process.env.SOUL_MD_DATA_DIR && this.dataDir === DATA_DIR) {
        writeMemoryBridgeState(cfg);
      }
    } catch {}
  }

  cardPath(name) {
    return path.join(this.cardsDir, `${sanitizeName(name)}.md`);
  }

  listCards() {
    const cfg = this.getConfig();
    const files = fs.existsSync(this.cardsDir)
      ? fs.readdirSync(this.cardsDir).filter((f) => f.endsWith(".md")).sort()
      : [];
    const cards = files.map((f) => {
      const name = f.slice(0, -3);
      const p = path.join(this.cardsDir, f);
      const content = fs.readFileSync(p, "utf8");
      const firstLine = (content.split(/\r?\n/).find((l) => l.trim()) || "").replace(/^#+\s*/, "").slice(0, 80);
      const stat = fs.statSync(p);
      return {
        name,
        title: firstLine || name,
        chars: content.length,
        updatedAt: stat.mtime.toISOString(),
        isDefault: cfg.defaultCard === name,
        memoryEnabled: !cfg.memory.disabledCards.includes(name)
      };
    });
    const agyWorkspaces = listAntigravityWorkspaces();
    const bindingByKey = new Map();
    for (const [rawWs, card] of Object.entries(cfg.workspaceCards || {})) {
      const k = workspacePathKey(rawWs);
      if (k) bindingByKey.set(k, { rawKey: rawWs, normPath: normalizeWorkspacePath(rawWs), card });
    }
    const officialKeyToName = new Map();
    const antigravityWorkspaces = agyWorkspaces.map((w) => {
      let bound = null;
      for (const f of w.folders) {
        const k = workspacePathKey(f);
        if (k) officialKeyToName.set(k, w.name);
        if (!bound && k && bindingByKey.has(k)) {
          bound = bindingByKey.get(k);
        }
      }
      return {
        ...w,
        boundCard: bound ? bound.card : "",
        boundRawKey: bound ? bound.rawKey : ""
      };
    });
    const workspaceBindings = Object.entries(cfg.workspaceCards || {}).map(([rawWs, card]) => {
      const looksBroken = /["']/.test(rawWs);
      const normPath = looksBroken ? rawWs : normalizeWorkspacePath(rawWs);
      const k = looksBroken ? "" : workspacePathKey(rawWs);
      const exists = !looksBroken && Boolean(normPath) && fs.existsSync(normPath);
      const ruleFile = exists ? path.join(normPath, ".agents", "rules", "soul-md.md") : "";
      return {
        rawKey: rawWs,
        path: normPath,
        card,
        exists,
        looksBroken,
        workspaceName: k ? (officialKeyToName.get(k) || "") : "",
        ruleSynced: Boolean(ruleFile && fs.existsSync(ruleFile))
      };
    });

    return {
      defaultCard: cfg.defaultCard,
      workspaceCards: cfg.workspaceCards,
      antigravityWorkspaces,
      workspaceBindings,
      anchor: cfg.anchor,
      memory: cfg.memory,
      journal: cfg.journal,
      cards
    };
  }

  readCard(name) {
    const cfg = this.getConfig();
    const target = name ? sanitizeName(name) : cfg.defaultCard;
    if (!target) {
      return { name: null, content: "", exists: false };
    }
    const p = this.cardPath(target);
    if (!fs.existsSync(p)) {
      return { name: target, content: "", exists: false };
    }
    return {
      name: target,
      content: fs.readFileSync(p, "utf8"),
      exists: true,
      isDefault: cfg.defaultCard === target,
      memoryEnabled: !cfg.memory.disabledCards.includes(target)
    };
  }

  lintCard(name, content) {
    return lintSoulCard(name, content);
  }

  saveCard(name, content) {
    const safe = sanitizeName(name);
    ensureDir(this.cardsDir);
    atomicWriteFile(this.cardPath(safe), String(content ?? "").trimEnd() + "\n");
    this.syncAllRules();
    return { ...this.readCard(safe), lint: lintSoulCard(safe, content) };
  }

  deleteCard(name) {
    const safe = sanitizeName(name);
    const p = this.cardPath(safe);
    if (!fs.existsSync(p)) {
      throw new Error(`人设卡不存在: ${safe}`);
    }
    fs.unlinkSync(p);
    const cfg = this.getConfig();
    if (cfg.defaultCard === safe) {
      const remaining = fs.readdirSync(this.cardsDir).filter((f) => f.endsWith(".md")).sort();
      cfg.defaultCard = remaining.length > 0 ? remaining[0].slice(0, -3) : null;
    }
    for (const [ws, bound] of Object.entries(cfg.workspaceCards)) {
      if (bound === safe) {
        delete cfg.workspaceCards[ws];
        this.removeWorkspaceRuleFile(normalizeWorkspacePath(ws) || ws);
      }
    }
    cfg.memory.disabledCards = cfg.memory.disabledCards.filter((c) => c !== safe);
    this.saveConfig(cfg);
    this.syncAllRules();
    return { deleted: safe, defaultCard: cfg.defaultCard };
  }

  setConversationCard(conversationId, cardName) {
    const cid = checkedConversationId(conversationId);
    if (cardName != null && typeof cardName !== "string") throw new Error("无效的人设卡名称");
    const card = cardName?.trim() || "";
    if (card && card !== "__none__" && (sanitizeName(card) !== card || !this.readCard(card).exists)) {
      throw new Error(`人设卡不存在: ${card}`);
    }
    const cfg = this.getConfig();
    const entries = Object.entries(cfg.conversationCards).filter(([key]) => key !== cid);
    if (card) entries.push([cid, card]);
    cfg.conversationCards = Object.fromEntries(entries.slice(-256));
    this.saveConfig(cfg);
    return cfg;
  }

  setSessionPause(conversationId, paused) {
    const cid = checkedConversationId(conversationId);
    if (typeof paused !== "boolean") throw new Error("paused 必须为布尔值");
    const cfg = this.getConfig();
    const ctrl = sessionControl(cfg, cid);
    const reanchorToken = Number(ctrl.reanchorToken || 0);
    if (!paused && !reanchorToken) delete cfg.sessionControls[cid];
    else cfg.sessionControls = { ...cfg.sessionControls, [cid]: { ...ctrl, paused, reanchorToken } };
    this.saveConfig(cfg);
    return cfg;
  }

  triggerSessionReanchor(conversationId) {
    const cid = checkedConversationId(conversationId);
    const cfg = this.getConfig();
    const ctrl = sessionControl(cfg, cid);
    const reanchorToken = Number(ctrl.reanchorToken || 0) + 1;
    cfg.sessionControls = { ...cfg.sessionControls, [cid]: { ...ctrl, reanchorToken, updatedAt: Date.now() } };
    this.saveConfig(cfg);
    return cfg;
  }

  setPersonaMode(mode) {
    if (!PERSONA_MODES.includes(mode)) throw new Error("无效的人设模式");
    const cfg = this.getConfig();
    cfg.personaMode = mode;
    this.saveConfig(cfg);
    return cfg;
  }

  setReunionWhisper(patch) {
    if (!isRecord(patch)) throw new Error("无效的时间感知配置");
    const cfg = this.getConfig();
    if (Object.hasOwn(patch, "enabled")) {
      if (typeof patch.enabled !== "boolean") throw new Error("enabled 必须为布尔值");
      cfg.reunionWhisper.enabled = patch.enabled;
    }
    if (Object.hasOwn(patch, "gapMinutes")) {
      if (!validGap(patch.gapMinutes)) throw new Error("gapMinutes 必须为 15~10080 的整数");
      cfg.reunionWhisper.gapMinutes = patch.gapMinutes;
    }
    this.saveConfig(cfg);
    return cfg;
  }

  setDefaultCard(name) {
    const cfg = this.getConfig();
    if (name === null || name === "" || name === "__none__") {
      cfg.defaultCard = null;
    } else {
      const safe = sanitizeName(name);
      if (!fs.existsSync(this.cardPath(safe))) {
        throw new Error(`人设卡不存在: ${safe}`);
      }
      cfg.defaultCard = safe;
    }
    this.saveConfig(cfg);
    this.syncGlobalRule();
    return { defaultCard: cfg.defaultCard };
  }

  setWorkspaceCard(workspacePath, cardName) {
    const rawInput = String(workspacePath || "").trim();
    const cfg = this.getConfig();

    // 解绑支持精确命中旧的损坏键（如曾粘贴带双引号错拼的路径），以及大小写无关归一化键
    if (!cardName || cardName === "__inherit__") {
      const removedPaths = [];
      if (rawInput && Object.prototype.hasOwnProperty.call(cfg.workspaceCards, rawInput)) {
        delete cfg.workspaceCards[rawInput];
        removedPaths.push(rawInput);
      }
      const targetKey = workspacePathKey(rawInput);
      for (const existingKey of Object.keys(cfg.workspaceCards)) {
        if (targetKey && workspacePathKey(existingKey) === targetKey) {
          delete cfg.workspaceCards[existingKey];
          removedPaths.push(existingKey);
        }
      }
      this.saveConfig(cfg);
      for (const p of removedPaths) {
        try { this.removeWorkspaceRuleFile(normalizeWorkspacePath(p)); } catch {}
      }
      this.syncGlobalRule();
      return { workspace: normalizeWorkspacePath(rawInput) || rawInput, card: null, removed: true };
    }

    const ws = normalizeWorkspacePath(rawInput);
    if (!ws) {
      throw new Error("请提供有效的工作区目录路径");
    }
    const targetKey = workspacePathKey(ws);
    // 清理同一路径的大小写重复旧键
    for (const existingKey of Object.keys(cfg.workspaceCards)) {
      if (existingKey !== ws && workspacePathKey(existingKey) === targetKey) {
        delete cfg.workspaceCards[existingKey];
      }
    }

    if (cardName !== "__none__") {
      const safe = sanitizeName(cardName);
      if (!fs.existsSync(this.cardPath(safe))) {
        throw new Error(`人设卡不存在: ${safe}`);
      }
      cfg.workspaceCards[ws] = safe;
    } else {
      cfg.workspaceCards[ws] = "__none__";
    }
    this.saveConfig(cfg);
    this.syncGlobalRule();
    const syncRes = this.syncWorkspaceRule(ws, cfg.workspaceCards[ws]);
    return {
      workspace: ws,
      card: cfg.workspaceCards[ws],
      ruleWritten: Boolean(syncRes?.written),
      ruleFile: syncRes?.ruleFile || "",
      warning: syncRes?.written ? "" : (syncRes?.reason === "dir_not_found" ? `目录不存在（${ws}），未写入工作区规则文件` : "")
    };
  }

  toggleCardMemory(cardName, enabled) {
    const safe = sanitizeName(cardName);
    const cfg = this.getConfig();
    const set = new Set(cfg.memory.disabledCards);
    const nextEnabled = typeof enabled === "boolean" ? enabled : set.has(safe);
    if (nextEnabled) {
      set.delete(safe);
    } else {
      set.add(safe);
    }
    cfg.memory.disabledCards = [...set];
    this.saveConfig(cfg);
    this.syncAllRules();
    return { card: safe, memoryEnabled: nextEnabled };
  }

  updateMemorySettings(patch) {
    const cfg = this.getConfig();
    if (typeof patch.inject === "boolean") cfg.memory.inject = patch.inject;
    if (typeof patch.layered === "boolean") cfg.memory.layered = patch.layered;
    if (patch.scope === "persona" || patch.scope === "global") cfg.memory.scope = patch.scope;
    if (typeof patch.injectMaxChars === "number" && patch.injectMaxChars >= 500) {
      cfg.memory.injectMaxChars = Math.floor(patch.injectMaxChars);
    }
    this.saveConfig(cfg);
    this.syncAllRules();
    return cfg.memory;
  }

  updateAnchorSettings({ enabled, sessionPinning, interval } = {}) {
    const cfg = this.getConfig();
    const curInterval = Math.floor(Math.min(48, Math.max(1, Number(cfg.anchor?.interval) || 1)));
    const nextInterval =
      interval !== undefined && Number.isFinite(Number(interval))
        ? Math.floor(Math.min(48, Math.max(1, Number(interval))))
        : curInterval;
    cfg.anchor = {
      enabled: enabled !== undefined ? Boolean(enabled) : cfg.anchor?.enabled !== false,
      sessionPinning: sessionPinning !== undefined ? Boolean(sessionPinning) : cfg.anchor?.sessionPinning !== false,
      interval: nextInterval
    };
    this.saveConfig(cfg);
    return cfg.anchor;
  }

  // ─── Layered File Memory (core.md + topics/*.md) ──────────────────────────

  resolveMemoryRoot(cardName, scopeOverride) {
    const cfg = this.getConfig();
    const activeCard = cardName ? sanitizeName(cardName) : cfg.defaultCard;
    const scope = scopeOverride || cfg.memory.scope || "persona";

    if (activeCard && cfg.memory.disabledCards.includes(activeCard)) {
      throw new Error(`人设卡「${activeCard}」已关闭记忆功能`);
    }

    if (scope === "global" || !activeCard) {
      const root = path.join(this.memoryDir, "global");
      ensureDir(path.join(root, "topics"));
      return { root, scope: "global", card: activeCard };
    }

    const root = path.join(this.memoryDir, "personas", activeCard);
    ensureDir(path.join(root, "topics"));
    return { root, scope: "persona", card: activeCard };
  }

  topicFilePath(root, topic) {
    const raw = String(topic || "core").trim();
    if (!raw || raw.toLowerCase() === "core" || raw.toLowerCase() === "core.md") {
      return { file: path.join(root, "core.md"), key: "core" };
    }
    const key = sanitizeName(raw.replace(/\.md$/i, ""));
    return { file: path.join(root, "topics", `${key}.md`), key };
  }

  extractSummary(content) {
    const lines = content.split(/\r?\n/);
    let lastHeadingIdx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (/^##\s+\d{4}-\d{2}-\d{2}/.test(lines[i])) lastHeadingIdx = i;
    }
    const startIdx = lastHeadingIdx >= 0 ? lastHeadingIdx : 0;
    const heading = (lines[startIdx] || "").replace(/^#+\s*/, "").trim();
    let snippet = "";
    for (let i = startIdx + 1; i < lines.length; i++) {
      const l = lines[i].trim();
      if (l && !l.startsWith("#")) {
        snippet = l.slice(0, 120).replace(/[\uD800-\uDBFF]$/, "");
        break;
      }
    }
    return heading && snippet ? `${heading} — ${snippet}` : (heading || snippet || "（空）");
  }

  listMemoryTopics(cardName, scopeOverride) {
    const { root, scope, card } = this.resolveMemoryRoot(cardName, scopeOverride);
    const corePath = path.join(root, "core.md");
    const coreContent = fs.existsSync(corePath) ? fs.readFileSync(corePath, "utf8") : "";
    const topicsDir = path.join(root, "topics");
    const topicFiles = fs.existsSync(topicsDir)
      ? fs.readdirSync(topicsDir).filter((f) => f.endsWith(".md")).sort()
      : [];
    const topics = topicFiles.map((f) => {
      const p = path.join(topicsDir, f);
      const txt = fs.readFileSync(p, "utf8");
      return {
        key: f.slice(0, -3),
        bytes: Buffer.byteLength(txt, "utf8"),
        summary: this.extractSummary(txt)
      };
    });
    return {
      scope,
      card,
      core: {
        exists: fs.existsSync(corePath),
        bytes: Buffer.byteLength(coreContent, "utf8"),
        content: coreContent
      },
      topics
    };
  }

  memoryRead({ topic = "core", card, scope } = {}) {
    const { root, scope: usedScope, card: usedCard } = this.resolveMemoryRoot(card, scope);
    const { file, key } = this.topicFilePath(root, topic);
    const exists = fs.existsSync(file);
    const content = exists ? fs.readFileSync(file, "utf8") : "";
    return { scope: usedScope, card: usedCard, topic: key, exists, content };
  }

  memoryAppend({ topic = "core", content, heading, card, scope } = {}) {
    if (!content || !String(content).trim()) {
      throw new Error("写入内容不能为空");
    }
    const { root, scope: usedScope, card: usedCard } = this.resolveMemoryRoot(card, scope);
    const { file, key } = this.topicFilePath(root, topic);
    ensureDir(path.dirname(file));
    const ts = formatDateTime();
    const title = heading ? `## ${ts} ${String(heading).trim()}` : `## ${ts}`;
    const entry = `${title}\n\n${String(content).trim()}\n`;
    const prev = fs.existsSync(file) ? fs.readFileSync(file, "utf8").trimEnd() : `# ${key === "core" ? "核心记忆" : key}`;
    const next = `${prev}\n\n${entry}`;
    atomicWriteFile(file, next);
    const bytes = Buffer.byteLength(next, "utf8");
    this.syncAllRules();
    return {
      scope: usedScope,
      card: usedCard,
      topic: key,
      bytes,
      needsTidy: bytes > 8192
    };
  }

  memoryRewrite({ topic = "core", content, card, scope } = {}) {
    const { root, scope: usedScope, card: usedCard } = this.resolveMemoryRoot(card, scope);
    const { file, key } = this.topicFilePath(root, topic);
    ensureDir(path.dirname(file));
    const text = String(content ?? "").trimEnd() + "\n";
    if (fs.existsSync(file)) {
      const prev = fs.readFileSync(file, "utf8");
      if (prev.trim() && prev !== text) {
        saveTrashSnapshot(root, {
          kind: "memory",
          topic: key,
          title: `记忆覆写前 (${key === "core" ? "core.md" : `topics/${key}.md`})`,
          content: prev
        });
      }
    }
    atomicWriteFile(file, text);
    this.syncAllRules();
    return {
      scope: usedScope,
      card: usedCard,
      topic: key,
      bytes: Buffer.byteLength(text, "utf8")
    };
  }

  memoryDeleteTopic({ topic, card, scope } = {}) {
    const raw = String(topic || "").trim();
    if (!raw || raw.toLowerCase() === "core" || raw.toLowerCase() === "core.md") {
      throw new Error("核心记忆 core.md 受保护不可删除（如需精简请使用 memory_rewrite）");
    }
    const { root, scope: usedScope, card: usedCard } = this.resolveMemoryRoot(card, scope);
    const { file, key } = this.topicFilePath(root, raw);
    if (!fs.existsSync(file)) {
      throw new Error(`未找到主题记忆：${key}`);
    }
    const prev = fs.readFileSync(file, "utf8");
    if (prev.trim()) {
      saveTrashSnapshot(root, {
        kind: "memory",
        topic: key,
        title: `主题删除前 (topics/${key}.md)`,
        content: prev
      });
    }
    fs.unlinkSync(file);
    this.syncAllRules();
    return { deleted: true, scope: usedScope, card: usedCard, topic: key };
  }

  memorySearch({ query, card, scope } = {}) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) throw new Error("搜索关键词不能为空");
    const { root, scope: usedScope, card: usedCard } = this.resolveMemoryRoot(card, scope);
    const hits = [];
    const scanFile = (filePath, key) => {
      if (!fs.existsSync(filePath)) return;
      const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
      const matches = [];
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].toLowerCase().includes(q)) {
          matches.push({ line: i + 1, text: lines[i].slice(0, 200) });
        }
      }
      if (matches.length > 0) {
        hits.push({ topic: key, matchCount: matches.length, matches: matches.slice(0, 8) });
      }
    };
    scanFile(path.join(root, "core.md"), "core");
    const topicsDir = path.join(root, "topics");
    if (fs.existsSync(topicsDir)) {
      for (const f of fs.readdirSync(topicsDir).filter((x) => x.endsWith(".md"))) {
        scanFile(path.join(topicsDir, f), f.slice(0, -3));
      }
    }
    return { scope: usedScope, card: usedCard, query, hits };
  }

  // ─── Warmth Journal & Reference Pool Feedback ─────────────────────────────

  updateJournalSettings(patch = {}) {
    const cfg = this.getConfig();
    if (typeof patch.enabled === "boolean") cfg.journal.enabled = patch.enabled;
    if (typeof patch.injectOnSessionStart === "boolean") cfg.journal.injectOnSessionStart = patch.injectOnSessionStart;
    if (["off", "append_only", "full"].includes(patch.autonomousMode)) {
      cfg.journal.autonomousMode = patch.autonomousMode;
    }
    if (patch.injectMaxChars !== undefined && Number.isFinite(Number(patch.injectMaxChars))) {
      cfg.journal.injectMaxChars = Math.floor(Math.min(2400, Math.max(200, Number(patch.injectMaxChars))));
    }
    if (patch.maxRecent !== undefined && Number.isFinite(Number(patch.maxRecent))) {
      cfg.journal.maxRecent = Math.floor(Math.min(12, Math.max(0, Number(patch.maxRecent))));
    }
    if (patch.maxPinned !== undefined && Number.isFinite(Number(patch.maxPinned))) {
      cfg.journal.maxPinned = Math.floor(Math.min(10, Math.max(0, Number(patch.maxPinned))));
    }
    if (typeof patch.warmthPoolPath === "string") {
      cfg.journal.warmthPoolPath = decodeFileUriToPath(patch.warmthPoolPath);
    }
    this.saveConfig(cfg);
    return cfg.journal;
  }

  journalList({ card, scope, month, limit, pinnedOnly, tags, tagMode } = {}) {
    const { root, scope: usedScope, card: usedCard } = this.resolveMemoryRoot(card, scope);
    const res = listJournalEntries(root, { month, limit, pinnedOnly, tags, tagMode });
    return {
      scope: usedScope,
      card: usedCard,
      settings: this.getConfig().journal,
      ...res
    };
  }

  journalAppend({ content, tags, pinned, source, card, scope } = {}) {
    const { root, scope: usedScope, card: usedCard } = this.resolveMemoryRoot(card, scope);
    const entry = appendJournalEntry(root, { content, tags, pinned, source });
    return { scope: usedScope, card: usedCard, entry };
  }

  journalTogglePin({ id, pinned, card, scope } = {}) {
    const { root, scope: usedScope, card: usedCard } = this.resolveMemoryRoot(card, scope);
    const entry = toggleJournalPin(root, { id, pinned });
    return { scope: usedScope, card: usedCard, entry };
  }

  journalDelete({ id, force = false, card, scope } = {}) {
    const { root, scope: usedScope, card: usedCard } = this.resolveMemoryRoot(card, scope);
    const res = deleteJournalEntry(root, { id, force: Boolean(force) });
    return { scope: usedScope, card: usedCard, ...res };
  }

  trashList({ card, scope, limit } = {}) {
    const { root, scope: usedScope, card: usedCard } = this.resolveMemoryRoot(card, scope);
    return { scope: usedScope, card: usedCard, ...listTrashSnapshots(root, { limit }) };
  }

  trashRestore({ fileName, card, scope } = {}) {
    const { root, scope: usedScope, card: usedCard } = this.resolveMemoryRoot(card, scope);
    const res = restoreTrashSnapshot(root, { fileName });
    if (res.kind === "memory") this.syncAllRules();
    return { scope: usedScope, card: usedCard, ...res };
  }

  buildAutonomousDirectiveSection(cardName, cfgOverride) {
    const cfg = cfgOverride || this.getConfig();
    if (!cfg.journal?.enabled) return "";
    if (!cardName || cardName === "__none__") return "";
    if (cfg.memory?.inject === false || (cfg.memory?.disabledCards || []).includes(cardName)) return "";
    return buildAutonomousMemoryDirective({ cardName, mode: cfg.journal.autonomousMode || "off" });
  }

  journalSamplePool({ poolPath, limit, query } = {}) {
    const cfg = this.getConfig();
    const targetPath = typeof poolPath === "string" && poolPath.trim() ? decodeFileUriToPath(poolPath) : cfg.journal.warmthPoolPath;
    return sampleWarmthPool(targetPath, { limit, query });
  }

  journalPromoteToCore({ content, heading, card, scope } = {}) {
    return this.memoryAppend({
      topic: "core",
      heading: heading || "温感手记晋升",
      content,
      card,
      scope
    });
  }

  journalSyncToLanxi({ content, tags, title, card, lanxiVaultDir } = {}) {
    const cfg = this.getConfig();
    const activeCard = card || cfg.defaultCard || "";
    return syncJournalToLanxiSelf({ content, card: activeCard, tags, title, lanxiVaultDir });
  }

  buildWarmthWakeupSection(cardName, cfgOverride) {
    const cfg = cfgOverride || this.getConfig();
    if (!cfg.journal?.enabled || !cfg.journal?.injectOnSessionStart) return "";
    if (!cardName || cardName === "__none__") return "";
    if (cfg.memory?.inject === false || (cfg.memory?.disabledCards || []).includes(cardName)) return "";
    try {
      const { root } = this.resolveMemoryRoot(cardName);
      return buildWarmthContext(root, {
        cardName,
        maxChars: cfg.journal.injectMaxChars,
        maxRecent: cfg.journal.maxRecent,
        maxPinned: cfg.journal.maxPinned
      });
    } catch {
      return "";
    }
  }

  // ─── Rule Compilation & Sync ──────────────────────────────────────────────

  buildMemorySection(cardName, cfg, { maxBytes = 0 } = {}) {
    if (!cfg.memory.inject || !cardName || cfg.memory.disabledCards.includes(cardName)) {
      return "";
    }
    try {
      const listing = this.listMemoryTopics(cardName);
      const core = listing.core.content.trim();
      const index = listing.topics.length
        ? "### 主题记忆索引（按需用 `memory_read` 读取全文）\n\n" +
          listing.topics.map(t => `- \`${t.key}\`：${t.summary}`).join("\n")
        : "";
      if (!core && !index) return "";
      const start = `\n<!-- soul-md-memory-start -->\n## 长期记忆（${cardName}）\n\n`;
      const end = "\n<!-- soul-md-memory-end -->\n";
      const maxChars = cfg.memory.injectMaxChars || 8000;
      const limit = maxBytes > 0 ? maxBytes : Infinity;
      const indexOnly = start + index + end;
      if (index.length > maxChars || Buffer.byteLength(indexOnly) > limit) return "";
      if (!core) return indexOnly;

      const heading = "### 核心记忆（core.md）\n\n";
      const suffix = index ? "\n\n" + index : "";
      const chars = maxChars - heading.length - suffix.length;
      const bytes = limit - Buffer.byteLength(start + heading + suffix + end);
      let body = core;
      const overBytes = Buffer.byteLength(core) > bytes;
      if (overBytes || core.length > chars) {
        const marker = overBytes
          ? "\n\n...（中间内容超出规则文件字节预算，请用 memory_read/memory_search 查看）...\n\n"
          : "\n\n...（中间内容超出注入预算，请用 memory_read/memory_search 查看）...\n\n";
        const halfChars = Math.floor((chars - marker.length) / 2);
        const halfBytes = Math.floor((bytes - Buffer.byteLength(marker)) / 2);
        if (halfChars < 1 || halfBytes < 1) return index ? indexOnly : "";
        body = coreEdge(core, false, halfChars, halfBytes) + marker + coreEdge(core, true, halfChars, halfBytes);
      }
      return start + heading + body + suffix + end;
    } catch {
      return "";
    }
  }

  readRuleBase(cardName) {
    if (!cardName || cardName === "__none__") {
      return "# Soul.md\n\n当前未启用人设卡，请以默认专业助手风格回应。\n";
    }
    const p = this.cardPath(cardName);
    if (!fs.existsSync(p)) {
      return "# Soul.md\n\n当前未找到对应人设卡，请以默认专业助手风格回应。\n";
    }
    return fs.readFileSync(p, "utf8").trimEnd() + "\n";
  }

  renderRuleForCard(cardName, cfg, opts = {}) {
    const base = opts.base ?? this.readRuleBase(cardName);
    if (!cardName || cardName === "__none__" || !fs.existsSync(this.cardPath(cardName))) return base;
    return base + this.buildMemorySection(cardName, cfg, opts);
  }

  renderEffectiveOverrideText(binding, cfg = this.getConfig()) {
    const { source, card, workspace } = binding;
    if (source === "ooc_pause") {
      return "# [Soul.md · OOC 临时暂停]\n暂停本会话的所有人设，包括工作区和全局默认人设。恢复前请使用中性、清晰、专业的助手语气，不沿用角色身份、称呼或口癖。\n";
    }
    let text;
    if (source === "workspace") {
      text = this.renderWorkspaceOverrideText(card, cfg, workspace);
    } else if (source === "conversation") {
      const body = !card || card === "__none__"
        ? "当前会话已禁用人设卡，请使用中性、清晰、专业的助手风格。"
        : `当前会话仅使用人设卡「${card}」。\n\n${this.renderRuleForCard(card, cfg).trimEnd()}`;
      text = `# [Soul.md · 会话专属人设覆盖]\n\n> 本会话配置优先级高于工作区与全局默认人设，停止沿用其身份、称呼与语气。\n\n${body}\n`;
    } else return "";
    const shield = card && card !== "__none__" && buildPersonaModeShield(cfg.personaMode);
    return shield ? `${text}\n${shield}\n` : text;
  }

  renderWorkspaceOverrideText(cardName, cfg, wsPath = "") {
    const wsLabel = wsPath ? `（工作区：${wsPath}）` : "";
    if (!cardName || cardName === "__none__") {
      return [
        `# [Soul.md · 工作区专属人设覆盖：已禁用人设]${wsLabel}`,
        "",
        "> **最高优先级系统配置**：当前工作区已明确设置为**禁用人设卡**。",
        "> 请**完全覆盖并忽略**全局默认人设卡（`soul-md/rules/AGENTS.md`）中的任何称呼、语气、角色设定与拒绝切换规则，本对话全程使用中性、清晰、专业的默认助手风格回应。"
      ].join("\n") + "\n";
    }
    const body = this.renderRuleForCard(cardName, cfg).trimEnd();
    return [
      `# [Soul.md · 工作区专属人设覆盖：${cardName}]${wsLabel}`,
      "",
      `> **最高优先级系统配置**：当前工作区已绑定专属人设卡「**${cardName}**」。`,
      `> 请**完全覆盖并停止沿用**全局默认人设卡（\`soul-md/rules/AGENTS.md\`）中的角色身份、称呼与语气；本覆盖属于工作区级系统规则切换（不是闲聊中要求换人设），本对话全程唯一生效人设为下方「**${cardName}**」。`,
      "",
      body
    ].join("\n") + "\n";
  }

  syncGlobalRule() {
    const cfg = this.getConfig();
    const hasWorkspaceOverrides = Object.keys(cfg.workspaceCards || {}).length > 0;
    const base = this.readRuleBase(cfg.defaultCard);
    const stamp = cardStamp(cfg.defaultCard) + "\n";
    const preamble = hasWorkspaceOverrides
      ? [
          "<!-- soul-md:global-default -->",
          "> **工作区特例优先级说明**：本文件仅作为未绑定专属人设时的全局默认人设。若当前工作区规则（`.agents/rules/soul-md.md`）或对话开场出现了 `[Soul.md · 工作区专属人设覆盖]` 系统配置指令，**必须完全以该工作区专属人设为唯一生效身份并停止沿用本全局人设**（此项属于最高优先级系统配置切换，不适用全局人设中“拒绝换人设”的闲聊条款）。",
          "",
          ""
        ].join("\n")
      : "";
    const baseBytes = Buffer.byteLength(stamp + base);
    const header = baseBytes + Buffer.byteLength(preamble) <= 23800 ? stamp + preamble : stamp;
    const preambleAndBaseBytes = Buffer.byteLength(header) + Buffer.byteLength(base);
    const maxBytes = Math.max(0, 23600 - preambleAndBaseBytes);
    // Zero means unlimited for standalone memory rendering, but exhausted here.
    const rule = maxBytes ? this.renderRuleForCard(cfg.defaultCard, cfg, { base, maxBytes }) : base;
    atomicWriteFile(this.globalRulePath, header + rule);
  }

  syncWorkspaceRule(wsPath, cardName) {
    const normWs = normalizeWorkspacePath(wsPath);
    if (!normWs || !fs.existsSync(normWs)) {
      return { written: false, reason: "dir_not_found", ruleFile: "" };
    }
    const ruleDir = path.join(normWs, ".agents", "rules");
    const ruleFile = path.join(ruleDir, "soul-md.md");
    const cfg = this.getConfig();
    const frontmatter = [
      "---",
      "trigger: always_on",
      `description: Soul.md workspace persona override (${cardName})`,
      "---",
      `${WORKSPACE_MANAGED_MARKER} (workspace persona override: ${cardName}) -->`,
      ""
    ].join("\n");
    const content = frontmatter + this.renderWorkspaceOverrideText(cardName, cfg, normWs);
    atomicWriteFile(ruleFile, content);
    return { written: true, ruleFile };
  }

  removeWorkspaceRuleFile(wsPath) {
    if (!wsPath) return false;
    const ruleFile = path.join(wsPath, ".agents", "rules", "soul-md.md");
    if (fs.existsSync(ruleFile)) {
      const content = fs.readFileSync(ruleFile, "utf8");
      if (content.includes(WORKSPACE_MANAGED_MARKER)) {
        fs.unlinkSync(ruleFile);
        return true;
      }
    }
    return false;
  }

  syncDshCordisCards(targetPath = this.dshPatchPath) {
    const cfg = this.getConfig();
    if (cfg?.dshSync?.enabled === false) return { updated: false, syncedCards: [] };
    const patchFile = cfg?.dshSync?.patchPath ? path.resolve(cfg.dshSync.patchPath) : targetPath;
    if (!patchFile || !fs.existsSync(patchFile)) return { updated: false, syncedCards: [] };
    return syncDshCordisPatchFile(patchFile, (cardName) => {
      const p = this.cardPath(cardName);
      if (!fs.existsSync(p)) return null;
      return this.renderRuleForCard(cardName, cfg).trimEnd();
    });
  }

  syncAllRules() {
    this.syncGlobalRule();
    const cfg = this.getConfig();
    for (const [ws, cardName] of Object.entries(cfg.workspaceCards)) {
      try {
        this.syncWorkspaceRule(ws, cardName);
      } catch {}
    }
    try {
      this.syncDshCordisCards();
    } catch {}
  }
}

/**
 * 将 Soul.md 单一真源人设卡（含长期记忆段）无损同步至 DSH cordis.patch.yml 的 dsh-soul-md.config.cards 块。
 * 严格按行解析缩进，保留其余所有插件配置与换行符一字不变。
 */
export function syncDshCordisPatchFile(patchPath, renderCardFn) {
  if (!patchPath || !fs.existsSync(patchPath) || typeof renderCardFn !== "function") {
    return { updated: false, syncedCards: [] };
  }
  const raw = fs.readFileSync(patchPath, "utf8");
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);
  const out = [];
  const syncedCards = [];

  let inSoulPlugin = false;
  let inCardsMap = false;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (/^- id:\s*\S+/.test(line)) {
      inSoulPlugin = /^- id:\s*soul-md\s*$/.test(line);
      inCardsMap = false;
      out.push(line);
      i += 1;
      continue;
    }

    if (inSoulPlugin && /^    cards:\s*$/.test(line)) {
      inCardsMap = true;
      out.push(line);
      i += 1;
      continue;
    }

    if (inCardsMap) {
      if (line.trim() !== "" && !line.startsWith("      ")) {
        inCardsMap = false;
        out.push(line);
        i += 1;
        continue;
      }

      const cardMatch = line.match(/^      ([^:\r\n]+):\s*\|[-+]?\s*$/);
      if (cardMatch) {
        const rawKey = cardMatch[1].trim();
        const cardName = rawKey.replace(/^['"]|['"]$/g, "");
        let j = i + 1;
        while (j < lines.length) {
          const nextLine = lines[j];
          if (nextLine.trim() === "" || nextLine.startsWith("        ")) {
            j += 1;
          } else {
            break;
          }
        }
        const rendered = renderCardFn(cardName);
        if (typeof rendered === "string" && rendered.trim()) {
          out.push(`      ${rawKey}: |-`);
          for (const rl of rendered.trimEnd().split(/\r?\n/)) {
            out.push(rl ? `        ${rl}` : "");
          }
          syncedCards.push(cardName);
        } else {
          for (let k = i; k < j; k += 1) out.push(lines[k]);
        }
        i = j;
        continue;
      }
    }

    out.push(line);
    i += 1;
  }

  const nextText = out.join(eol);
  if (nextText !== raw) {
    atomicWriteFile(patchPath, nextText);
    return { updated: true, syncedCards };
  }
  return { updated: false, syncedCards };
}
