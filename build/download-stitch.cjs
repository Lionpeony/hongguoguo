const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const config = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude.json'), 'utf8'));
const key = config.mcpServers?.stitch?.headers?.['X-Goog-Api-Key'];
if (!key) throw new Error('missing stitch key');

const screens = [
  ['28b1e4d830714600be0571463ff0b04f', 'projects/7006834231583351517/files/12010328360200044462:download'],
  ['1971e835fc2a44a596fd2e7615b8fcf9', 'projects/7006834231583351517/files/1807172885428140257:download'],
  ['8ef1800730494f4a9e84e9518d74f8a2', 'projects/7006834231583351517/files/180223929830692170:download'],
  ['fc4d669bd6cb458eb23cf24c2e8aaf10', 'projects/7006834231583351517/files/16530709844971372516:download'],
];
const dir = path.join(__dirname, 'stitch');
fs.mkdirSync(dir, { recursive: true });

(async () => {
  for (const [id, url] of screens) {
    const response = await fetch(`https://stitch.googleapis.com/v1/${url}`, {
      headers: { 'X-Goog-Api-Key': key },
    });
    const buffer = Buffer.from(await response.arrayBuffer());
    const file = path.join(dir, `${id}.jpg`);
    fs.writeFileSync(file, buffer);
    console.log(id, response.status, response.headers.get('content-type'), buffer.length, file);
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
