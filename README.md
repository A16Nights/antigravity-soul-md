<div align="center">

<p>🌐 &nbsp; <strong>简体中文</strong> &nbsp;·&nbsp; <a href="README.en.md">English</a></p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/hero-dark.svg">
  <img src="assets/readme/hero-light.svg" alt="苍蓝魂匣——人设卡与分层记忆 · Soul.md Studio — Persona Cards &amp; Memory" width="100%">
</picture>

<p>
  <a href="https://github.com/A16Nights/antigravity-soul-md/releases"><img src="https://img.shields.io/github/v/release/A16Nights/antigravity-soul-md?style=flat-square&label=Release&color=818cf8&labelColor=1e293b" alt="Release"></a>
  <a href="https://github.com/A16Nights/antigravity-soul-md/stargazers"><img src="https://img.shields.io/github/stars/A16Nights/antigravity-soul-md?style=flat-square&label=Stars&color=f59e0b&labelColor=1e293b" alt="Stars"></a>
  <img src="https://img.shields.io/badge/Google_Antigravity-Native_Plugin-818cf8?style=flat-square&labelColor=1e293b" alt="Antigravity">
  <img src="https://img.shields.io/badge/Node.js-%3E%3D22.0.0-10b981?style=flat-square&labelColor=1e293b" alt="Node.js">
  <img src="https://img.shields.io/badge/Dependencies-Zero-06b6d4?style=flat-square&labelColor=1e293b" alt="Zero Deps">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-6366f1?style=flat-square&labelColor=1e293b" alt="License"></a>
</p>

<p>
  <strong>苍蓝魂匣——人设卡与分层记忆 · 多人设卡热切换 · 工作区专属绑定 · 外接模型智能防掉人设锚点 · 分层文件记忆（core.md + topics/*.md）</strong>
</p>

<p>
  <a href="#preview">🖼️ 界面预览</a> &nbsp;·&nbsp; <a href="#features">✨ 功能全景</a> &nbsp;·&nbsp; <a href="#architecture">🧩 工作原理</a> &nbsp;·&nbsp; <a href="#installation">🚀 快速安装</a> &nbsp;·&nbsp; <a href="#mcp-tools">🧰 MCP 工具</a> &nbsp;·&nbsp; <a href="#storage">📂 数据存储</a> &nbsp;·&nbsp; <a href="#azure-suite">🌌 苍蓝全家桶</a>
</p>

</div>

**苍蓝魂匣（Soul.md）** 为 **Google Antigravity** 提供可热切换的多人设卡管理、工作区专属人设绑定、外接模型智能识别的 `PreInvocation` 底层身份锚防掉线强化、按人设独立开关的分层文件记忆（`core.md` + `topics/*.md`），以及可视化侧栏工作台（Sidecar + 独立 Web UI）。零第三方依赖，纯 Node.js 原生运行。

### v2.9.4 · 更新后自动恢复规则

Studio 更新成功后会立即同步全局和工作区规则。若插件更新覆盖了已有的全局规则，插件会在下次初始化时按当前默认卡自动恢复。针对 Antigravity 的单文件 24 KB（24,000 字节）上限，插件按 UTF-8 字节数为全局规则分配空间，完整保留人设卡，优先保留主题索引，必要时省略核心记忆的中段。原始记忆文件不变。

### v2.9.0 · 会话级绑定与陪伴策略

在 Studio → 工作区绑定中，输入会话 ID 即可单独换卡或禁用人设。OOC 暂停保留原绑定，恢复后可用 Re-anchor 让下一轮重新定锚。投递回执缺失时，插件会自动补投人设锚点。

默认输出不变。可选 `companion`（代码产物不带人设语气）或 `immersive`（全沉浸）。久别重逢时间感知默认开启，间隔达到 240 分钟时提示模型已过多久，可调整或关闭。

<table>
<tr>
<td width="50%" valign="top">
<h4>💎 多人设卡管理与一键热切换</h4>
面板内毛玻璃弹窗随时新建/编辑 Markdown 人设卡，切换默认卡自动原子同步写入 <code>rules/AGENTS.md</code>，下一轮对话即刻生效。
</td>
<td width="50%" valign="top">
<h4>🛡️ 外接模型智能身份锚防掉线</h4>
支持 <code>&lt;!-- soul-md-anchor-start/end --&gt;</code> 浓缩身份锚，通过 <code>external-model-guard</code> 仅在外接模型下每轮强化注入，原生模型零额外开销。
</td>
</tr>
<tr>
<td width="50%" valign="top">
<h4>📁 工作区专属人设绑定</h4>
为指定项目目录生成受管 <code>.agents/rules/soul-md.md</code> 覆盖全局默认人设；解绑时仅清理插件受管文件，绝不误删手写规则。
</td>
<td width="50%" valign="top">
<h4>🧠 分层文件记忆 & 单卡独立开关</h4>
支持 <code>core.md</code> 常驻核心记忆 + <code>topics/*.md</code> 主题记忆、<code>persona</code>/<code>global</code> 双作用域，并与蓝汐自动联动记忆开关。
</td>
</tr>
</table>

<h2 id="preview">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/sec-preview-dark.svg">
  <img src="assets/readme/sec-preview-light.svg" alt="界面预览" width="100%">
</picture>
</h2>

<p align="center">
  <a href="assets/readme/preview-panel.png"><img src="assets/readme/preview-panel.png" alt="苍蓝魂匣 Soul.md 人设工坊预览" width="90%"></a>
  <br><strong>苍蓝魂匣 · Soul.md 多人设卡热切换与在线编辑工坊</strong>
  <br><sub>外接模型智能身份锚强化开关、单人设独立记忆开关、一键设为默认并原子同步全局规则，支持在线编辑保存</sub>
</p>

<h2 id="features">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/sec-features-dark.svg">
  <img src="assets/readme/sec-features-light.svg" alt="功能全景" width="100%">
</picture>
</h2>

### 1. 多人设卡管理、内置预置卡与一键热切换
- **开箱内置人设卡**：首次安装或升级后自动附带 **`默认工程助手`**、**`冷静工程助手`** 与全新内置 **[`Gemini猫娘`](presets/Gemini猫娘.md)** 人设卡（灵动黏人的赛博双子星猫娘设定，兼顾严谨写代码与日常陪伴，并可与右下角 Gemini 猫娘挂件呼应；仅首次自动下发一次，绝不覆盖已有自改卡，手动删除后亦不会重复复活）。
- **自由创建与在线编辑**：通过面板内毛玻璃输入弹窗（`azurePrompt`）随时新建人设卡、在线编写 Markdown 设定并实时保存，支持一键切换全局默认人设卡。
- **人设卡目录一键直达**：点击「全部人设卡」操作栏的「打开目录」按钮，即可在系统文件管理器中直达 `~/.gemini/soul-md/cards`，方便外部编辑器修改或批量备份人设卡。
- **原子同步生效规则**：切换或保存默认人设卡时，自动原子同步写入 `rules/AGENTS.md`，下一轮对话立即生效。
- **安全删除保护**：删除人设卡需经面板内毛玻璃确认弹窗二次确认，且默认保留该人设关联的历史记忆文件不丢失。

### 2. 外接模型智能识别与 `PreInvocation` 底层身份锚防掉线
- **自定义核心锚点区块**：支持在人设卡中使用 `<!-- soul-md-anchor-start --> ... <!-- soul-md-anchor-end -->` 标记高浓缩身份锚（未标记时自动智能提取前段核心设定）。
- **外接模型限定强化（`external-model-guard`）**：
  - 每轮调用前自动检测当前主模型：当使用外接自定义模型（如苍蓝星轨挂载模型）时，自动前置注入底层身份锚与核心记忆，彻底根治长对话或外接模型掉人设、变客服腔的问题；
  - 当使用 Antigravity 内置原生模型时，依靠静态 `rules/AGENTS.md` 即可稳定保持人设，自动跳过每轮重复注入以节省上下文 Token；
  - 支持在面板顶栏一键开关每轮强化。

### 3. 工作区（Workspace）专属人设特例绑定（`v2.4.1` 全面升级）
- **可视化一键选择本机 Antigravity 工作区**：面板「工作区绑定」页签自动读取本机 `~/.gemini/config/projects/*.json` 下的所有官方工作区，每个工作区右侧直接通过下拉框选择 **「跟随全局默认 / 任意人设卡 / 此工作区禁用人设」**，选完即时保存生效，无需手动抄路径（同时保留自定义目录路径入口，自动剥除首尾引号与 `file:///`，异常失效路径标红支持一键清理）。
- **双保险稳定覆盖（原生模型 & 外接模型全生效）**：
  - 工作区规则 `<workspace>/.agents/rules/soul-md.md` 自动写入 `trigger: always_on` 与高优先级覆写头；全局 `rules/AGENTS.md` 自动添加工作区特例优先级让渡声明，彻底杜绝全局人设与工作区特例冲突；
  - 新增 `SessionStart` Hook + `PreInvocation` 会话级去重兜底（支持 `workspacePaths` 数组与子目录向上匹配），命中工作区特例时对原生与外接模型均每会话一次性注入完整覆写人设，未绑定普通工作区保持 0 额外开销与 KV-Cache 完好；
  - 解绑时仅清理带有插件受管标记的文件，绝不误删用户手写的其他工作区规则。

### 4. 分层 Markdown 文件记忆（`core.md` + `topics/*.md`）与独立记忆开关
- **双层结构**：
  - `core.md`（核心常驻记忆）：随当前人设自动注入上下文（带字符预算上限保护）；
  - `topics/*.md`（按主题拆分的扩展记忆）：通过面板或 MCP 工具按需新建主题、检索关键词、追加带时间戳记录或整理重写；
  - `journal/YYYY-MM.md`（**v2.7.0 温感相处手记流**）：按月归档人设相处手记与星标约定，仅在 `SessionStart` 新会话开场按字符预算一次性轻唤醒（KV-Safe，绝不每轮改动前缀）；侧栏「温感手记」页签支持星标置顶、晋升 `core.md`、一键同步蓝汐 `self` 层，以及可选只读抽样本地 JSONL 候选池进行回哺；**v2.8.0** 新增「自主记忆与手记三档开关（手动 / 只增不删 / 全自主整理）」、星标手记删除硬保护与 `.trash/` 安全回收站一键恢复。
- **双作用域支持**：支持 `persona`（按人设卡完全隔离，互不串戏）与 `global`（所有人设共享通用背景）两种记忆作用域。
- **单卡独立记忆开关（`soul_memory_toggle`）**：可为每张人设卡单独开启或关闭长期记忆（例如角色扮演人设开启记忆，纯代码评审人设关闭记忆），并与 **[蓝汐（Lanxi Memory）](https://github.com/A16Nights/antigravity-lanxi-memory)** 自动联动。

### 5. 与「苍蓝罗盘」模式预设双向联动
- 在 **[苍蓝罗盘（Azure Compass）](https://github.com/A16Nights/antigravity-azure-compass)** 中切换工作模式（如从「日常陪伴模式」切到「冷静工程模式」）时，可自动触发苍蓝魂匣同步切换对应的人设卡。

### 6. 苍蓝统一视觉与交互体系
- **Neko Glass 毛玻璃界面 & 苍蓝主题色调中心**：深色/浅色切换、自定义毛玻璃下拉框（`AzureSelect`）与新建/删除面板内弹窗、6 套官方配色预设 + 自定义双色 + 4 个自定义栏位跨插件同步、左侧栏快捷入口开关、独立浏览器全屏 `Web UI` 与 GitHub Release 在线更新检查。


### 首次使用交互式新手引导（`? 指南`）
- **3 步上手教程 + 真实控件定位高亮**：首次打开面板自动弹出分步功能指南，点击「🎯 定位」按钮可在当前界面脉冲高亮对应控件并附带浮动返回条。
- **本机持久化不复弹**：已读状态保存至 `~/.gemini/azure-onboarding.json`（Sidecar 重启换端口不复弹），日后随时可点击顶栏 **`? 指南`** 重看。

<h2 id="architecture">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/sec-arch-dark.svg">
  <img src="assets/readme/sec-arch-light.svg" alt="工作原理与架构" width="100%">
</picture>
</h2>

```mermaid
flowchart TD
  W{"当前工作区有专属绑定?"} -->|"是"| P1["工作区人设<br/>.agents/rules/soul-md.md"]
  W -->|"否"| P2["全局默认人设卡<br/>cards/&lt;default&gt;.md → rules/AGENTS.md"]
  P1 & P2 --> G{"PreInvocation<br/>external-model-guard"}
  G -->|"外接模型"| INJ["注入浓缩身份锚<br/>+ core.md 核心记忆"]
  G -->|"原生模型"| SKIP["依赖静态规则 · 零额外 Token"]
  P1 & P2 -.->|"单卡记忆开关"| MEM["分层记忆 core.md + topics/*.md<br/>&amp; 蓝汐认知图谱联动"]
```

<h2 id="installation">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/sec-install-dark.svg">
  <img src="assets/readme/sec-install-light.svg" alt="快速安装与上手" width="100%">
</picture>
</h2>

> **前置要求**：**Node.js >= 22.0.0**（零第三方 npm 运行时依赖，纯 Node.js 原生 ESM 实现）。

### 方式一 · 一句话让 Antigravity 帮你自动安装（推荐）

直接把下面这句话发给 Antigravity 即可自动完成克隆与核验：

> 帮我把 `https://github.com/A16Nights/antigravity-soul-md.git` 克隆到本机 Antigravity 全局插件目录，目录名设为 `soul-md`，检查目录无误后告诉我，我再按 `Ctrl+R` 重载生效。

### 方式二 · 命令行手动克隆

```powershell
# Windows (PowerShell)
git clone https://github.com/A16Nights/antigravity-soul-md.git "$env:USERPROFILE\.gemini\config\plugins\soul-md"

# macOS / Linux
git clone https://github.com/A16Nights/antigravity-soul-md.git ~/.gemini/config/plugins/soul-md
```

重启或重载 Antigravity（`Ctrl+R`），在 **Plugins** 页面启用 **苍蓝魂匣** 即可从左侧栏或右侧辅助面板打开。

<h2 id="mcp-tools">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/sec-tools-dark.svg">
  <img src="assets/readme/sec-tools-light.svg" alt="MCP 工具一览" width="100%">
</picture>
</h2>

| 工具名 | 作用 |
| --- | --- |
| `soul_list` | 列出所有人设卡、当前全局默认卡、工作区绑定映射与各卡独立记忆开关状态 |
| `soul_read` | 读取指定人设卡（或当前生效卡）的完整 Markdown 内容 |
| `soul_update` | 创建或更新人设卡内容，若为当前默认卡则自动同步至生效规则文件 |
| `soul_delete` | 删除指定人设卡（默认保留其历史记忆文件） |
| `soul_switch` | 切换全局默认人设卡，或为指定工作区绑定 / 解绑专属人设卡 |
| `soul_memory_toggle` | 按人设卡单独开启或关闭长期记忆读写与注入 |
| `memory_read` | 读取指定作用域（`persona`/`global`）的 `core.md` 或 `topics/<topic>.md` |
| `memory_append` | 向 `core.md` 或指定 `topics/<topic>.md` 追加带时间戳的记忆段落 |
| `memory_rewrite` | 整理、压缩并重写 `core.md` 或指定主题记忆文件正文（覆写前自动存入回收站） |
| `memory_delete` | 删除不再需要的过时 `topics/<topic>.md` 主题文件（自动进回收站，`core.md` 受保护） |
| `memory_search` | 跨 `core.md` 与所有 `topics/*.md` 按关键词快速检索历史记忆片段 |
| `memory_journal` | 管理按月归档的温感相处手记流（`journal/YYYY-MM.md`）：支持追加、时间线读取、星标置顶与删除 |

### 🧭 人设生效优先级

1. **当前工作区专属绑定**（`<workspace>/.agents/rules/soul-md.md`）
2. **全局默认人设卡**（`~/.gemini/soul-md/cards/<default>.md` → 同步至 `rules/AGENTS.md`）
3. **无默认卡或禁用**：自动回退为简洁严谨的默认工程助手

<h2 id="storage">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/sec-storage-dark.svg">
  <img src="assets/readme/sec-storage-light.svg" alt="数据与配置存储" width="100%">
</picture>
</h2>

<details open>
<summary><strong>点击展开查看本机数据目录与苍蓝套件共享配置路径</strong></summary>

<br>

- **人设卡存储目录**：`~/.gemini/soul-md/cards/*.md`
- **分层记忆存储目录**：`~/.gemini/soul-md/memory/personas/<card>/` 与 `memory/global/`
- **魂匣全局配置**：`~/.gemini/soul-md/config.json`
- **苍蓝套件共享主题 / 左侧栏配置**：`~/.gemini/azure-theme.json`、`~/.gemini/azure-sidebar-nav.json`

</details>

<h2 id="azure-suite">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/sec-suite-dark.svg">
  <img src="assets/readme/sec-suite-light.svg" alt="苍蓝套件全家桶" width="100%">
</picture>
</h2>

**苍蓝套件（Azure Suite）** 10 款插件共享统一的 **Neko Glass 毛玻璃界面**、跨插件同步的 **苍蓝主题色调中心**（`~/.gemini/azure-theme.json`）以及可自由开关的 **左侧栏快捷入口**（`~/.gemini/azure-sidebar-nav.json`）：

| 插件 | 仓库 | 核心能力 |
| --- | --- | --- |
| ✦ **苍蓝协奏台——外部模型调度与省流** | [antigravity-external-orchestrator](https://github.com/A16Nights/antigravity-external-orchestrator) | 多渠道外部模型协同调度、自定义调度角色、容灾断路器、全链路监控与首次新手引导 |
| 🪐 **苍蓝星轨——原生菜单外接模型挂载** | [antigravity-azure-orbit](https://github.com/A16Nights/antigravity-azure-orbit) | 将外部大模型直接挂载进 Antigravity 左下角原生模型下拉菜单担任主脑 |
| 🧭 **苍蓝罗盘——Agent 预设与上下文监控** | [antigravity-azure-compass](https://github.com/A16Nights/antigravity-azure-compass) | Agent 工作模式预设中心、上下文水位监测与自动 /compact、苍蓝套件左侧栏总控 |
| 🏛️ **苍蓝回廊——会话与工作区管理** | [antigravity-azure-corridor](https://github.com/A16Nights/antigravity-azure-corridor) | 纯官方原生会话与工作区同步、FTS5 全文检索、自选快捷标签栏、跨工作区转移续聊与新手引导 |
| 🌌 **蓝汐——认知图谱长期记忆** | [antigravity-lanxi-memory](https://github.com/A16Nights/antigravity-lanxi-memory) | 五层纯 Markdown 真源记忆、CJK FTS5、潮汐遗忘曲线与交互式潮汐星海图谱 |
| 💎 **苍蓝魂匣——人设卡与分层记忆** &nbsp;`✦ 当前仓库` | [antigravity-soul-md](https://github.com/A16Nights/antigravity-soul-md) | 多人设卡热切换、工作区专属绑定、外接模型智能防掉线锚点与分层文件记忆 |
| 💭 **思语 · ThinkLang——多语思考语言切换** | [antigravity-think-zh](https://github.com/A16Nights/antigravity-think-zh) | 简体中文 / 日语 / 默认英文三档思考热切换、独立内部模型开关、双通道防漂移与实时注入预览 |
| 🪄 **苍蓝魔杖——Windows 桌面与网页操控** | [antigravity-azure-wand](https://github.com/A16Nights/antigravity-azure-wand) | Windows 桌面与网页低打扰操控台、独立输入 15 状态 AI 光标、套装画廊混搭与外部光标导入 |
| 🍃 **苍蓝流笺——拖拽发图与原生文件标签** | [antigravity-azure-drop](https://github.com/A16Nights/antigravity-azure-drop) | 零 `app.asar` 侵入、拖拽与粘贴插入原生文件标签、无损 PNG 截图落盘、图片缩略图灯箱与面包屑右键菜单 |
| 🔭 **苍蓝星瞳——多账号 Gemini 网页副脑** &nbsp;`Beta` | [antigravity-azure-lens](https://github.com/A16Nights/antigravity-azure-lens) | 1:1 原生双态 Gemini 侧栏、双标签物理隔离、多账号独立 Profile 自动检测、免跳转内部弹窗与 MCP 静默调研审阅 |

---

### 💡 灵感致谢

本项目为基于 Antigravity 插件协议独立设计与编写的原生实现，功能设计灵感源自：
- [dsh-soul-md](https://github.com/Scorp1o117/dsh-soul-md) —— 多人设卡、工作区覆盖及 `core.md` + `topics/*.md` 分层记忆理念

---

<div align="center">

📄 Released under the <a href="./LICENSE"><strong>MIT License</strong></a> · Crafted for <strong>Google Antigravity</strong>

</div>
