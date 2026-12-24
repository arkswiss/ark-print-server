const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { bearer, fakePrinter, freePort, postJson, refusedStart, request, startServer } = require('./helpers');

const zplHeaders = { ...bearer(), 'Content-Type': 'application/x-zpl' };
const postZpl = (port, body) => request(port, { method: 'POST', path: '/api/print', headers: zplHeaders, body });

test('ark.stock peut envoyer du ZPL brut ou du JSON', async (t) => {
  const printer = await fakePrinter(t);
  const { port } = await startServer(t, { PRINTER_PORT: String(printer.port) });
  const label = '^XA^CI28^FDÉtiquette n° 1^FS^XZ';
  const raw = await postZpl(port, label);
  assert.equal(raw.status, 200);
  assert.match(raw.json.jobId, /^[0-9a-f-]{36}$/);
  assert.equal((await postJson(port, '/api/print', { zpl: label, jobId: 'job-1' })).json.jobId, 'job-1');
  assert.deepEqual(printer.jobs.map((job) => job.data), [label, label]);
});

test('le test de connexion d’ark.stock vérifie le jeton', async (t) => {
  const { port } = await startServer(t);
  const Host = 'print.example.test';
  assert.equal((await request(port, { path: '/api/health', headers: { Host, ...bearer() } })).status, 200);
  assert.equal((await request(port, { path: '/api/health', headers: { Host, ...bearer('faux') } })).status, 401);
});

test('un lot de 100 étiquettes avec logos arrive en entier', async (t) => {
  const printer = await fakePrinter(t);
  const { port } = await startServer(t, { PRINTER_PORT: String(printer.port) });
  const batch = `^XA^GFA,${'0F'.repeat(45000)}^FS^XZ\n`.repeat(100);
  assert.equal((await postZpl(port, batch)).status, 200);
  assert.equal(printer.jobs[0].data.length, batch.length);
  assert.equal((await postZpl(port, 'A'.repeat(11 * 1024 * 1024))).status, 413);
  assert.equal(printer.jobs.length, 1);
});

test('les étiquettes simultanées passent une par une', async (t) => {
  let open = 0;
  let most = 0;
  const printer = await fakePrinter(t, (socket) => {
    most = Math.max(most, ++open);
    socket.on('close', () => { open--; });
  });
  const { port } = await startServer(t, { PRINTER_PORT: String(printer.port) });
  const labels = ['^XA1^XZ', '^XA2^XZ', '^XA3^XZ', '^XA4^XZ'];
  const results = await Promise.all(labels.map((label) => postZpl(port, label)));
  assert.deepEqual(results.map((res) => res.status), [200, 200, 200, 200]);
  assert.deepEqual(printer.jobs.map((job) => job.data).sort(), labels);
  assert.equal(most, 1);
});

test('la file refuse les demandes en trop sans se bloquer', async (t) => {
  const printer = await fakePrinter(t, (socket) => socket.pause());
  const { port } = await startServer(t, { PRINTER_PORT: String(printer.port) });
  const results = await Promise.all(Array.from({ length: 40 }, () => postZpl(port, '^XA^XZ')));
  const refused = results.filter((res) => res.status === 503).length;
  assert.ok(refused >= 15, `${refused} refus`);
  assert.equal((await postZpl(port, '^XA^XZ')).status, 200);
});

test('une imprimante éteinte donne une erreur avant le délai d’ark.stock', async (t) => {
  // 192.0.2.1 est réservée à la documentation : personne n'y répond.
  const { port } = await startServer(t, { PRINTER_IP: '192.0.2.1' });
  const start = Date.now();
  const res = await postZpl(port, '^XA^XZ');
  assert.equal(res.status, 502);
  assert.equal(res.json.success, false);
  assert.ok(Date.now() - start < 12000);
});

test('une impression commencée n’est jamais relancée', async (t) => {
  const printer = await fakePrinter(t, (socket) => {
    socket.once('data', () => socket.resetAndDestroy());
  });
  const { port } = await startServer(t, { PRINTER_PORT: String(printer.port), RETRY_DELAY_MS: '10' });
  assert.equal((await postZpl(port, 'A'.repeat(5000000))).status, 502);
  await delay(300);
  assert.equal(printer.jobs.length, 1);
});

test('une demande abandonnée ne s’imprime pas plus tard', async (t) => {
  const printerPort = await freePort();
  const { port } = await startServer(t, { PRINTER_PORT: String(printerPort), RETRY_DELAY_MS: '1000' });
  const req = http.request({
    host: '127.0.0.1', port, method: 'POST', path: '/api/print', headers: zplHeaders, agent: false
  });
  req.on('error', () => {});
  req.end('^XA^XZ');
  await delay(300);
  req.destroy();

  let connections = 0;
  const printer = require('node:net').createServer((socket) => { connections++; socket.destroy(); });
  await new Promise((resolve) => printer.listen(printerPort, '127.0.0.1', resolve));
  t.after(() => printer.close());
  await delay(1500);
  assert.equal(connections, 0);
});

test('un lot encore en cours d’envoi n’est pas annoncé en échec', async (t) => {
  // Lit un peu à 4 s et 8 s, puis tout le reste à 13 s.
  const printer = await fakePrinter(t, (socket) => {
    socket.pause();
    for (const time of [4000, 8000]) {
      setTimeout(() => { socket.resume(); setImmediate(() => socket.pause()); }, time);
    }
    setTimeout(() => socket.resume(), 13000);
  });
  const { port } = await startServer(t, { PRINTER_PORT: String(printer.port) });
  const batch = 'A'.repeat(10000000);
  const res = await postZpl(port, batch);
  assert.equal(res.status, 202);
  assert.equal(res.json.success, true);
  await delay(3000);
  assert.equal(printer.jobs[0].data.length, batch.length);
});

test('la gestion locale fonctionne avec le jeton', async (t) => {
  const printer = await fakePrinter(t);
  const { port } = await startServer(t, { PRINTER_PORT: String(printer.port) });
  assert.equal((await request(port, { headers: { Host: `localhost:${port}` } })).status, 200);
  assert.equal((await request(port, { path: '/app.js' })).status, 200);
  assert.equal((await request(port, { path: '/api/config' })).status, 401);
  assert.equal((await request(port, { path: '/api/config', headers: bearer() })).json.config.printerPort, printer.port);
  assert.equal((await postJson(port, '/api/test', {})).status, 200);
  assert.match(printer.jobs[0].data, /TEST PRINT/);
  assert.equal((await request(port, { path: '/api/queue', headers: bearer() })).json.queue.completed, 1);
});

test('un poste réglé en USB est refusé au démarrage, avant la première étiquette', async (t) => {
  const { code, output, dataDir } = await refusedStart(t, { PRINTER_MODE: 'usb', AUTH_TOKEN: '' });
  assert.equal(code, 1);
  assert.match(output, /USB/);
  assert.ok(!fs.existsSync(path.join(dataDir, '.env')), 'aucun jeton ne doit être créé');
});

test('un nombre d’essais ou un délai trop grand n’empêche pas le démarrage', async (t) => {
  const { port } = await startServer(t, { MAX_RETRIES: '50', RETRY_DELAY_MS: '90000' });
  const { config } = (await request(port, { path: '/api/config', headers: bearer() })).json;
  assert.equal(config.maxRetries, 10);
  assert.equal(config.retryDelay, 60000);
});

test('une étiquette en cours se termine avant l’arrêt du service', async (t) => {
  const printer = await fakePrinter(t, (socket) => {
    socket.pause();
    setTimeout(() => socket.resume(), 1000);
  });
  const server = await startServer(t, { PRINTER_PORT: String(printer.port) });
  const label = 'A'.repeat(3000000);
  const pending = postZpl(server.port, label);
  await delay(400);
  server.child.kill('SIGTERM');
  assert.equal((await pending).status, 200);
  assert.equal(await server.exited, 0);
  assert.equal(printer.jobs[0].data.length, label.length);
});
