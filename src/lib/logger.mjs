// 渲染层统一日志：统一前缀、级别与敏感字段脱敏。
// 只做轻量字符串/对象处理，不依赖主进程模块。
const SENSITIVE_KEY = /(token|cookie|password|passwd|authorization|secret|signature|sessionid|phone)/i;
const MAX_DEPTH = 4;

function mask(value) {
  const text = String(value);
  if (text.length <= 8) return '***';
  return `${text.slice(0, 4)}***${text.slice(-2)}`;
}

export function sanitizeLogValue(value, depth = 0) {
  if (value == null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') return value.length > 500 ? `${value.slice(0, 500)}…` : value;
  if (value instanceof Error) return { name: value.name, message: value.message, code: value.code };
  if (depth >= MAX_DEPTH) return '[object]';
  if (Array.isArray(value)) return value.map(item => sanitizeLogValue(item, depth + 1));
  if (typeof value === 'object') {
    const result = {};
    for (const [key, item] of Object.entries(value)) {
      result[key] = SENSITIVE_KEY.test(key) && item != null ? mask(item) : sanitizeLogValue(item, depth + 1);
    }
    return result;
  }
  return value;
}

export function createLogger(scope) {
  const prefix = `[${scope}]`;
  const write = (level, args) => {
    const method = console[level] || console.log;
    method(prefix, ...args.map(arg => sanitizeLogValue(arg)));
  };
  return {
    debug: (...args) => write('debug', args),
    info: (...args) => write('info', args),
    warn: (...args) => write('warn', args),
    error: (...args) => write('error', args),
  };
}
