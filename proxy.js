// Front door on :6080.
//  /            -> noVNC remote view (websockify on 6081, VNC password auth)
//  /healthz     -> plain health check (no secrets, no profile data)
//  /cdp/*       -> Chrome DevTools Protocol, only with X-CDP-Token header
//                  matching CDP_TOKEN env. Without the env set, CDP stays closed.
const http = require('http');
const fs = require('fs');
const httpProxy = require('http-proxy');

const PORT = process.env.PORT || 6080;
const CDP_TOKEN = process.env.CDP_TOKEN || '';
const proxy = httpProxy.createProxyServer({ ws: true, changeOrigin: false });
proxy.on('error', (err, req, res) => {
  if (res && res.writeHead) { res.writeHead(502); res.end('upstream unavailable'); }
});

function bootCount() {
  try { return fs.readFileSync('/data/boot-count', 'utf8').trim(); } catch { return '?'; }
}

const server = http.createServer((req, res) => {
  if (req.url === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, boot: bootCount(), cdp: CDP_TOKEN ? 'token' : 'closed' }));
    return;
  }
  if (req.url.startsWith('/cdp/') || req.url === '/cdp') {
    if (!CDP_TOKEN || req.headers['x-cdp-token'] !== CDP_TOKEN) {
      res.writeHead(403); res.end('forbidden'); return;
    }
    req.url = req.url.slice(4) || '/';
    proxy.web(req, res, { target: 'http://127.0.0.1:9222' });
    return;
  }
  proxy.web(req, res, { target: 'http://127.0.0.1:6081' });
});

server.on('upgrade', (req, socket, head) => {
  if (req.url.startsWith('/cdp/')) {
    if (!CDP_TOKEN || req.headers['x-cdp-token'] !== CDP_TOKEN) { socket.destroy(); return; }
    req.url = req.url.slice(4);
    proxy.ws(req, socket, head, { target: 'http://127.0.0.1:9222' });
    return;
  }
  proxy.ws(req, socket, head, { target: 'http://127.0.0.1:6081' });
});

server.listen(PORT, () => console.log('front door on', PORT));
