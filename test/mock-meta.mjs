// local stand-in for graph.facebook.com — records calls, validates shapes like Meta does
import http from 'node:http';
const log = []; let mode = {}; let polls = {};
const send = (res, code, j) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
const err = (res, msg, code = 400) => send(res, code, { error: { message: msg, type: 'OAuthException', code: 100 } });
async function fetchMedia(url) {
  const h = await fetch(url, { method: 'HEAD' });
  const g = await fetch(url);
  const buf = Buffer.from(await g.arrayBuffer());
  return { head: h.status, get: g.status, type: g.headers.get('content-type'), size: buf.length, ftyp: buf.slice(4, 8).toString() };
}
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  let body = ''; for await (const c of req) body += c;
  const j = body ? JSON.parse(body) : {};
  if (u.pathname === '/log') return send(res, 200, log);
  if (u.pathname === '/mode') { mode = j; log.length = 0; polls = {}; return send(res, 200, { ok: true }); }
  const entry = { method: req.method, path: u.pathname, query: u.search, auth: req.headers.authorization ? 'bearer' : 'none', body: j };
  log.push(entry);
  if (req.headers.authorization !== 'Bearer TEST_TOKEN') return err(res, 'Invalid OAuth access token', 401);
  const parts = u.pathname.split('/').filter(Boolean); // [v21.0, id, edge]
  const [, id, edge] = parts;
  if (edge === 'videos' && req.method === 'POST') {
    if (!j.file_url) return err(res, 'file_url required');
    entry.media = await fetchMedia(j.file_url);
    if (entry.media.get !== 200 || entry.media.head !== 200) return err(res, 'Could not download video');
    return send(res, 200, { id: 'fbvid_' + log.length });
  }
  if (edge === 'photos' && req.method === 'POST') return send(res, 200, { id: 'fbph', post_id: 'page_fbph' });
  if (edge === 'media' && req.method === 'POST') {
    if (!['REELS', 'STORIES'].includes(j.media_type) && j.video_url) return err(res, 'media_type must be REELS or STORIES');
    entry.media = await fetchMedia(j.video_url || j.image_url);
    return send(res, 200, { id: 'cont_' + log.length });
  }
  if (id?.startsWith('cont_') && req.method === 'GET') {
    polls[id] = (polls[id] || 0) + 1;
    if (mode.ig_never_ready) return send(res, 200, { status_code: 'IN_PROGRESS', id });
    if (mode.ig_error) return send(res, 200, { status_code: 'ERROR', status: 'Error: unsupported codec', id });
    return send(res, 200, { status_code: polls[id] >= 2 ? 'FINISHED' : 'IN_PROGRESS', id });
  }
  if (edge === 'media_publish' && req.method === 'POST') {
    if (mode.fail_publish_once) { mode.fail_publish_once = false; return err(res, 'Temporary error', 500); }
    return send(res, 200, { id: 'igmedia_' + log.length });
  }
  if (edge === 'messages' && req.method === 'POST') {
    if (j.messaging_product !== 'whatsapp' || !/^\d{10,15}$/.test(j.to || '')) return err(res, 'invalid recipient');
    if (j.type === 'template') {
      const comps = j.template?.components || [];
      for (const c of comps) for (const p of c.parameters || []) if (/[\n\t]| {5,}/.test(p.text)) return err(res, 'Param text cannot have new-line/tab characters or more than 4 consecutive spaces');
      return send(res, 200, { messaging_product: 'whatsapp', messages: [{ id: 'wamid.' + log.length }] });
    }
    return err(res, 'Re-engagement message: more than 24 hours have passed since the customer last replied', 400);
  }
  err(res, 'Unknown path ' + u.pathname, 404);
}).listen(4199, () => console.log('mock meta :4199'));
