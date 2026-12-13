#!/usr/bin/env node
import { getSidebarToolDefinition, getSidebarResourceDefinition, getSidebarResourceUri, handleSidebarToolCall, buildSidebarResourceReadResult } from "./lib/sidebar-nav.mjs";
import readline from "node:readline";
import { SoulStore } from "./lib/store.mjs";

const store = new SoulStore();

const TOOLS = [
  {
    name: "soul_list",
    description: "列出所有人设卡、当前默认卡、工作区绑定和记忆设置。",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "soul_read",
    description: "读取指定人设卡或当前默认人设卡的完整 Markdown 内容。",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "人设卡名称，不填则读取当前默认人设卡" }
      }
    }
  },
  {
    name: "soul_update",
    description: "创建或更新一张人设卡的内容，并自动同步到当前生效的规则文件。",
    inputSchema: {
      type: "object",
      required: ["name", "content"],
      properties: {
        name: { type: "string", description: "人设卡名称" },
        content: { type: "string", description: "完整的人设卡 Markdown 内容" }
      }
    }
  },
  {
    name: "soul_delete",
    description: "删除指定人设卡。",
    inputSchema: {
      type: "object",
      required: ["name"],
      properties: {
        name: { type: "string", description: "要删除的人设卡名称" }
      }
    }
  },
  {
    name: "soul_switch",
    description: "切换全局、工作区或单会话人设，或暂停、恢复、重锚指定会话。",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "目标卡名；__none__ 禁用，__inherit__ 取消工作区或会话覆盖" },
        workspace: { type: "string", description: "工作区绝对路径；兼容仅传 workspace 的工作区切换" },
        scope: { type: "string", enum: ["global", "workspace", "conversation"], default: "global" },
        conversationId: { type: "string", description: "会话绑定、暂停或重锚时必填" },
        pause: { type: "boolean", description: "true 暂停会话人设，false 恢复，无需 name" },
        reanchor: { type: "boolean", description: "true 让指定会话下一轮重新定锚，无需 name" }
      }
    }
  },
  {
    name: "soul_memory_toggle",
    description: "按人设卡单独开启或关闭长期文件记忆。",
    inputSchema: {
      type: "object",
      required: ["card"],
      properties: {
        card: { type: "string", description: "人设卡名称" },
        enabled: { type: "boolean", description: "true 开启，false 关闭；省略则切换状态" }
      }
    }
  },
  {
    name: "memory_read",
    description: "读取分层文件记忆（core.md 或 topics/<topic>.md），不传 topic 时返回 core.md 以及全部主题索引。",
    inputSchema: {
      type: "object",
      properties: {
        topic: { type: "string", description: "主题名，'core' 读取核心记忆；留空则返回 core + 所有 topics 列表" },
        card: { type: "string", description: "可选：指定人设卡名称，默认当前默认卡" },
        scope: { type: "string", enum: ["persona", "global"], description: "可选：记忆作用域" }
      }
    }
  },
  {
    name: "memory_append",
    description: "向 core 或指定 topic 追加一条带日期标题（## YYYY-MM-DD HH:mm）的记忆，并自动同步核心记忆注入。",
    inputSchema: {
      type: "object",
      required: ["content"],
      properties: {
        topic: { type: "string", description: "目标主题名，默认 'core'" },
        heading: { type: "string", description: "可选的小节简短标题" },
        content: { type: "string", description: "要记录的记忆正文" },
        card: { type: "string", description: "可选：指定人设卡名称" },
        scope: { type: "string", enum: ["persona", "global"] }
      }
    }
  },
  {
    name: "memory_rewrite",
    description: "整理并重写 core 或指定 topic 的完整 Markdown 内容（用于合并去重、更新或精简过时结论；覆写前自动留存回收站快照）。",
    inputSchema: {
      type: "object",
      required: ["content"],
      properties: {
        topic: { type: "string", description: "目标主题名，默认 'core'" },
        content: { type: "string", description: "重写后的完整 Markdown 内容" },
        card: { type: "string", description: "可选：指定人设卡名称" },
        scope: { type: "string", enum: ["persona", "global"] }
      }
    }
  },
  {
    name: "memory_delete",
    description: "删除不再需要的过时 topics/<topic>.md 主题记忆文件（删除前自动存入 .trash/ 安全回收站，core.md 受保护不可删除）。",
    inputSchema: {
      type: "object",
      required: ["topic"],
      properties: {
        topic: { type: "string", description: "要删除的主题名（不可为 core）" },
        card: { type: "string", description: "可选：指定人设卡名称" },
        scope: { type: "string", enum: ["persona", "global"] }
      }
    }
  },
  {
    name: "memory_search",
    description: "按关键词检索 core.md 及所有 topics/*.md 记忆文件。",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: { type: "string", description: "检索关键词" },
        card: { type: "string", description: "可选：指定人设卡名称" },
        scope: { type: "string", enum: ["persona", "global"] }
      }
    }
  },
  {
    name: "memory_journal",
    description: "管理按月归档的温感相处手记流（journal/YYYY-MM.md）：支持追加手记、读取时间线、星标置顶约定或删除条目。",
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        action: { type: "string", enum: ["append", "list", "pin", "delete"], description: "操作类型：append 追加、list 列出、pin 切换置顶、delete 删除" },
        content: { type: "string", description: "action=append 时的手记正文（建议 1~4 句自然带温度的记录）" },
        tags: { type: "array", items: { type: "string" }, description: "可选标签数组：action=append 时绑定标签，action=list 时按标签多选筛选" },
        tagMode: { type: "string", enum: ["all", "any"], description: "action=list 配合 tags 时的多选匹配逻辑：all（全部匹配，默认）或 any（任一匹配）" },
        pinned: { type: "boolean", description: "可选：是否星标置顶（新会话开场优先唤醒，且受系统删除保护）" },
        id: { type: "string", description: "action=pin 或 delete 时的手记 ID" },
        month: { type: "string", description: "action=list 时按月份筛选（YYYY-MM）" },
        limit: { type: "number", description: "action=list 时最多返回条数" },
        pinnedOnly: { type: "boolean", description: "action=list 时是否仅返回星标条目" },
        card: { type: "string", description: "可选：指定人设卡名称" },
        scope: { type: "string", enum: ["persona", "global"] }
      }
    }
  }
];

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

function sendResponse(id, result) {
  send({ jsonrpc: "2.0", id, result });
}

function sendError(id, code, message, data) {
  send({ jsonrpc: "2.0", id, error: { code, message, ...(data !== undefined ? { data } : {}) } });
}

function dispatchTool(name, args = {}) {
  switch (name) {
    case "soul_list": {
      const { conversationCards, sessionControls, personaMode, reunionWhisper } = store.getConfig();
      return { ...store.listCards(), conversationCards, sessionControls, personaMode, reunionWhisper };
    }
    case "soul_read":
      return store.readCard(args.name);
    case "soul_update":
      return store.saveCard(args.name, args.content);
    case "soul_delete":
      return store.deleteCard(args.name);
    case "soul_switch": {
      const { conversationId, pause, reanchor } = args;
      if (pause !== undefined || reanchor === true) {
        const result = pause !== undefined ? store.setSessionPause(conversationId, pause) : null;
        return reanchor === true ? store.triggerSessionReanchor(conversationId) : result;
      }
      if (reanchor !== undefined && !args.name) throw new Error("请指定 name 或传入 reanchor=true");
      const scope = args.scope ?? (args.workspace ? "workspace" : "global");
      if (scope === "conversation") {
        if (!args.name) throw new Error("会话绑定需要 name，解绑请传 __inherit__");
        return store.setConversationCard(conversationId, args.name === "__inherit__" ? null : args.name);
      }
      if (scope === "workspace") {
        if (!args.workspace) throw new Error("工作区绑定需要 workspace");
        return store.setWorkspaceCard(args.workspace, args.name);
      }
      if (scope !== "global") throw new Error("无效的 scope");
      return store.setDefaultCard(args.name);
    }
    case "soul_memory_toggle":
      return store.toggleCardMemory(args.card, args.enabled);
    case "memory_read":
      if (!args.topic) {
        return store.listMemoryTopics(args.card, args.scope);
      }
      return store.memoryRead(args);
    case "memory_append":
      return store.memoryAppend(args);
    case "memory_rewrite": {
      const jcfg = store.getConfig()?.journal || {};
      if (jcfg.autonomousMode === "append_only") {
        throw new Error("当前为「自主记录（只增不删）」模式，禁止通过 MCP 覆写或删减已有记忆");
      }
      return store.memoryRewrite(args);
    }
    case "memory_delete": {
      const jcfg = store.getConfig()?.journal || {};
      if (jcfg.autonomousMode === "append_only") {
        throw new Error("当前为「自主记录（只增不删）」模式，禁止通过 MCP 删除主题记忆");
      }
      return store.memoryDeleteTopic(args);
    }
    case "memory_search":
      return store.memorySearch(args);
    case "memory_journal":
      switch (args.action) {
        case "list":
          return store.journalList(args);
        case "append":
          return store.journalAppend(args);
        case "pin":
          return store.journalTogglePin(args);
        case "delete": {
          const jcfg = store.getConfig()?.journal || {};
          if (jcfg.autonomousMode === "append_only") {
            throw new Error("当前为「自主记录（只增不删）」模式，禁止通过 MCP 删除手记");
          }
          return store.journalDelete({ ...args, force: false });
        }
        default:
          throw new Error(`Unsupported memory_journal action: ${args.action}`);
      }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }
  const { id, method, params } = req;
  if (id === undefined || id === null) {
    // Notification (e.g. notifications/initialized)
    return;
  }
  try {
    switch (method) {
      case "initialize":
        sendResponse(id, {
          protocolVersion: params?.protocolVersion || "2024-11-05",
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: "soul-md", version: "2.9.0" }
        });
        break;
      case "ping":
        sendResponse(id, {});
        break;
      case "tools/list": {
        const sbTool = getSidebarToolDefinition("soul-md");
        sendResponse(id, { tools: sbTool ? [...TOOLS, sbTool] : TOOLS });
        break;
      }
      case "resources/list": {
        const sbRes = getSidebarResourceDefinition("soul-md");
        sendResponse(id, { resources: sbRes ? [sbRes] : [] });
        break;
      }
      case "resources/read": {
        const uri = params?.uri;
        if (uri === getSidebarResourceUri("soul-md")) {
          sendResponse(id, buildSidebarResourceReadResult("soul-md"));
        } else {
          sendError(id, -32602, `Unknown resource: ${uri}`);
        }
        break;
      }
      case "tools/call": {
        const toolName = params?.name;
        if (toolName === "open_soul_md_ui") {
          sendResponse(id, handleSidebarToolCall("soul-md"));
          break;
        }
        const toolArgs = params?.arguments || {};
        try {
          const result = dispatchTool(toolName, toolArgs);
          sendResponse(id, {
            content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
            isError: false
          });
        } catch (err) {
          sendResponse(id, {
            content: [{ type: "text", text: `Error (${toolName}): ${err.message || String(err)}` }],
            isError: true
          });
        }
        break;
      }
      default:
        sendError(id, -32601, `Method not found: ${method}`);
    }
  } catch (err) {
    sendError(id, -32603, "Internal error", String(err));
  }
});
