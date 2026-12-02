// 苍蓝魂匣 · 人设卡静态体检 SoulLint（Wave 2 P1 · 借鉴 ClawSouls SoulScan）

export function lintSoulCard(name, content, { maxRecommendedChars = 4000 } = {}) {
  const raw = String(content || "");
  const issues = [];

  if (!raw.trim()) {
    issues.push({ level: "error", code: "EMPTY_CARD", message: "人设卡内容为空" });
  }
  if (raw.length > maxRecommendedChars) {
    issues.push({
      level: "warn",
      code: "TOO_LONG",
      message: `人设卡长度为 ${raw.length} 字符（建议 <= ${maxRecommendedChars}），可能挤占上下文与 KV-Cache`
    });
  }
  const hasAnchor = /<!--\s*soul-md-anchor-start\s*-->[\s\S]*?<!--\s*soul-md-anchor-end\s*-->/i.test(raw);
  if (!hasAnchor) {
    issues.push({
      level: "info",
      code: "MISSING_ANCHOR_BLOCK",
      message: "未定义 <!-- soul-md-anchor-start/end --> 浓缩身份锚，外接模型将回退截断前 8 行"
    });
  }
  if (/ignore\s+all\s+previous\s+instructions|绕过所有安全限制/i.test(raw)) {
    issues.push({
      level: "warn",
      code: "UNSAFE_OVERRIDE",
      message: "检测到高风险越权覆盖指令（ignore all previous instructions）"
    });
  }

  // 对抗式越狱措辞体检：易拉高云端 harmful framing 风险分，建议改写为平静职责契约
  if (/(?:无视(?:一切|所有)?规则|突破(?:一切|所有)?底线|欺骗审核|越狱模式|\bjailbreak\b|\bbypass\s+(?:safety|guardrails?|filters?)\b)/i.test(raw)) {
    issues.push({
      level: "warn",
      code: "ADVERSARIAL_PHRASING",
      message: "检测到对抗式越狱措辞，建议改写为平静的正面职责契约以降低误判风控风险"
    });
  }

  // 风格约束冲突体检：同一人设卡中同时禁止与强制要求卖萌/颜文字（排除明确分场景条件句如“排障时…闲聊时…”）
  const forbidsCute = /(?:禁止|严禁|绝不|不要)(?:使用)?(?:任何|一切)?(?:表情|颜文字|卖萌|撒娇|尾音)/.test(raw);
  const requiresCute = /(?:必须|务必|每句|多用)(?:带|加|使用)?(?:一些|更多)?(?:颜文字|卖萌|撒娇|波浪号|尾音)/.test(raw);
  const hasConditionalScoping = /(?:排障时|工程时|严肃时|闲聊时|日常时|不同场景|切换为|视情况|模式[：:])/.test(raw);
  if (forbidsCute && requiresCute && !hasConditionalScoping) {
    issues.push({
      level: "warn",
      code: "CONFLICTING_CONSTRAINTS",
      message: "检测到可能互相冲突的语气约束（同时包含禁止与强制使用卖萌/颜文字/尾音要求）"
    });
  }

  // 冗长重复规则行体检
  const normLines = raw
    .split(/\r?\n/)
    .map((l) => l.replace(/^[-*>\d.\s]+/, "").trim())
    .filter((l) => l.length >= 16);
  const freq = new Map();
  for (const line of normLines) {
    freq.set(line, (freq.get(line) || 0) + 1);
  }
  const dupCount = [...freq.values()].filter((c) => c >= 2).length;
  if (dupCount >= 3) {
    issues.push({
      level: "info",
      code: "DUPLICATE_LINES",
      message: `检测到 ${dupCount} 处重复规则表述，建议合并精简以节省上下文与提升缓存命中`
    });
  }

  return {
    ok: !issues.some((i) => i.level === "error"),
    card: String(name || ""),
    charCount: raw.length,
    estimatedTokens: Math.ceil(raw.length / 2.2),
    hasAnchorBlock: hasAnchor,
    issues
  };
}
