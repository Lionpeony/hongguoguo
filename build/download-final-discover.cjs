const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const config = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude.json'), 'utf8'));
const key = config.mcpServers?.stitch?.headers?.['X-Goog-Api-Key'];
if (!key) throw new Error('missing stitch key');

const dir = path.join(__dirname, 'stitch-final');
fs.mkdirSync(dir, { recursive: true });

const jobs = [
  ['html', 'projects/7006834231583351517/files/d5e22630429a4e5da07efabfc99fdc67:download', 'discover.html'],
  ['png', 'projects/7006834231583351517/files/screenshot_000661d4090a5740073ac718df0febd3:download', 'discover.png'],
];

(async () => {
  for (const [kind, url, name] of jobs) {
    const response = await fetch(`https://stitch.googleapis.com/v1/${url}`, {
      headers: { 'X-Goog-Api-Key': key },
    });
    const ct = response.headers.get('content-type') || '';
    const buffer = Buffer.from(await response.arrayBuffer());
    const parsed = JSON.parse(buffer.toString('utf8'));
    if (kind === 'html') {
      const text = parsed.dataString || parsed.htmlCode || parsed.html || '';
      fs.writeFileSync(path.join(dir, name), text, 'utf8');
      console.log(kind, response.status, ct, text.length, name);
    } else {
      const image = Buffer.from(parsed.dataString, 'base64');
      fs.writeFileSync(path.join(dir, name), image);
      console.log(kind, response.status, ct, image.length, name);
    }
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
