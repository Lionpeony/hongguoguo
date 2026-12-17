import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CDP_URL = process.env.GEMINI_CDP_URL || 'http://127.0.0.1:9222';
const PORT = Number(process.env.GEMINI_BRIDGE_PORT || 3899);
const DATA_DIR = path.resolve(process.env.GEMINI_DATA_DIR || path.join(__dirname, 'gemini-bridge-data', 'results'));
const DEFAULT_TIMEOUT_MS = Number(process.env.GEMINI_TIMEOUT_MS || 180_000);

const TASK_PRESETS = {
  draft: '【任务类型：长文起草】请直接输出结构清晰、内容完整的 Markdown 正文，避免无关寒暄：\n\n',
  research: '【任务类型：深度调研】请按背景、核心维度对比、关键结论与局限性分节输出纯文本 Markdown：\n\n',
  analysis: '【任务类型：初步分析】请提炼核心要点、潜在风险与可执行建议，条理清晰地输出：\n\n',
};

// 单机单浏览器串行锁：防止多请求同时操作同一个 Gemini 页面
let queueTail = Promise.resolve();
function runSerially(fn) {
  const next = queueTail.then(fn, fn);
  queueTail = next.catch(() => {});
  return next;
}

function makeTaskId(type) {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const rand = crypto.randomBytes(3).toString('hex');
  return {
    taskId: `${stamp}-${type}-${rand}`,
    dateDir: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
  };
}

function saveResult({ taskId, dateDir, type, status, durationMs, content, error }) {
  const dir = path.join(DATA_DIR, dateDir);
  fs.mkdirSync(dir, { recursive: true });

  if (status === 'SUCCESS') {
    const filePath = path.join(dir, `${taskId}.md`);
    const body = [
      '---',
      `task_id: ${taskId}`,
      `type: ${type}`,
      `status: ${status}`,
      `created_at: ${new Date().toISOString()}`,
      `duration_ms: ${durationMs}`,
      '---',
      '',
      content,
      '',
    ].join('\n');
    fs.writeFileSync(filePath, body, 'utf8');
    return filePath;
  }

  const errPath = path.join(dir, `${taskId}.err.json`);
  fs.writeFileSync(
    errPath,
    JSON.stringify(
      {
        task_id: taskId,
        type,
        status,
        created_at: new Date().toISOString(),
        duration_ms: durationMs,
        error,
        partial_content: content || '',
      },
      null,
      2
    ),
    'utf8'
  );
  return errPath;
}

async function getGeminiPage(browser) {
  const context = browser.contexts()[0];
  if (!context) {
    throw Object.assign(new Error('未找到可用的 Chrome 上下文，请确认已打开 Chrome 窗口'), {
      code: 'CDP_DISCONNECTED',
    });
  }

  let page = context.pages().find((p) => p.url().startsWith('https://gemini.google.com'));
  if (!page) {
    page = await context.newPage();
    await page.goto('https://gemini.google.com/app', { waitUntil: 'domcontentloaded', timeout: 30_000 });
  } else {
    await page.bringToFront();
  }
  await page.waitForTimeout(1000);

  const url = page.url();
  if (url.includes('accounts.google.com') || url.includes('sorry/index')) {
    throw Object.assign(new Error('Gemini 会话未登录或需要人机验证，请在本地 Chrome 窗口手动登录后重试'), {
      code: 'AUTH_REQUIRED',
    });
  }
  return page;
}

async function readLatestResponseText(page) {
  return page.evaluate(() => {
    const candidates = document.querySelectorAll('model-response, .model-response-text, message-content');
    if (!candidates.length) return '';
    const last = candidates[candidates.length - 1];
    return (last.innerText || last.textContent || '').trim();
  });
}

async function isGenerating(page) {
  return page.evaluate(() => {
    return Boolean(document.querySelector('button[aria-label*="Stop"], button[aria-label*="停止"], .stop-icon'));
  });
}

async function executeTask({ type = 'analysis', prompt, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  if (!TASK_PRESETS[type]) {
    throw Object.assign(
      new Error(`不支持的任务类型: ${type}，可选值: ${Object.keys(TASK_PRESETS).join(', ')}`),
      { code: 'BAD_REQUEST' }
    );
  }
  if (!prompt || !String(prompt).trim()) {
    throw Object.assign(new Error('prompt 不能为空'), { code: 'BAD_REQUEST' });
  }

  const startedAt = Date.now();
  const { taskId, dateDir } = makeTaskId(type);
  const fullPrompt = `${TASK_PRESETS[type]}${String(prompt).trim()}`;
  let browser;
  let partialText = '';

  try {
    try {
      browser = await chromium.connectOverCDP(CDP_URL);
    } catch (e) {
      throw Object.assign(new Error(`无法连接本地 Chrome CDP (${CDP_URL}): ${e.message}`), {
        code: 'CDP_DISCONNECTED',
      });
    }

    const page = await getGeminiPage(browser);

    const newChatBtn = page.locator('a[href*="/app"], button[aria-label*="New chat"], button[aria-label*="新对话"]').first();
    if (await newChatBtn.count().catch(() => 0)) {
      await newChatBtn.click().catch(() => {});
      await page.waitForTimeout(800);
    }

    const input = page.locator('rich-textarea [contenteditable="true"], div[contenteditable="true"][role="textbox"]').first();
    try {
      await input.waitFor({ state: 'visible', timeout: 10_000 });
    } catch {
      throw Object.assign(new Error('未找到 Gemini 输入框，可能页面未完全加载或 DOM 结构已变更'), {
        code: 'SELECTOR_NOT_FOUND',
      });
    }

    const prevText = await readLatestResponseText(page);
    await input.click();
    await input.fill(fullPrompt);
    await page.waitForTimeout(300);
    await page.keyboard.press('Enter');

    const deadline = startedAt + timeoutMs;
    let stableCount = 0;
    let lastText = '';

    while (Date.now() < deadline) {
      await page.waitForTimeout(1500);
      if (page.url().includes('accounts.google.com')) {
        throw Object.assign(new Error('执行期间登录态失效，请重新登录 Chrome'), { code: 'AUTH_REQUIRED' });
      }

      const currentText = await readLatestResponseText(page);
      if (currentText && currentText !== prevText) {
        partialText = currentText;
      }

      const busy = await isGenerating(page);
      if (!busy && partialText && partialText === lastText) {
        stableCount += 1;
        if (stableCount >= 2) {
          const durationMs = Date.now() - startedAt;
          const filePath = saveResult({ taskId, dateDir, type, status: 'SUCCESS', durationMs, content: partialText });
          return { ok: true, taskId, type, status: 'SUCCESS', durationMs, filePath, content: partialText };
        }
      } else {
        stableCount = 0;
      }
      lastText = partialText;
    }

    throw Object.assign(new Error(`等待 Gemini 生成完成超时 (${timeoutMs}ms)`), { code: 'TIMEOUT' });
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    const status = err.code || 'PAGE_ERROR';
    const filePath = saveResult({
      taskId,
      dateDir,
      type,
      status,
      durationMs,
      content: partialText,
      error: err.message,
    });
    return { ok: false, taskId, type, status, durationMs, filePath, error: err.message };
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

export { executeTask, runSerially, CDP_URL, DATA_DIR, TASK_PRESETS };

const isDirectRun =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  // 入口 1：CLI 单次调用
  const args = process.argv.slice(2);
  if (args.includes('--prompt')) {
    const getArg = (flag, fallback) => {
      const idx = args.indexOf(flag);
      return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
    };
    const type = getArg('--type', 'analysis');
    const prompt = getArg('--prompt', '');
    const result = await runSerially(() => executeTask({ type, prompt }));
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.ok ? 0 : 1);
  }

  // 入口 2：常驻本地 HTTP 服务
  const server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: true, cdp: CDP_URL, dataDir: DATA_DIR }));
    }

    if (req.method === 'POST' && req.url === '/run') {
      let raw = '';
      req.on('data', (chunk) => {
        raw += chunk;
      });
      req.on('end', async () => {
        try {
          const body = JSON.parse(raw || '{}');
          const result = await runSerially(() => executeTask(body));
          res.writeHead(result.ok ? 200 : result.status === 'BAD_REQUEST' ? 400 : 500, {
            'Content-Type': 'application/json; charset=utf-8',
          });
          res.end(JSON.stringify(result));
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, status: 'BAD_REQUEST', error: e.message }));
        }
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: 'Not Found' }));
  });

  server.listen(PORT, '127.0.0.1', () => {
    console.log(`Gemini Local Bridge listening on http://127.0.0.1:${PORT}`);
  });
}
