const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { TOKEN, bearer, fakePrinter, postJson, request, spawnServer, startServer } = require('./helpers');

// Ce que cloudflared transmet pour une requête venue d'Internet.
const TUNNEL = { Host: 'print.example.test', 'Cf-Ray': 'test', 'Cf-Connecting-Ip': '203.0.113.7' };

test('le jeton ne sort jamais du serveur', async (t) => {
  const { port } = await startServer(t);
  const callers = {
    'visiteur du tunnel': TUNNEL,
    'poste du réseau qui annonce localhost': { Host: 'localhost' },
    'site web ouvert dans le navigateur': { Host: `localhost:${port}`, Origin: 'https://site.example.test' },
    'domaine rebasculé sur 127.0.0.1': { Host: `rebind.example.test:${port}` }
  };
  for (const [name, headers] of Object.entries(callers)) {
    for (const url of ['/api/auth-token', '/', '/health']) {
      const res = await request(port, { path: url, headers });
      assert.ok(!res.text.includes(TOKEN), `${name} : jeton reçu sur ${url}`);
    }
  }
});

test('un site web ne peut lire aucune réponse', async (t) => {
  const { port } = await startServer(t);
  const Origin = 'https://site.example.test';
  for (const url of ['/health', '/api/config', '/api/auth-token']) {
    const res = await request(port, { path: url, headers: { Origin } });
    assert.equal(res.headers['access-control-allow-origin'], undefined, url);
  }
  const preflight = await request(port, {
    method: 'OPTIONS',
    path: '/api/print',
    headers: { Origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization' }
  });
  assert.equal(preflight.headers['access-control-allow-origin'], undefined);
});

test('le jeton du tunnel ne permet pas de viser une autre machine du réseau', async (t) => {
  const printer = await fakePrinter(t);
  const other = await fakePrinter(t);
  const { port } = await startServer(t, { PRINTER_PORT: String(printer.port) });
  await postJson(port, '/api/config', { printerIp: '127.0.0.1', printerPort: other.port }, TUNNEL);
  await postJson(port, '/api/print', { zpl: 'GET / HTTP/1.0', printerIp: '127.0.0.1', printerPort: other.port }, TUNNEL);
  assert.equal(other.jobs.length, 0, 'une autre machine a reçu une connexion');
  assert.equal(printer.jobs.length, 1);
});

test('la gestion est fermée au tunnel et au DNS rebinding', async (t) => {
  const { port } = await startServer(t);
  const attempts = [TUNNEL, { ...TUNNEL, Host: 'localhost' }, { Host: `rebind.example.test:${port}` }];
  for (const headers of attempts) {
    for (const url of ['/', '/api/config', '/api/queue', '/api/scan-printers']) {
      const res = await request(port, { path: url, headers: { ...bearer(), ...headers } });
      assert.equal(res.status, 404, `${headers.Host} ${url}`);
    }
    assert.equal((await postJson(port, '/api/test', {}, headers)).status, 404);
  }
});

test('la configuration refuse une adresse invalide et ne peut pas réécrire .env', async (t) => {
  const { port, dataDir } = await startServer(t);
  const refused = [
    { printerIp: '192.168.1.50\nAUTH_TOKEN=choisi-par-un-tiers', printerPort: 9100 },
    { printerIp: 'intranet.example.test', printerPort: 9100 },
    { printerIp: '127.0.0.1', printerPort: 9100 },
    { printerIp: '169.254.169.254', printerPort: 80 },
    { printerIp: '8.8.8.8', printerPort: 9100 },
    { printerIp: { host: '192.168.1.50' }, printerPort: 9100 },
    { printerIp: '192.168.1.50', printerPort: 70000 },
    { printerIp: '192.168.1.50', printerPort: '9100\nHOST=0.0.0.0' }
  ];
  for (const body of refused) {
    assert.equal((await postJson(port, '/api/config', body)).status, 400, JSON.stringify(body));
  }
  assert.ok(!fs.existsSync(path.join(dataDir, '.env')));

  assert.equal((await postJson(port, '/api/config', { printerIp: '192.168.1.50', printerPort: 9100 })).status, 200);
  const saved = path.join(dataDir, '.env');
  assert.equal(fs.readFileSync(saved, 'utf8'), 'PRINTER_IP=192.168.1.50\nPRINTER_PORT=9100\n');
  if (process.platform !== 'win32') assert.equal(fs.statSync(saved).mode & 0o777, 0o600);
});

test('/health ne décrit pas le réseau du client', async (t) => {
  const { port } = await startServer(t, { PRINTER_IP: '192.168.77.88' });
  const res = await request(port, { path: '/health', headers: TUNNEL });
  assert.equal(res.status, 200);
  assert.equal(res.json.status, 'healthy');
  assert.ok(!res.text.includes('192.168.77.88'));
});

test('un échec d’impression ne révèle pas l’adresse visée', async (t) => {
  const { port } = await startServer(t, { PRINTER_PORT: '1', MAX_RETRIES: '1' });
  const res = await postJson(port, '/api/print', { zpl: '^XA^XZ' }, TUNNEL);
  assert.ok(!res.text.includes('127.0.0.1'));
  assert.equal(res.status, 502);
});

test('un corps envoyé sans jeton est refusé avant d’être lu', async (t) => {
  const { port } = await startServer(t);
  // JSON invalide : le lire donnerait 400 ou 500, le refuser avant donne 401.
  const res = await request(port, {
    method: 'POST', path: '/api/print', headers: { 'Content-Type': 'application/json' }, body: '{'
  });
  assert.equal(res.status, 401);
  assert.equal((await request(port, {
    method: 'POST', path: '/api/print', headers: { ...bearer(), 'Content-Type': 'application/json' }, body: '{'
  })).status, 400);
});

test('un jeton absent, faux ou mal présenté est refusé', async (t) => {
  const printer = await fakePrinter(t);
  const { port } = await startServer(t, { PRINTER_PORT: String(printer.port) });
  for (const Authorization of ['', 'Bearer', 'Bearer faux', `Bearer ${TOKEN}x`, `Basic ${TOKEN}`]) {
    assert.equal((await postJson(port, '/api/print', { zpl: '^XA^XZ' }, { Authorization })).status, 401);
  }
  assert.equal(printer.jobs.length, 0);
});

test('le serveur refuse de démarrer avec un jeton public ou trop court', async (t) => {
  for (const AUTH_TOKEN of ['your-secure-token-here', 'YOUR_TOKEN', 'court']) {
    const server = spawnServer(t, { AUTH_TOKEN, PORT: '0' });
    const timer = setTimeout(() => server.child.kill('SIGKILL'), 4000);
    const code = await server.exited;
    clearTimeout(timer);
    assert.equal(code, 1, `démarrage accepté avec « ${AUTH_TOKEN} »`);
  }
});

test('sans jeton configuré, le jeton créé reste le même après un redémarrage', async (t) => {
  const first = await startServer(t, { AUTH_TOKEN: '' });
  const envFile = path.join(first.dataDir, '.env');
  const token = /^AUTH_TOKEN=([0-9a-f]{64})$/m.exec(fs.readFileSync(envFile, 'utf8'))[1];
  assert.ok(!first.output.includes(token), 'jeton affiché dans la console');
  if (process.platform !== 'win32') assert.equal(fs.statSync(envFile).mode & 0o777, 0o600);
  first.child.kill('SIGTERM');
  await first.exited;

  const { port } = await startServer(t, { AUTH_TOKEN: '' }, first.dataDir);
  assert.equal((await request(port, { path: '/api/config', headers: bearer(token) })).status, 200);
});

test('les journaux ne gardent ni jeton, ni étiquette, ni métadonnées', async (t) => {
  const printer = await fakePrinter(t);
  const server = await startServer(t, { PRINTER_PORT: String(printer.port), LOG_LEVEL: 'debug' });
  await postJson(server.port, '/api/print', {
    zpl: '^XA^FDetiquette-privee^FS^XZ',
    jobId: 'x'.repeat(5000),
    metadata: { user: 'personne-fictive@example.test' }
  });
  await request(server.port, { path: `/api/config?token=${TOKEN}`, headers: bearer('jeton-errone-journal') });
  const logs = server.output;
  for (const secret of [TOKEN, 'jeton-errone-journal', 'etiquette-privee', 'personne-fictive', 'x'.repeat(200)]) {
    assert.ok(!logs.includes(secret), secret.slice(0, 40));
  }
});

test('la page de gestion interdit tout script intégré et tout cadre', async (t) => {
  const { port } = await startServer(t);
  const page = await request(port);
  assert.equal(page.status, 200);
  const policy = page.headers['content-security-policy'] || '';
  assert.match(policy, /script-src 'self'(;|$)/);
  assert.match(policy, /frame-ancestors 'none'/);
  assert.doesNotMatch(page.text, /<script>|\son\w+=/);
});

test('des requêtes malformées ne coupent pas le service', async (t) => {
  const { port } = await startServer(t);
  await request(port, { path: '/%' });
  await request(port, { path: '/..%2f..%2f.env' });
  for (const body of ['[]', '{"zpl":{}}', '{"zpl":""}', '{"zpl":["^XA"]}', '{"zpl":"^XA","jobId":{"a":1}}']) {
    await request(port, {
      method: 'POST', path: '/api/print', headers: { ...bearer(), 'Content-Type': 'application/json' }, body
    });
  }
  assert.equal((await request(port, { path: '/health' })).status, 200);
});
