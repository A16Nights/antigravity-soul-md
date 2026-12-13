---
name: soul-md
description: >-
  Manage multiple persona cards, switch active global or workspace personas, and
  read/append/rewrite/search per-persona layered file memories (core.md + topics/*.md)
  via the soul-md MCP tools and Soul.md Studio sidecar panel. Use when the user asks
  to list, create, edit, switch, or bind persona cards, or manage persona memories.
---

# Soul.md 人设工坊与分层记忆

苍蓝魂匣提供多人设卡切换、工作区人设绑定、分层文件记忆以及右侧可视化面板（`[Soul.md 人设工坊](sidecar://soul-md/studio/)；Antigravity 2.35.1+ 回复含该链接会自动在侧栏展开，仅在用户要求打开面板时按需输出`）。

## v2.9.0 · 单会话控制
- 用 `soul_switch` 指定 `scope: "conversation"`、`conversationId` 和 `name`；`__none__` 禁用人设，`__inherit__` 移除覆盖。OOC 暂停优先于会话、工作区和全局绑定。
- 保留会话 ID，省略 name，传 `pause: true` 暂停、`pause: false` 恢复或 `reanchor: true` 在下一轮重锚（Re-anchor）。投递回执缺失时自动补投。
- Studio → 工作区绑定：输出模式默认不变，可选 `companion`（保持代码产物纯净）或 `immersive`（全沉浸）；久别重逢时间感知默认开启，间隔 240 分钟，可调整或关闭。

## 数据目录
- 人设卡：`~/.gemini/soul-md\cards\<name>.md`
- 配置文件：`~/.gemini/soul-md\config.json`
- 分层记忆：`~/.gemini/soul-md\memory\personas\<name>\core.md` 与 `topics\*.md`（全局作用域在 `memory\global\`）

## 可用 MCP 工具（`soul-md`）
- `soul_list`：列出所有人设卡、当前默认卡、工作区绑定与记忆开关状态
- `soul_read(name?)`：读取指定或当前默认人设卡内容
- `soul_update(name, content)`：创建或更新人设卡，并自动同步生效规则
- `soul_delete(name)`：删除指定人设卡
- `soul_switch(name, workspace?)`：切换全局默认人设卡，或为指定工作区绑定/解绑专属人设（传 `__none__` 禁用，工作区传 `__inherit__` 取消覆盖）
- `soul_memory_toggle(card, enabled?)`：按人设卡单独开启或关闭长期记忆
- `memory_read(topic?, card?, scope?)`：读取 `core.md` 或 `topics/<topic>.md`；不传 `topic` 返回 `core` 和全部主题索引
- `memory_append(content, topic?, heading?, card?, scope?)`：追加带时间标题的记忆条目
- `memory_rewrite(content, topic?, card?, scope?)`：整理并重写记忆文件（覆写前自动进 `.trash/` 回收站）
- `memory_delete(topic, card?, scope?)`：删除不再需要的过时主题文件 `topics/<topic>.md`（自动进回收站，`core.md` 受保护不可删除）
- `memory_search(query, card?, scope?)`：按关键词搜索所有记忆文件
- `memory_journal(action, content?, tags?, pinned?, id?, month?, limit?, pinnedOnly?, card?, scope?)`：管理按月归档的温感相处手记流（`journal/YYYY-MM.md`），支持 `append` 追加、`list` 列出、`pin` 星标置顶约定（新会话 `SessionStart` 一次性优先唤醒，KV-Safe）与 `delete` 删除；v2.8.0 支持三档自主记忆模式（`off / append_only / full`）、星标硬保护（MCP 侧不可绕过）与 `.trash/` 安全回收站一键恢复

## 规则生效顺序
1. 工作区绑定（自动写入 `<workspace>\.agents\rules\soul-md.md`）
2. 全局默认人设卡（自动同步到 `~/.gemini/config/plugins/soul-md/rules/AGENTS.md`）
3. 切换人设卡或更新 `core.md` 后会自动重写对应规则文件，在下一轮对话立即生效。
