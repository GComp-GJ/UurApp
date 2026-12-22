// Lokale testserver: serveert src/, stuurt /api/* naar de handlers met Azurite als opslag.
// Doet alsof je ingelogd bent met de rol eigenaar. NIET de echte beveiliging: die zit in
// staticwebapp.config.json (Azure) en in api/lib/auth.js.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { startAzurite } = require('./azurite');

const POORT = Number(process.env.PORT || 4280);
const ROOT = path.join(__dirname, '../src');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const PRINCIPAL = Buffer.from(JSON.stringify({ identityProvider: 'aad', userId: 'dev', userDetails: 'dev@lokaal', userRoles: ['anonymous', 'authenticated', 'eigenaar'] })).toString('base64');

(async () => {
  const stop = await startAzurite(Number(process.env.AZURITE_PORT || 10022));
  const { behandel } = require('../api/lib/handlers');
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    try {
      if (url.pathname.startsWith('/api/')) {
        let body;
        if (req.method === 'POST') {
          let ruw = ''; for await (const c of req) ruw += c;
          try { body = JSON.parse(ruw); } catch { res.writeHead(400, { 'content-type': 'application/json' }); return res.end('{"fout":"Ongeldige JSON."}'); }
        }
        const r = await behandel({ method: req.method, pad: url.pathname.slice(5), query: Object.fromEntries(url.searchParams), body, headers: { 'x-ms-client-principal': PRINCIPAL } });
        if (r.body !== undefined) { res.writeHead(r.status, r.headers || {}); return res.end(r.body); }
        res.writeHead(r.status, r.jsonBody !== undefined ? { 'content-type': 'application/json' } : {});
        return res.end(r.jsonBody !== undefined ? JSON.stringify(r.jsonBody) : undefined);
      }
      let bestand = path.normalize(path.join(ROOT, url.pathname === '/' ? 'index.html' : url.pathname));
      if (!bestand.startsWith(ROOT) || !fs.existsSync(bestand) || fs.statSync(bestand).isDirectory()) { res.writeHead(404); return res.end('404'); }
      res.writeHead(200, { 'content-type': TYPES[path.extname(bestand)] || 'application/octet-stream' });
      fs.createReadStream(bestand).pipe(res);
    } catch (e) {
      console.error(e);
      res.writeHead(500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ fout: e.message }));
    }
  });
  server.listen(POORT, () => console.log(`Dev-server op http://localhost:${POORT}`));
  const einde = () => { server.close(); stop(); process.exit(0); };
  process.on('SIGINT', einde); process.on('SIGTERM', einde);
})();
