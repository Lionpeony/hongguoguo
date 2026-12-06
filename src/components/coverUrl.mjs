// 把各来源的封面统一规整到可用的 p3 640px 版本，避免 p6 / HEIC 直链加载失败。
export const normalizeCover = (url) => {
  if (!url || typeof url !== 'string') return '';
  try {
    const parsed = new URL(url);
    if (!/(^|\.)(byteimg\.com|fqnovelpic\.com)$/i.test(parsed.hostname)) return url;
    const base = parsed.pathname.split('~', 1)[0];
    return `https://p3-novel.byteimg.com${base}~tplv-shrink:640:0.image`;
  } catch { return url; }
};
