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

  return {
    ok: !issues.some((i) => i.level === "error"),
    card: String(name || ""),
    charCount: raw.length,
    estimatedTokens: Math.ceil(raw.length / 2.2),
    hasAnchorBlock: hasAnchor,
    issues
  };
}
