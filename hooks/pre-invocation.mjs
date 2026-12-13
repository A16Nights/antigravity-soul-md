#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SoulStore, sanitizeName } from "../lib/store.mjs";
import { isExternalModel } from "../lib/external-model-guard.mjs";
import { evaluateReunionWhisper, evaluateWorkspaceOverrideSession } from "./session-start.mjs";
import { matchLorebookEntries } from "../lib/lorebook.mjs";
import { evaluateSteppedSoulAnchor, pinSoulSession } from "../lib/session-pinning.mjs";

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
    process.stdin.on("data", (chunk) => {
      data += chunk;
    });
    process.stdin.on("end", done);
    process.stdin.on("error", done);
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

export function handlePreInvocation(input = {}, options = {}) {
  const store = options.store || new SoulStore();
  const cfg = store.getConfig();
  const dataDir = options.dataDir || store.dataDir;
  const parts = [];

  // 先读取上次交互时间，再更新投递回执。
  const statePath = options.overrideStatePath ?? (dataDir ? path.join(dataDir, "ws-override-state.json") : undefined);
  const nowMs = options.nowMs ?? Date.now();
  const whisper = evaluateReunionWhisper(input, cfg, { statePath, nowMs });
  const wsOverride = evaluateWorkspaceOverrideSession(input, {
    store, statePath, nowMs, brainRoot: options.brainRoot, skipDeliveryCheck: options.skipDeliveryCheck
  });
  if (wsOverride.shouldInject && wsOverride.text) {
    parts.push(wsOverride.text);
  }

  // 2) 外接自定义模型底层身份锚强化（会话级快照锁定 + 阶梯定锚步频 + 动态 lorebook 按需触发）
  const externalModel =
    typeof options.isExternalModel === "function"
      ? options.isExternalModel(input)
      : isExternalModel(input);
  if (cfg.anchor?.enabled !== false && externalModel) {
    const activeCard = wsOverride.binding.card;
    let liveSnapshot = null;

    if (activeCard === "__none__") {
      liveSnapshot = { cardName: "__none__", cardContent: "", coreMemory: "" };
    } else if (activeCard) {
      let safeCard = "";
      try {
        safeCard = sanitizeName(activeCard);
      } catch {
        safeCard = "";
      }
      if (safeCard) {
        const cardPath = store.cardPath(safeCard);
        if (fs.existsSync(cardPath)) {
          const cardContent = fs.readFileSync(cardPath, "utf8");
          let coreMemory = "";
          if (cfg.memory?.inject !== false && !(cfg.memory?.disabledCards || []).includes(safeCard)) {
            try {
              const coreRes = store.memoryRead({ topic: "core", card: safeCard });
              if (coreRes?.exists && coreRes.content) coreMemory = coreRes.content;
            } catch {}
          }
          liveSnapshot = { cardName: safeCard, cardContent, coreMemory };
        }
      }
    }

    const conversationId = String(input.conversationId || input.conversation_id || "").trim();
    const userTurnKey = input.initialNumSteps ?? input.initial_num_steps ?? null;
    const invocationNum = input.invocationNum ?? input.invocation_num ?? null;
    // 若本轮已注入完整工作区特例覆写，同步重钉会话快照并记录本轮已定锚，防止同轮第 2 步工具调用二次触发 initial_anchor
    if (wsOverride.shouldInject) {
      if (conversationId && liveSnapshot) {
        pinSoulSession(conversationId, liveSnapshot, {
          dataDir,
          overwrite: true,
          nowMs: options.nowMs,
          initialTurn: { turnCount: 1, userTurnKey, invocationNum }
        });
      }
    } else {
      const decision = evaluateSteppedSoulAnchor(
        {
          conversationId,
          userTurnKey,
          invocationNum,
          interval: cfg.anchor?.interval ?? 1,
          sessionPinningEnabled: cfg.anchor?.sessionPinning !== false,
          liveSnapshot,
          nowMs: options.nowMs
        },
        { dataDir }
      );

      const eff = decision.effectiveSnapshot;
      if (eff) {
        let lorebookNote = "";
        if (
          eff.cardName !== "__none__" &&
          cfg.memory?.inject !== false &&
          !(cfg.memory?.disabledCards || []).includes(eff.cardName)
        ) {
          try {
            const listed = store.listMemoryTopics(eff.cardName);
            const userText = String(input?.lastUserInput || input?.userMessage || "");
            if (userText && listed?.topics?.length) {
              const topicsWithContent = listed.topics.map((t) => ({
                key: t.key,
                content: store.memoryRead({ topic: t.key, card: eff.cardName })?.content || ""
              }));
              const hits = matchLorebookEntries(topicsWithContent, userText);
              if (hits.length > 0) {
                lorebookNote = hits.map((h) => `[主题触发:${h.key} (${h.trigger})]\n${h.excerpt}`).join("\n\n");
              }
            }
          } catch {}
        }

        if (!decision.skipFullAnchor) {
          const anchorText = buildAnchor(eff.cardName, eff.cardContent, eff.coreMemory, lorebookNote);
          if (anchorText) parts.push(anchorText);
        } else if (!decision.isSameTurn && lorebookNote) {
          // 阶梯定锚间隔期内：不重复塞整段 card + core，仅轻量透出本轮命中的动态主题记忆
          parts.push(`[Soul.md 动态触发主题记忆 · ${eff.cardName}]\n${lorebookNote.slice(0, 1200)}`);
        }
      }
    }
  }

  if (whisper) parts.push(whisper);
  if (parts.length === 0) return {};

  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: parts.join("\n\n")
        }
      }
    ]
  };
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
  const output = handlePreInvocation(input);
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
