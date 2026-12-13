(() => {
  const byId = id => document.getElementById(id);
  const panel = byId('session-controls');
  const mode = byId('persona-mode');
  const enabled = byId('reunion-enabled');
  const gap = byId('reunion-gap');
  const input = byId('conversation-id');
  const card = byId('conversation-card');
  const list = byId('session-list');
  let current;
  panel.inert = true;

  async function save(route, payload, message) {
    panel.inert = true;
    try {
      const { ok, ...config } = await api('/api/' + route, {
        method: 'POST', body: JSON.stringify(payload)
      });
      if (!ok) throw new Error('未收到有效的保存结果');
      Object.assign(current, config);
      toast(message);
    } catch (err) {
      toast('保存失败：' + err.message, true);
    } finally {
      render(current);
    }
  }

  mode.onchange = () => save('persona-mode', { personaMode: mode.value }, '人设输出模式已更新');
  enabled.onchange = () => save('reunion-whisper', { enabled: enabled.checked }, '时间感知已更新');
  gap.onchange = () => {
    if (!gap.validity.valid) {
      toast('间隔须为 15–10080 分钟的整数', true);
      gap.value = current.reunionWhisper?.gapMinutes ?? 240;
      return;
    }
    save('reunion-whisper', { gapMinutes: gap.valueAsNumber }, '重逢间隔已更新');
  };
  byId('session-bind').onsubmit = event => {
    event.preventDefault();
    const conversationId = input.value.trim();
    if (!conversationId) return toast('请填写会话 ID', true);
    save('conversation-bind', { conversationId, cardName: card.value }, '会话绑定已更新');
  };

  function action(label, handler, active = false) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.classList.toggle('primary', active);
    button.onclick = handler;
    return button;
  }

  function render(state) {
    current = state;
    panel.inert = false;
    const { conversationCards = {}, sessionControls = {}, reunionWhisper = {} } = state;
    mode.value = state.personaMode ?? 'default';
    enabled.checked = reunionWhisper.enabled ?? true;
    gap.value = reunionWhisper.gapMinutes ?? 240;
    gap.disabled = !enabled.checked;
    const selected = card.value;
    card.replaceChildren(...state.cards.map(({ name }) => new Option(name, name)),
      new Option('禁用人设', '__none__'));
    if ([...card.options].some(option => option.value === selected)) card.value = selected;

    const ids = new Set([...Object.keys(conversationCards), ...Object.keys(sessionControls)]);
    list.replaceChildren();
    if (!ids.size) list.textContent = '暂无会话覆盖或控制记录';
    for (const conversationId of ids) {
      const name = Object.hasOwn(conversationCards, conversationId) ? conversationCards[conversationId] : null;
      const paused = Boolean(sessionControls[conversationId]?.paused);
      const row = document.createElement('div');
      row.className = 'card card-list';
      const title = document.createElement('strong');
      title.style.overflowWrap = 'anywhere';
      const binding = name === '__none__' ? '禁用人设' : name || '继承';
      title.textContent = `${conversationId} · ${binding}${paused ? ' · 已暂停' : ''}`;
      const buttons = document.createElement('div');
      buttons.className = 'row';
      buttons.append(
        action(paused ? '▶ 恢复' : '⏸ OOC 暂停', () => save('session-control',
          { conversationId, paused: !paused }, paused ? '会话已恢复' : '会话已暂停'), paused),
        action('⚓ 重锚 (Re-anchor)', () => save('session-control',
          { conversationId, reanchor: true }, '已请求重新定锚')),
        action('恢复继承（移除）', () => save('conversation-bind',
          { conversationId, cardName: null, resetControls: true }, '已恢复继承'))
      );
      row.append(title, buttons);
      list.append(row);
    }
  }

  window.renderSessionControls = render;
})();
