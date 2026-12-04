const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const config = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude.json'), 'utf8'));
const key = config.mcpServers?.stitch?.headers?.['X-Goog-Api-Key'];
if (!key) throw new Error('missing stitch key');

const files = [
  ['28b1e4d830714600be0571463ff0b04f', 'projects/7006834231583351517/files/3127949512800648886:download'],
  ['1971e835fc2a44a596fd2e7615b8fcf9', 'projects/7006834231583351517/files/12036883718464957498:download'],
  ['8ef1800730494f4a9e84e9518d74f8a2', 'projects/7006834231583351517/files/14280701029914560137:download'],
  ['fc4d669bd6cb458eb23cf24c2e8aaf10', 'projects/7006834231583351517/files/14401934286757303881:download'],
];
const dir = path.join(__dirname, 'stitch');
fs.mkdirSync(dir, { recursive: true });

(async () => {
  for (const [id, url] of files) {
    const response = await fetch(`https://stitch.googleapis.com/v1/${url}`, {
      headers: { 'X-Goog-Api-Key': key },
    });
    const text = await response.text();
    let html = text;
    try {
      const parsed = JSON.parse(text);
      html = parsed.htmlCode || parsed.dataString || parsed.html || text;
      if (parsed.dataString && parsed.mimeType && parsed.mimeType.includes('html')) {
        html = Buffer.from(parsed.dataString, 'base64').toString('utf8');
      }
    } catch {}
    const file = path.join(dir, `${id}.html`);
    fs.writeFileSync(file, html, 'utf8');
    console.log(id, response.status, response.headers.get('content-type'), html.length, file);
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
