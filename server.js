const http = require('node:http');
const { randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const html = readFileSync(path.join(__dirname, 'index.html'));
const rooms = new Map();
const fresh = () => ({ key: randomBytes(24).toString('hex'), last: Date.now(), data: null });
setInterval(() => {
  for (const [code, room] of rooms) if (Date.now() - Math.max(room.host.last, room.guest?.last || 0) > 120_000) rooms.delete(code);
}, 30_000).unref();

http.createServer(async (req, res) => {
  const json = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
  };
  if (req.method === 'GET' && ['/', '/index.html'].includes(req.url)) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(html);
  }
  if (req.method !== 'POST' || !['/rooms/create', '/rooms/join', '/rooms/sync'].includes(req.url)) return json(404, { error: 'Not found' });
  if (req.headers.origin && ![ `https://${req.headers.host}`, `http://${req.headers.host}` ].includes(req.headers.origin)) return json(403, { error: 'Invalid origin' });
  if (Number(req.headers['content-length']) > 32768) return json(413, { error: 'Request too large' });
  let body;
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 32768) { json(413, { error: 'Request too large' }); return; }
      chunks.push(chunk);
    }
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error();
  } catch { return json(400, { error: 'Invalid JSON' }); }
  if (req.url === '/rooms/create') {
    if (rooms.size >= 256) return json(503, { error: 'Room capacity reached' });
    let code;
    do { code = randomBytes(3).toString('hex').toUpperCase(); } while (rooms.has(code));
    const host = fresh();
    rooms.set(code, { host, guest: null });
    return json(200, { code, key: host.key });
  }
  const { code, key, data } = body;
  const room = rooms.get(code);
  if (!room) return json(404, { error: 'Room not found' });
  if (req.url === '/rooms/join') {
    if (room.guest) return json(409, { error: 'Room is full' });
    if (Date.now() - room.host.last > 15_000) return json(409, { error: 'Host is offline' });
    room.guest = fresh();
    return json(200, { code, key: room.guest.key });
  }
  const isHost = key === room.host.key;
  if (!isHost && (!room.guest || key !== room.guest.key)) return json(403, { error: 'Invalid room key' });
  const self = isHost ? room.host : room.guest;
  const peer = isHost ? room.guest : room.host;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return json(400, { error: 'Invalid player state' });
  self.last = Date.now();
  self.data = isHost ? { pose: data.pose, match: data.match } : { pose: data.pose, shots: data.shots };
  const connected = !!peer && Date.now() - peer.last < 5000;
  return json(200, { connected, peer: connected ? peer.data : null });
}).listen(Number(process.env.PORT || 3000), '0.0.0.0', () => console.log(`Game listening on port ${process.env.PORT || 3000}`));
