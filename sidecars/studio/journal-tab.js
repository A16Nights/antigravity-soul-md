// Soul.md Studio · 温感手记 & 回哺收件箱模块
(function () {
  function el(tag, attrs = {}, text = "") {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") node.className = v;
      else if (k === "style") node.style.cssText = v;
      else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, String(v));
    }
    if (text) node.textContent = text;
    return node;
  }

  function getSelectedJournalCard() {
    const sel = document.getElementById("jrn-card");
    return (sel && sel.value) || (window.state && window.state.defaultCard) || "";
  }

  function renderJournalSelectors() {
    const sel = document.getElementById("jrn-card");
    if (!sel || !window.state || !Array.isArray(window.state.cards)) return;
    const prev = sel.value;
    sel.innerHTML = "";
    for (const c of window.state.cards) {
      const opt = document.createElement("option");
      opt.value = c.name;
      opt.textContent = c.isDefault ? `${c.name} (默认)` : c.name;
      sel.appendChild(opt);
    }
    if (prev && window.state.cards.some((c) => c.name === prev)) sel.value = prev;
    else if (window.state.defaultCard) sel.value = window.state.defaultCard;

    const jcfg = window.state.journal || {};
    const chkInject = document.getElementById("jrn-chk-inject");
    if (chkInject) chkInject.checked = jcfg.injectOnSessionStart !== false;
    const modeVal = jcfg.autonomousMode || "off";
    const selAuto = document.getElementById("jrn-auto-mode");
    if (selAuto) selAuto.value = modeVal;
    const selMemAuto = document.getElementById("mem-auto-mode");
    if (selMemAuto) selMemAuto.value = modeVal;
    const inpBudget = document.getElementById("jrn-max-chars");
    if (inpBudget) inpBudget.value = String(jcfg.injectMaxChars || 600);
    const inpPool = document.getElementById("jrn-pool-path");
    if (inpPool && document.activeElement !== inpPool) {
      inpPool.value = jcfg.warmthPoolPath || "";
    }
  }

  async function saveJournalSettings() {
    try {
      const injectOnSessionStart = Boolean(document.getElementById("jrn-chk-inject")?.checked);
      const autonomousMode = String(document.getElementById("jrn-auto-mode")?.value || "off");
      const injectMaxChars = Number(document.getElementById("jrn-max-chars")?.value) || 600;
      const warmthPoolPath = String(document.getElementById("jrn-pool-path")?.value || "").trim();
      const updated = await window.api("/api/journal/settings", {
        method: "POST",
        body: JSON.stringify({ injectOnSessionStart, autonomousMode, injectMaxChars, warmthPoolPath })
      });
      if (window.state) window.state.journal = updated;
      const selMem = document.getElementById("mem-auto-mode");
      if (selMem) selMem.value = updated.autonomousMode || "off";
      window.toast("温感手记与自主记忆配置已保存");
      await loadWarmthPool();
    } catch (err) {
      window.toast("保存配置失败：" + err.message, true);
    }
  }

  let lastJournalCard = "";
  const selectedJournalTags = new Set();
  const selectedNewEntryTags = new Set();
  let lastAvailableTags = [];
  let journalTagMode = "all"; // "all" | "any"

  function renderNewEntryTagBar(availableTags = lastAvailableTags) {
    lastAvailableTags = availableTags;
    const bar = document.getElementById("jrn-new-tag-bar");
    if (!bar) return;
    bar.innerHTML = "";
    const validSet = new Set(availableTags.map((x) => x.tag));
    for (const t of [...selectedNewEntryTags]) {
      if (!validSet.has(t)) selectedNewEntryTags.delete(t);
    }
    if (!availableTags.length) return;
    bar.appendChild(el("span", { class: "meta", style: "font-size:11.5px;" }, "快选已有标签："));
    for (const { tag } of availableTags) {
      const active = selectedNewEntryTags.has(tag);
      bar.appendChild(el("button", {
        class: active ? "primary" : "",
        style: "padding:2px 9px;border-radius:999px;font-size:11.5px;",
        title: active ? "点击取消绑定该标签" : "点击直接绑定到新手记",
        onclick: () => {
          if (selectedNewEntryTags.has(tag)) selectedNewEntryTags.delete(tag);
          else selectedNewEntryTags.add(tag);
          renderNewEntryTagBar(lastAvailableTags);
        }
      }, active ? `✓ #${tag}` : `+ #${tag}`));
    }
  }

  function renderJournalTagBar(availableTags = []) {
    const bar = document.getElementById("jrn-tag-bar");
    const summary = document.getElementById("jrn-filter-summary");
    if (!bar) return;
    bar.innerHTML = "";

    const validSet = new Set(availableTags.map((x) => x.tag));
    let pruned = false;
    for (const t of [...selectedJournalTags]) {
      if (!validSet.has(t)) {
        selectedJournalTags.delete(t);
        pruned = true;
      }
    }
    if (pruned) return true;

    if (!availableTags.length) {
      if (summary) summary.textContent = "";
      bar.appendChild(el("span", { class: "meta" }, "暂无标签（写入手记时添加标签后，此处会自动生成可多选的标签胶囊）"));
      return;
    }

    for (const { tag, count } of availableTags) {
      const active = selectedJournalTags.has(tag);
      bar.appendChild(el("button", {
        class: active ? "primary" : "",
        style: "padding:3px 10px;border-radius:999px;font-size:12px;",
        title: active ? "点击取消筛选该标签" : "点击加入多选筛选",
        onclick: async () => {
          if (selectedJournalTags.has(tag)) selectedJournalTags.delete(tag);
          else selectedJournalTags.add(tag);
          await loadJournal();
        }
      }, `#${tag} (${count})`));
    }

    if (selectedJournalTags.size > 0) {
      if (selectedJournalTags.size > 1) {
        bar.appendChild(el("button", {
          style: "padding:3px 9px;border-radius:999px;font-size:11.5px;margin-left:4px;",
          title: "切换多标签筛选逻辑：全部匹配(AND) 或 任一匹配(OR)",
          onclick: async () => {
            journalTagMode = journalTagMode === "all" ? "any" : "all";
            await loadJournal();
          }
        }, journalTagMode === "all" ? "逻辑：全部匹配" : "逻辑：任一匹配"));
      }
      bar.appendChild(el("button", {
        style: "padding:3px 9px;border-radius:999px;font-size:11.5px;",
        onclick: async () => {
          selectedJournalTags.clear();
          await loadJournal();
        }
      }, "✕ 清除标签"));
      if (summary) {
        summary.textContent = `已选 ${selectedJournalTags.size} 个标签（${journalTagMode === "all" ? "同时包含" : "任一包含"}）`;
      }
    } else if (summary) {
      summary.textContent = `共 ${availableTags.length} 个标签，可点击多选筛选`;
    }
    return false;
  }

  let journalSeq = 0;
  let lastJournalSnapshot = "";
  async function loadJournal(silent = false) {
    const seq = ++journalSeq;
    if (!silent) renderJournalSelectors();
    const card = getSelectedJournalCard();
    const cardChanged = Boolean(lastJournalCard && card !== lastJournalCard);
    const monthSel = document.getElementById("jrn-month");
    if (cardChanged) {
      if (monthSel) monthSel.value = "";
      selectedJournalTags.clear();
      selectedNewEntryTags.clear();
    }
    lastJournalCard = card;
    const month = monthSel?.value || "";
    const pinnedOnly = document.getElementById("jrn-pinned-only")?.checked ? "1" : "0";
    const qs = new URLSearchParams({ card, month, pinnedOnly, limit: "60" });
    if (selectedJournalTags.size > 0) {
      qs.set("tags", [...selectedJournalTags].join(","));
      qs.set("tagMode", journalTagMode);
    }
    try {
      const data = await window.api("/api/journal/list?" + qs.toString());
      if (seq !== journalSeq || (silent && window.isUserInteractingForAutoRefresh())) return;
      const snapshot = JSON.stringify([qs.toString(), data]);
      if (silent && snapshot === lastJournalSnapshot) return;
      if (monthSel) {
        const cur = monthSel.value;
        monthSel.innerHTML = "";
        const totalAll = data.totalAll ?? data.total ?? 0;
        monthSel.appendChild(el("option", { value: "" }, `全部月份 (${totalAll})`));
        for (const m of data.months || []) {
          monthSel.appendChild(el("option", { value: m }, m));
        }
        if (cur && (data.months || []).includes(cur)) monthSel.value = cur;
      }
      renderNewEntryTagBar(data.allTags || data.availableTags || []);
      const pruned = renderJournalTagBar(data.availableTags || []);
      if (pruned) {
        await loadJournal(silent);
        return;
      }
      renderJournalEntries(data.entries || [], card);
      lastJournalSnapshot = snapshot;
    } catch (err) {
      if (silent || seq !== journalSeq) return;
      lastJournalSnapshot = "";
      const box = document.getElementById("jrn-list");
      if (box) {
        box.innerHTML = "";
        box.appendChild(el("div", { class: "meta" }, "加载手记失败：" + err.message));
      }
      window.toast("加载手记失败：" + err.message, true);
    }
    if (cardChanged && !silent) {
      await loadJournalTrash();
    }
  }

  function renderJournalEntries(entries, card) {
    const box = document.getElementById("jrn-list");
    if (!box) return;
    box.innerHTML = "";
    if (!entries.length) {
      box.appendChild(el("div", { class: "meta" }, "还没有相处手记~ 写下第一条和重要约定，或从下方候选池回哺进来吧。"));
      return;
    }
    for (const item of entries) {
      const cardEl = el("div", {
        class: "card",
        style: "padding:10px 12px;margin-bottom:8px;" + (item.pinned ? "border-color:var(--accent);" : "")
      });
      const head = el("div", { class: "row between", style: "margin-bottom:6px;gap:8px;flex-wrap:wrap;" });
      const left = el("div", { class: "row", style: "gap:6px;flex-wrap:wrap;" });
      left.appendChild(el("span", { class: "meta", style: "font-weight:600;" }, item.ts));
      if (item.pinned) left.appendChild(el("span", { class: "badge ok" }, "★ 星标约定"));
      for (const t of item.tags || []) {
        const active = selectedJournalTags.has(t);
        left.appendChild(el("button", {
          class: active ? "primary" : "",
          style: "padding:1px 8px;border-radius:999px;font-size:11px;line-height:1.4;",
          title: active ? "点击取消该标签筛选" : "点击按此标签筛选",
          onclick: async () => {
            if (selectedJournalTags.has(t)) selectedJournalTags.delete(t);
            else selectedJournalTags.add(t);
            await loadJournal();
          }
        }, `#${t}`));
      }

      const actions = el("div", { class: "row", style: "gap:6px;" });
      actions.appendChild(el("button", {
        onclick: async () => {
          try {
            await window.api("/api/journal/pin", {
              method: "POST",
              body: JSON.stringify({ id: item.id, pinned: !item.pinned, card })
            });
            window.toast(item.pinned ? "已取消星标" : "已星标置顶（新会话优先唤醒）");
            await loadJournal();
          } catch (err) {
            window.toast("切换星标失败：" + err.message, true);
          }
        }
      }, item.pinned ? "取消星标" : "★ 星标"));
      actions.appendChild(el("button", {
        onclick: async () => {
          try {
            await window.api("/api/journal/promote-core", {
              method: "POST",
              body: JSON.stringify({ content: item.content, heading: "手记晋升", card })
            });
            window.toast("已晋升写入 core.md");
          } catch (err) {
            window.toast("晋升 core.md 失败：" + err.message, true);
          }
        }
      }, "📌 晋升 core"));
      actions.appendChild(el("button", {
        onclick: async () => {
          try {
            const res = await window.api("/api/journal/sync-lanxi", {
              method: "POST",
              body: JSON.stringify({ content: item.content, tags: item.tags, card })
            });
            window.toast("已同步至蓝汐 self 层：" + (res.id || ""));
          } catch (err) {
            window.toast("同步蓝汐失败：" + err.message, true);
          }
        }
      }, "🌊 同步蓝汐"));
      actions.appendChild(el("button", {
        onclick: async () => {
          const confirmOpts = item.pinned
            ? {
                title: "删除 ★ 星标保护约定",
                message: "这是 ★ 星标保护约定，确认移入安全回收站吗？",
                note: "移入回收站后仍可随时一键恢复。",
                okText: "确认移入回收站",
                danger: true
              }
            : {
                title: "移入手记回收站",
                message: "确认将这条相处手记移入安全回收站吗？",
                note: "移入回收站后可随时一键恢复。",
                okText: "确认移入回收站",
                danger: true
              };
          const ok = typeof window.azureConfirm === "function"
            ? await window.azureConfirm(confirmOpts)
            : window.confirm(confirmOpts.message);
          if (!ok) return;
          try {
            await window.api("/api/journal/delete", {
              method: "POST",
              body: JSON.stringify({ id: item.id, force: true, card })
            });
            window.toast("已移入回收站（可随时一键恢复）");
            await loadJournal();
            await loadJournalTrash();
          } catch (err) {
            window.toast("删除手记失败：" + err.message, true);
          }
        }
      }, "删除"));

      head.appendChild(left);
      head.appendChild(actions);
      cardEl.appendChild(head);
      cardEl.appendChild(el("div", { style: "white-space:pre-wrap;line-height:1.55;font-size:13px;" }, item.content));
      box.appendChild(cardEl);
    }
  }

  async function submitJournalEntry() {
    const ta = document.getElementById("jrn-input");
    const tagsInp = document.getElementById("jrn-tags");
    const pinChk = document.getElementById("jrn-new-pin");
    const content = String(ta?.value || "").trim();
    if (!content) {
      window.toast("先写点什么再保存吧~", true);
      return;
    }
    const card = getSelectedJournalCard();
    const typedTags = String(tagsInp?.value || "").split(/[\s,，#]+/).map((s) => s.trim()).filter(Boolean);
    const mergedTags = [...new Set([...selectedNewEntryTags, ...typedTags])];
    try {
      await window.api("/api/journal/append", {
        method: "POST",
        body: JSON.stringify({
          content,
          tags: mergedTags,
          pinned: Boolean(pinChk?.checked),
          card
        })
      });
      if (ta) ta.value = "";
      if (tagsInp) tagsInp.value = "";
      if (pinChk) pinChk.checked = false;
      selectedNewEntryTags.clear();
      window.toast("已写入温感手记 ✨");
      await loadJournal();
    } catch (err) {
      window.toast("写入失败：" + err.message, true);
    }
  }

  async function loadWarmthPool() {
    const box = document.getElementById("jrn-pool-list");
    const meta = document.getElementById("jrn-pool-meta");
    if (!box) return;
    const q = String(document.getElementById("jrn-pool-q")?.value || "").trim();
    try {
      const data = await window.api("/api/journal/pool?" + new URLSearchParams({ q, limit: "15" }).toString());
      box.innerHTML = "";
      if (!data.configured) {
        if (meta) meta.textContent = "未配置本地 JSONL 候选池（可选，留空零依赖）";
        box.appendChild(el("div", { class: "meta" }, "如需从本地高质量对话池回哺，可在上方填入 JSONL 路径（例如 D:\\path\\to\\reference-pool.jsonl）即可自动保存。"));
        return;
      }
      if (!data.exists) {
        if (meta) meta.textContent = "候选池文件不存在：" + data.path;
        box.appendChild(el("div", { class: "meta" }, "未找到指定 JSONL 文件，请确认路径是否正确。"));
        return;
      }
      if (meta) meta.textContent = `已加载 ${data.total} 条近期片段 · ${data.path}`;
      if (!data.items.length) {
        box.appendChild(el("div", { class: "meta" }, "当前筛选条件下没有可展示的片段。"));
        return;
      }
      for (const item of data.items) {
        const row = el("div", { class: "card", style: "padding:10px 12px;margin-bottom:8px;" });
        const head = el("div", { class: "row between", style: "margin-bottom:6px;gap:8px;flex-wrap:wrap;" });
        head.appendChild(el("span", { class: "meta" }, `${item.ts ? item.ts.slice(0, 19).replace("T", " ") : ""} · ${item.session || ""}`));
        const btns = el("div", { class: "row", style: "gap:6px;" });
        btns.appendChild(el("button", {
          class: "primary",
          onclick: async () => {
            try {
              const activeCard = getSelectedJournalCard();
              await window.api("/api/journal/append", {
                method: "POST",
                body: JSON.stringify({ content: item.text, tags: ["回哺"], source: "pool", card: activeCard })
              });
              window.toast("已收入温感手记 ✨");
              await loadJournal();
            } catch (err) {
              window.toast("收入手记失败：" + err.message, true);
            }
          }
        }, "✨ 收入手记"));
        btns.appendChild(el("button", {
          onclick: async () => {
            try {
              const activeCard = getSelectedJournalCard();
              await window.api("/api/journal/promote-core", {
                method: "POST",
                body: JSON.stringify({ content: item.text, heading: "候选池晋升", card: activeCard })
              });
              window.toast("已晋升写入 core.md");
            } catch (err) {
              window.toast("晋升 core.md 失败：" + err.message, true);
            }
          }
        }, "📌 晋升 core"));
        head.appendChild(btns);
        row.appendChild(head);
        row.appendChild(el("div", { style: "white-space:pre-wrap;line-height:1.5;font-size:12.5px;opacity:0.92;" }, item.preview));
        box.appendChild(row);
      }
    } catch (err) {
      window.toast("读取候选池失败：" + err.message, true);
    }
  }

  async function loadJournalTrash() {
    const box = document.getElementById("jrn-trash-list");
    if (!box) return;
    const card = getSelectedJournalCard();
    try {
      const data = await window.api("/api/journal/trash?" + new URLSearchParams({ card, limit: "20" }).toString());
      box.innerHTML = "";
      if (!data.items || !data.items.length) {
        box.appendChild(el("div", { class: "meta" }, "回收站为空（自主清理或覆写记忆前会自动留存快照）。"));
        return;
      }
      for (const item of data.items) {
        const row = el("div", { class: "card", style: "padding:8px 12px;margin-bottom:6px;" });
        const head = el("div", { class: "row between", style: "margin-bottom:4px;gap:8px;flex-wrap:wrap;" });
        head.appendChild(el("span", { class: "meta" }, `${item.title} · ${(item.savedAt || "").slice(0, 19).replace("T", " ")}`));
        head.appendChild(el("button", {
          onclick: async () => {
            try {
              await window.api("/api/journal/trash/restore", {
                method: "POST",
                body: JSON.stringify({ fileName: item.fileName, card })
              });
              window.toast("已从回收站恢复 ✨");
              await loadJournal();
              await loadJournalTrash();
            } catch (err) {
              window.toast("恢复失败：" + err.message, true);
            }
          }
        }, "↩️ 一键恢复"));
        row.appendChild(head);
        row.appendChild(el("div", { style: "white-space:pre-wrap;font-size:12px;opacity:0.88;" }, item.preview));
        box.appendChild(row);
      }
    } catch (err) {
      box.innerHTML = "";
      box.appendChild(el("div", { class: "meta" }, "加载回收站失败：" + err.message));
    }
  }

  async function changeAutonomousModeFromMemory(mode) {
    try {
      const updated = await window.api("/api/journal/settings", {
        method: "POST",
        body: JSON.stringify({ autonomousMode: String(mode || "off") })
      });
      if (window.state) window.state.journal = updated;
      const selJrn = document.getElementById("jrn-auto-mode");
      if (selJrn) selJrn.value = updated.autonomousMode || "off";
      window.toast("自主记忆与手记模式已更新：" + (updated.autonomousMode === "full" ? "全自主整理" : updated.autonomousMode === "append_only" ? "只增不删" : "手动"));
    } catch (err) {
      const selMem = document.getElementById("mem-auto-mode");
      if (selMem) selMem.value = window.state?.journal?.autonomousMode || "off";
      window.toast("更新自主模式失败：" + err.message, true);
    }
  }

  async function deleteCurrentTopic() {
    const topicSel = document.getElementById("mem-topic");
    const topic = String(topicSel?.value || "core").trim();
    if (!topic || topic === "core") {
      window.toast("core.md 为常驻核心记忆，受保护不可删除（可直接编辑保存精简）", true);
      return;
    }
    const card = document.getElementById("mem-card")?.value || (window.state && window.state.defaultCard) || "";
    const scope = document.getElementById("mem-scope")?.value || undefined;
    const confirmOpts = {
      title: "删除主题记忆",
      message: `确认将主题「${topic}」移入安全回收站吗？`,
      note: "移入回收站后可在「温感手记」页签底部一键恢复。",
      okText: "确认移入回收站",
      danger: true
    };
    const ok = typeof window.azureConfirm === "function"
      ? await window.azureConfirm(confirmOpts)
      : window.confirm(confirmOpts.message);
    if (!ok) return;
    try {
      await window.api("/api/memory/delete-topic", {
        method: "POST",
        body: JSON.stringify({ topic, card, scope })
      });
      window.toast(`已将主题「${topic}」移入回收站`);
      if (typeof window.loadMemory === "function") await window.loadMemory();
      await loadJournalTrash();
    } catch (err) {
      window.toast("删除主题失败：" + err.message, true);
    }
  }

  window.renderJournalSelectors = renderJournalSelectors;
  window.saveJournalSettings = saveJournalSettings;
  window.loadJournal = loadJournal;
  window.submitJournalEntry = submitJournalEntry;
  window.loadWarmthPool = loadWarmthPool;
  window.loadJournalTrash = loadJournalTrash;
  window.changeAutonomousModeFromMemory = changeAutonomousModeFromMemory;
  window.deleteCurrentTopic = deleteCurrentTopic;
})();
