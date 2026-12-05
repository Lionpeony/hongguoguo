// 一次性移植：把 Stitch 导出的 code.html 三页 -> React 组件（body HTML + 原行为脚本）
import fs from 'fs';

const BASE = 'F:/AI/红果电脑端/下载设计稿/三页定稿/stitch_migrated_copy_of';
const OUT = 'F:/AI/红果电脑端/hongguo-drama-二创/src/components';
const DESIGN = OUT + '/design';
fs.mkdirSync(DESIGN, { recursive: true });

function port(srcFile, name, compName, wire) {
  const h = fs.readFileSync(srcFile, 'utf8');
  const styleM = h.match(/<style>([\s\S]*?)<\/style>/i);
  const css = styleM ? styleM[1] : '';
  const bodyM = h.match(/<body([^>]*)>/i);
  const bodyAttrs = bodyM ? bodyM[1] : '';
  const clsM = bodyAttrs.match(/class="([^"]*)"/i);
  const bodyClass = clsM ? clsM[1] : '';
  const bStart = bodyM ? bodyM.index + bodyM[0].length : 0;
  const bEnd = h.lastIndexOf('</body>');
  let inner = h.slice(bStart, bEnd);
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  const scripts = [];
  let m;
  while ((m = scriptRe.exec(h))) {
    const attrs = m[1] || '';
    const body = m[2] || '';
    if (/\bsrc=/i.test(attrs)) continue;
    if (/tailwind-config/i.test(attrs)) continue;
    if (/tailwind\.config\s*=/.test(body)) continue;
    scripts.push(body);
  }
  inner = inner.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');

  const bodyHtmlFile = `${name}.body.html`;
  const cssFile = `${name}.css`;
  fs.writeFileSync(`${DESIGN}/${bodyHtmlFile}`, inner);
  fs.writeFileSync(`${DESIGN}/${cssFile}`, css);

  const scriptCode = scripts.join('\n;\n');
  const comp = `import React, { useEffect, useRef } from 'react';
import bodyHtml from './design/${bodyHtmlFile}?raw';
import pageCss from './design/${cssFile}?raw';

function runDesignScript() {
${scriptCode}
}

export default function ${compName}({ onNavigate }) {
  const ref = useRef(null);
  useEffect(() => {
    try { runDesignScript(); } catch (e) { console.error('[${name}] design script error', e); }
    ${wire}
  }, []);
  return (
    <>
      <style>{pageCss}</style>
      <div ref={ref} className="${bodyClass}" style={{ width: '100vw', height: '100vh', minHeight: 0, overflow: 'hidden' }} dangerouslySetInnerHTML={{ __html: bodyHtml }} />
    </>
  );
}
`;
  fs.writeFileSync(`${OUT}/${compName}.jsx`, comp);
  console.log(`ported ${name}: css ${css.length}b, body ${inner.length}b, scripts ${scripts.length} (${scriptCode.length}b) -> ${compName}.jsx`);
}

const feedWire = `
    const go = (p) => { if (typeof onNavigate === 'function') onNavigate(p); };
    document.querySelectorAll('a[href="#detail"], .detail-trigger').forEach(el => el.addEventListener('click', (e) => { e.preventDefault(); go('detail'); }));
    document.querySelectorAll('button').forEach(el => { if ((el.textContent||'').includes('观看正片全集')) el.addEventListener('click', () => go('player')); });
`;
const detailWire = `
    const go = (p) => { if (typeof onNavigate === 'function') onNavigate(p); };
    document.querySelectorAll('#btn-back, .btn-back').forEach(el => el.addEventListener('click', () => go('recommend')));
    document.querySelectorAll('#btn-hero-play, button').forEach(el => { const t=(el.textContent||''); if (t.includes('继续播放') || t.includes('观看正片全集')) el.addEventListener('click', () => go('player')); });
`;

port(BASE + '/_3/code.html', 'feed', 'DesignFeed', feedWire);
port(BASE + '/_2/code.html', 'detail', 'SeriesDetail', detailWire);
