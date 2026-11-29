#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { SoulStore, CARDS_DIR, resolveWorkspaceBinding } from "../lib/store.mjs";
import { TurnDedupStore, buildFingerprint } from "../lib/turn-dedup.mjs";
import { isExternalModel } from "../lib/external-model-guard.mjs";
import { evaluateWorkspaceOverrideSession } from "./session-start.mjs";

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

function buildAnchor(cardName, cardContent) {
  if (cardName === "__none__") {
    return [
      "[Soul.md 底层身份锚 · 当前工作区已禁用人设]",
      "当前工作区已配置为禁用人设卡，请完全忽略全局默认人设卡中的称呼与语气，使用中性、清晰、专业的默认助手风格回应。"
    ].join("\n");
  }

  const lines = String(cardContent || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("<!--"));
  const summary = lines.slice(0, 8).join("\n").slice(0, 360);
  return `[Soul.md 底层身份锚 · 当前生效人设：${cardName}]\n请严格保持「${cardName}」人设（若与全局默认人设冲突，以当前工作区专属人设为准）：\n${summary}`;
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
          const cardPath = path.join(CARDS_DIR, `${safeCard}.md`);
          const cardContent = fs.existsSync(cardPath) ? fs.readFileSync(cardPath, "utf8") : "";
          anchorText = buildAnchor(safeCard, cardContent);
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

main().catch(() => {
  process.stdout.write("{}\n");
});
