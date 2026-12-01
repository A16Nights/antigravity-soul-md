#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SoulStore, CARDS_DIR, resolveWorkspaceBinding } from "../lib/store.mjs";
import { TurnDedupStore, buildFingerprint } from "../lib/turn-dedup.mjs";
import { isExternalModel } from "../lib/external-model-guard.mjs";
import { evaluateWorkspaceOverrideSession } from "./session-start.mjs";
import { matchLorebookEntries } from "../lib/lorebook.mjs";

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      data += chunk;
    });
    process.stdin.on("end", () => resolve(data.trim()));
    process.stdin.on("error", () => resolve(""));
  });
}

export function buildAnchor(cardName, cardContent, coreMemoryContent = "", lorebookContent = "") {
  if (cardName === "__none__") {
    return [
      "[Soul.md 底层身份锚 · 当前工作区已禁用人设]",
      "当前工作区已配置为禁用人设卡，请完全忽略全局默认人设卡中的称呼与语气，使用中性、清晰、专业的默认助手风格回应。"
    ].join("\n");
  }

  const raw = String(cardContent || "");
  const anchorMatch = raw.match(/<!--\s*soul-md-anchor-start\s*-->([\s\S]*?)<!--\s*soul-md-anchor-end\s*-->/i);
  let summary = "";
  if (anchorMatch && anchorMatch[1].trim()) {
    summary = anchorMatch[1].trim().slice(0, 600);
  } else {
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("<!--"));
    summary = lines.slice(0, 8).join("\n").slice(0, 360);
  }

  const sections = [
    `[Soul.md 底层身份锚 · 当前生效人设：${cardName}]`,
    `请严格保持「${cardName}」人设（若与全局默认人设冲突，以当前工作区专属人设为准）：`,
    summary
  ];
  const coreTrimmed = String(coreMemoryContent || "").trim();
  if (coreTrimmed) {
    sections.push(`[核心记忆摘要]\n${coreTrimmed.slice(0, 400)}`);
  }
  const loreTrimmed = String(lorebookContent || "").trim();
  if (loreTrimmed) {
    sections.push(`[动态触发主题记忆]\n${loreTrimmed.slice(0, 1200)}`);
  }
  return sections.join("\n");
}

async function main() {
  const raw = await readStdin();
  let input = {};
  if (raw) {
    try {
      input = JSON.parse(raw);
    } catch {
      // ignore invalid json
    }
  }
  if (!input || typeof input !== "object") {
    input = {};
  }

  const store = new SoulStore();
  const cfg = store.getConfig();
  const parts = [];

  // 1) 工作区特例兜底注入（所有模型含 Antigravity 原生模型生效，每会话/每次切换绑定仅注入一次，不破坏 KV-Cache）
  const wsOverride = evaluateWorkspaceOverrideSession(input, { store });
  if (wsOverride.shouldInject && wsOverride.text) {
    parts.push(wsOverride.text);
  }

  // 2) 外接自定义模型每轮底层身份锚强化（Antigravity 原生模型自动跳过）
  if (cfg.anchor?.enabled !== false && isExternalModel(input)) {
    const binding = resolveWorkspaceBinding(input, cfg);
    const activeCard = binding.matched ? binding.card : cfg.defaultCard;

    if (activeCard) {
      let anchorText = "";
      let safeKey = activeCard;
      if (activeCard === "__none__") {
        anchorText = buildAnchor("__none__", "");
      } else {
        const safeCard = String(activeCard).trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, "");
        if (safeCard && safeCard !== "." && safeCard !== ".." && !safeCard.includes("..")) {
          safeKey = safeCard;
          const cardPath = store.cardPath(safeCard);
          const cardContent = fs.existsSync(cardPath) ? fs.readFileSync(cardPath, "utf8") : "";
          let coreMemory = "";
          if (cfg.memory?.inject !== false && !(cfg.memory?.disabledCards || []).includes(safeCard)) {
            try {
              const coreRes = store.memoryRead({ topic: "core", card: safeCard });
              if (coreRes?.exists && coreRes.content) coreMemory = coreRes.content;
            } catch {}
          }
          let lorebookNote = "";
          if (cfg.memory?.inject !== false && !(cfg.memory?.disabledCards || []).includes(safeCard)) {
            try {
              const listed = store.listMemoryTopics(safeCard);
              const userText = String(input?.lastUserInput || input?.userMessage || "");
              const topicsWithContent = (listed?.topics || []).map((t) => ({
                key: t.key,
                content: store.memoryRead({ topic: t.key, card: safeCard })?.content || ""
              }));
              const hits = matchLorebookEntries(topicsWithContent, userText);
              if (hits.length > 0) {
                lorebookNote = hits.map((h) => `[主题触发:${h.key} (${h.trigger})]\n${h.excerpt}`).join("\n\n");
              }
            } catch {}
          }
          anchorText = buildAnchor(safeCard, cardContent, coreMemory, lorebookNote);
        }
      }

      if (anchorText) {
        const fingerprint = buildFingerprint(safeKey, anchorText);
        let skip = false;
        try {
          const dedup = new TurnDedupStore();
          const decision = dedup.evaluate(input, fingerprint);
          skip = Boolean(decision.skip);
        } catch {
          skip = false;
        }
        if (!skip) {
          parts.push(anchorText);
        }
      }
    }
  }

  if (parts.length === 0) {
    process.stdout.write("{}\n");
    return;
  }

  const output = {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: parts.join("\n\n")
        }
      }
    ]
  };
  process.stdout.write(JSON.stringify(output) + "\n");
}

const isDirectRun =
  Boolean(process.argv[1]) &&
  (process.platform === "win32"
    ? path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()
    : path.resolve(process.argv[1]) === fileURLToPath(import.meta.url));

if (isDirectRun) {
  main().catch(() => {
    process.stdout.write("{}\n");
  });
}
