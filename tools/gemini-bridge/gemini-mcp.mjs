import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { executeTask, runSerially, CDP_URL, DATA_DIR } from './gemini-bridge.mjs';

const server = new McpServer({
  name: 'gemini-local-bridge',
  version: '1.0.0',
});

server.tool(
  'gemini_web_health',
  '检查本地 Gemini 网页桥接配置与 Chrome CDP 调试端口是否可达',
  {},
  async () => {
    let cdpReachable = false;
    let cdpDetail = '';
    try {
      const resp = await fetch(`${CDP_URL}/json/version`);
      if (resp.ok) {
        const info = await resp.json();
        cdpReachable = true;
        cdpDetail = info.Browser || 'Chrome';
      } else {
        cdpDetail = `HTTP ${resp.status}`;
      }
    } catch (err) {
      cdpDetail = err.message;
    }

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              ok: cdpReachable,
              cdpUrl: CDP_URL,
              cdpDetail,
              dataDir: DATA_DIR,
            },
            null,
            2
          ),
        },
      ],
    };
  }
);

server.tool(
  'gemini_web_task',
  '将纯文本重任务（长文起草 draft、深度调研 research、初步分析 analysis）派发到本地已登录的 Chrome Gemini 网页端执行，落盘并返回结果',
  {
    type: z.enum(['draft', 'research', 'analysis']).describe('任务类型：draft（长文起草）、research（深度调研）、analysis（初步分析）'),
    prompt: z.string().min(1).describe('要派发给 Gemini 执行的纯文本任务内容'),
    timeoutMs: z.number().int().positive().optional().describe('可选超时时间（毫秒），默认 180000'),
  },
  async ({ type, prompt, timeoutMs }) => {
    const result = await runSerially(() => executeTask({ type, prompt, timeoutMs }));
    return {
      isError: !result.ok,
      content: [
        {
          type: 'text',
          text: JSON.stringify(result, null, 2),
        },
      ],
    };
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error(`[gemini-local-bridge] MCP stdio server started (CDP=${CDP_URL})`);
