// local helper for generating training plates: serves gen.html, saves posted JPEGs to OUT
const http = require('http'), fs = require('fs'), path = require('path');
const OUT = process.env.PLATE_OUT || path.join(__dirname, 'work', 'data');
fs.mkdirSync(path.join(OUT, 'img'), { recursive: true });
http.createServer((q, s) => {
  if (q.method === 'POST' && q.url.startsWith('/save')) {
    const out = q.url.includes('holdout') ? OUT + '_holdout' : OUT; fs.mkdirSync(path.join(out, 'img'), { recursive: true });
    let b = ''; q.on('data', (d) => (b += d)); q.on('end', () => {
      const items = JSON.parse(b); let rows = '';
      for (const it of items) { fs.writeFileSync(path.join(out, 'img', it.name), Buffer.from(it.data.split(',')[1], 'base64')); rows += `img/${it.name},${it.label},${it.split}\n`; }
      fs.appendFileSync(path.join(out, 'labels.csv'), rows); s.end('ok ' + items.length);
    }); return;
  }
  const f = path.join(__dirname, (q.url.split('?')[0] === '/' ? 'gen.html' : q.url.split('?')[0]));
  if (!f.startsWith(__dirname) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'Content-Type': f.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/javascript' }); fs.createReadStream(f).pipe(s);
}).listen(5298, () => console.log('ready 5298 →', OUT));
