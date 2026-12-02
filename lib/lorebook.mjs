// 苍蓝魂匣 · 轻量级关键词触发主题记忆 Mini-Lorebook（Wave 2 P1 · 借鉴 SillyTavern）

export function parseTopicFrontmatter(markdown) {
  const raw = String(markdown || "");
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) {
    return { triggers: [], priority: 0, maxChars: 400, body: raw.trim() };
  }
  const fm = m[1];
  const body = raw.slice(m[0].length).trim();
  let triggers = [];
  let priority = 0;
  let maxChars = 400;

  const fmLines = fm.split(/\r?\n/);
  let inTriggersList = false;
  for (const line of fmLines) {
    const tMatch = line.match(/^triggers\s*:\s*\[(.*)\]\s*$/i);
    if (tMatch) {
      inTriggersList = false;
      triggers = tMatch[1]
        .split(/[,，]/)
        .map((x) => x.trim().replace(/^["']|["']$/g, ""))
        .filter(Boolean);
      continue;
    }
    if (/^triggers\s*:\s*$/i.test(line)) {
      inTriggersList = true;
      continue;
    }
    if (inTriggersList) {
      const itemMatch = line.match(/^\s*-\s*(.+)$/);
      if (itemMatch) {
        const val = itemMatch[1].trim().replace(/^["']|["']$/g, "");
        if (val) triggers.push(val);
        continue;
      }
      if (line.trim()) inTriggersList = false;
    }
    const pMatch = line.match(/^priority\s*:\s*(-?\d+)/i);
    if (pMatch) priority = Number(pMatch[1]);
    const cMatch = line.match(/^maxChars\s*:\s*(\d+)/i);
    if (cMatch) maxChars = Math.max(80, Math.min(2000, Number(cMatch[1])));
  }
  return { triggers, priority, maxChars, body };
}

export function matchLorebookEntries(topics = [], userText = "", { maxTotalChars = 1200 } = {}) {
  const haystack = String(userText || "").toLowerCase();
  if (!haystack.trim()) return [];

  const matched = [];
  for (const t of topics) {
    const parsed = parseTopicFrontmatter(t.content || "");
    if (!parsed.triggers.length) continue;
    const hitTrigger = parsed.triggers.find((kw) => haystack.includes(kw.toLowerCase()));
    if (hitTrigger) {
      matched.push({
        key: t.key,
        trigger: hitTrigger,
        priority: parsed.priority,
        excerpt: parsed.body.slice(0, parsed.maxChars)
      });
    }
  }

  matched.sort((a, b) => b.priority - a.priority || a.key.localeCompare(b.key));
  const selected = [];
  let used = 0;
  for (const item of matched) {
    const budgetLeft = Math.max(0, maxTotalChars - used);
    if (budgetLeft <= 0) break;
    if (item.excerpt.length > budgetLeft && selected.length > 0) continue;
    const clipped = item.excerpt.length > budgetLeft ? item.excerpt.slice(0, budgetLeft) : item.excerpt;
    selected.push({ ...item, excerpt: clipped });
    used += clipped.length;
  }
  return selected;
}
