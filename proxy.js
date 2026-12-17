// Front door on :6080.
//  /            -> landing page: choose Desktop or Mobile view
//  /view/:mode  -> switch viewport (Basic auth, password = VNC_PASSWORD)
//  /vnc.html    -> noVNC remote view (websockify 6081, VNC password auth)
//  /healthz     -> health check (no secrets, no profile data)
//  /cdp/*       -> CDP, only with X-CDP-Token header matching CDP_TOKEN env
const http = require('http');
const fs = require('fs');
const { execFile } = require('child_process');
const httpProxy = require('http-proxy');
const backup = require('./backup');

const PORT = process.env.PORT || 6080;
const CDP_TOKEN = process.env.CDP_TOKEN || '';
const VNC_PASSWORD = process.env.VNC_PASSWORD || '';
const proxy = httpProxy.createProxyServer({ ws: true, changeOrigin: false });
proxy.on('error', (err, req, res) => {
  if (res && res.writeHead) { res.writeHead(502); res.end('upstream unavailable'); }
});

const read = (f, d) => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return d; } };
const MOBILE_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

function cdpSend(wsUrl, calls) {
  return new Promise((resolve, reject) => {
    const WebSocket = require('ws');
    const ws = new WebSocket(wsUrl);
    let id = 0; const pending = new Map(); const results = [];
    const timer = setTimeout(() => { try { ws.close(); } catch {} reject(new Error('cdp timeout')); }, 8000);
    ws.on('open', async () => {
      try {
        for (const [method, params] of calls) {
          const myId = ++id;
          const done = new Promise(r => pending.set(myId, r));
          ws.send(JSON.stringify({ id: myId, method, params: params || {} }));
          results.push(await done);
        }
        clearTimeout(timer); ws.close(); resolve(results);
      } catch (e) { clearTimeout(timer); reject(e); }
    });
    ws.on('message', data => {
      try { const m = JSON.parse(data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } } catch {}
    });
    ws.on('error', e => { clearTimeout(timer); reject(e); });
  });
}

async function setView(mode) {
  const mobile = mode === 'mobile';
  await new Promise(r => execFile('xrandr', ['--fb', mobile ? '430x932' : '1280x800'],
    { env: { ...process.env, DISPLAY: ':99' } }, () => r()));
  const list = await new Promise((resolve, reject) => {
    http.get('http://127.0.0.1:9222/json/list', res => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
  const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
  if (!page) throw new Error('no page target');
  const calls = [['Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }], ...(mobile ? [
    ['Emulation.setDeviceMetricsOverride', { width: 412, height: 915, deviceScaleFactor: 2.625, mobile: true }],
    ['Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }],
    ['Network.setUserAgentOverride', { userAgent: MOBILE_UA }],
  ] : [
    ['Emulation.clearDeviceMetricsOverride', {}],
    ['Emulation.setTouchEmulationEnabled', { enabled: false }],
    ['Network.setUserAgentOverride', { userAgent: '' }],
  ])];
  try {
    const [win] = await cdpSend(page.webSocketDebuggerUrl,
      [['Browser.getWindowForTarget', { targetId: page.id }]]);
    if (win && win.result && win.result.windowId) {
      calls.push(['Browser.setWindowBounds', {
        windowId: win.result.windowId,
        bounds: { left: 0, top: 0, width: mobile ? 430 : 1280, height: mobile ? 932 : 800, windowState: 'normal' },
      }]);
    }
  } catch {}
  await cdpSend(page.webSocketDebuggerUrl, calls);
  fs.writeFileSync('/data/view-mode', mode);
}

function authorized(req) {
  if (!VNC_PASSWORD) return false;
  const h = req.headers.authorization || '';
  if (!h.startsWith('Basic ')) return false;
  const decoded = Buffer.from(h.slice(6), 'base64').toString();
  return decoded.slice(decoded.indexOf(':') + 1) === VNC_PASSWORD;
}

const LANDING = `<!doctype html><html lang="bn"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Repdoc Shared Browser</title>
<style>body{font-family:system-ui,sans-serif;background:#0B1424;color:#fff;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0}
main{text-align:center;padding:24px}h1{font-size:22px;margin:0 0 6px}p{color:#b9c4d6;margin:0 0 24px}
a{display:block;background:#fff;color:#0B1424;text-decoration:none;font-weight:700;font-size:18px;padding:18px 28px;border-radius:14px;margin:12px auto;max-width:320px}
a small{display:block;font-weight:400;font-size:13px;color:#5a6a82;margin-top:4px}</style></head>
<body><main><h1>Repdoc Shared Browser</h1><p>কোন ভিউতে খুলবেন?</p>
<a href="/view/mobile">মোবাইল ভিউ<small>Mobile view — ফোনের মাপে</small></a>
<a href="/view/desktop">ডেস্কটপ ভিউ<small>Desktop view — বড় স্ক্রিন</small></a>
</main></body></html>`;


// Idle sleep: after 10 minutes with no VNC client and no requests, freeze
// Chrome (SIGSTOP) so it uses ~0 CPU. Any view/VNC/CDP request wakes it.
let lastActive = Date.now();
let vncClients = 0;
let sleeping = false;
function chromeSignal(sig) {
  execFile('pkill', ['-' + sig, '-f', 'google-chrome|/opt/google/chrome'], () => {});
}
function wake() {
  lastActive = Date.now();
  if (sleeping) { sleeping = false; chromeSignal('CONT'); console.log('idle: Chrome woken'); return true; }
  return false;
}
setInterval(() => {
  if (!sleeping && vncClients === 0 && Date.now() - lastActive > 10 * 60 * 1000) {
    sleeping = true;
    chromeSignal('STOP');
    console.log('idle: Chrome frozen (SIGSTOP)');
    backup.backup('idle');
  }
}, 60 * 1000);

const server = http.createServer(async (req, res) => {
  const url = req.url.split('?')[0];
  const woke = url !== '/healthz' ? wake() : false;
  if (woke) await new Promise(r => setTimeout(r, 800));
  if (url === '/healthz') {
    let persistence = {};
    try { persistence = JSON.parse(fs.readFileSync('/data/persistence.json', 'utf8')); } catch {}
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true, boot: read('/data/boot-count', '?'),
      cdp: CDP_TOKEN ? 'token' : 'closed', view: read('/data/view-mode', 'desktop'), sleeping, vncClients,
      persistence: { ...persistence, ...backup.status() },
    }));
    return;
  }
  if (url === '/' || url === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(LANDING);
    return;
  }
  if (url === '/view/mobile' || url === '/view/desktop') {
    if (!authorized(req)) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Repdoc Shared Browser"' });
      res.end('password required');
      return;
    }
    try { await setView(url.endsWith('mobile') ? 'mobile' : 'desktop'); }
    catch (e) { console.log('setView failed:', e.message); }
    res.writeHead(302, { Location: '/vnc.html?autoconnect=true&resize=scale&reconnect=true&quality=4&compression=9' });
    res.end();
    return;
  }
  if (url.startsWith('/cdp/') || url === '/cdp') {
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
  wake();
  vncClients++;
  socket.on('close', () => { vncClients = Math.max(0, vncClients - 1); lastActive = Date.now(); });
  proxy.ws(req, socket, head, { target: 'http://127.0.0.1:6081' });
});

server.listen(PORT, () => console.log('front door on', PORT));

setTimeout(() => backup.backup('boot'), 60000);
setInterval(() => { if (!sleeping) backup.backup('interval'); }, 5 * 60 * 1000);
let shuttingDown = false;
async function shutdown(sig) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(sig, '- backing up profile before exit');
  if (sleeping) { sleeping = false; chromeSignal('CONT'); }
  await backup.backup('shutdown');
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
