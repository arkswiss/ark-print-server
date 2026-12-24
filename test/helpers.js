const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

// ARK_PRINT_TEST_ROOT permet de rejouer les tests sur une autre version du serveur.
const root = process.env.ARK_PRINT_TEST_ROOT || path.resolve(__dirname, '..');
const TOKEN = 'jeton-fictif-pour-les-tests-0123456789';

const listen = (server) => new Promise((resolve) => {
  server.listen(0, '127.0.0.1', () => resolve(server.address().port));
});

async function freePort() {
  const server = net.createServer();
  const port = await listen(server);
  await new Promise((resolve) => server.close(resolve));
  return port;
}

// Imprimante fictive : enregistre ce que chaque connexion envoie.
async function fakePrinter(t, onConnection) {
  const jobs = [];
  const server = net.createServer((socket) => {
    const job = { data: '', open: true };
    jobs.push(job);
    socket.on('data', (chunk) => { job.data += chunk; });
    socket.on('close', () => { job.open = false; });
    socket.on('error', () => {});
    if (onConnection) onConnection(socket, jobs);
  });
  const port = await listen(server);
  t.after(() => server.close());
  return { port, jobs };
}

function request(port, { method = 'GET', path: url = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: url, headers, agent: false }, (res) => {
      let text = '';
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(text); } catch { /* réponse non JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}

const bearer = (token = TOKEN) => ({ Authorization: `Bearer ${token}` });
const postJson = (port, url, body, headers = {}) => request(port, {
  method: 'POST',
  path: url,
  headers: { ...bearer(), 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify(body)
});

function spawnServer(t, env = {}, dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-print-'))) {
  const child = spawn(process.execPath, ['src/server.js'], {
    cwd: root,
    env: {
      PATH: process.env.PATH,
      HOST: '127.0.0.1',
      ARK_PRINT_DATA_DIR: dataDir,
      AUTH_TOKEN: TOKEN,
      PRINTER_IP: '127.0.0.1',
      ...env
    }
  });
  const server = { child, dataDir, output: '' };
  child.stdout.on('data', (chunk) => { server.output += chunk; });
  child.stderr.on('data', (chunk) => { server.output += chunk; });
  // « close » attend aussi la fin des messages, « exit » pourrait en perdre.
  server.exited = new Promise((resolve) => child.on('close', resolve));
  t.after(async () => {
    child.kill('SIGKILL');
    await server.exited;
  });
  return server;
}

async function startServer(t, env = {}, dataDir) {
  const port = await freePort();
  const server = spawnServer(t, { PORT: String(port), ...env }, dataDir);
  // Large, pour une machine très chargée : ce délai ne fait pas partie de ce qui est vérifié.
  for (const end = Date.now() + 30000; Date.now() < end;) {
    if (server.child.exitCode !== null) throw new Error(`Arrêt au démarrage : ${server.output}`);
    try {
      await request(port, { path: '/health' });
      return Object.assign(server, { port });
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  throw new Error(`Le serveur ne répond pas : ${server.output}`);
}

// Pour un réglage refusé : le serveur doit s'arrêter de lui-même. Le port est valable,
// sinon c'est lui qui arrêterait le serveur.
async function refusedStart(t, env) {
  const server = spawnServer(t, { PORT: String(await freePort()), ...env });
  const timer = setTimeout(() => server.child.kill('SIGKILL'), 30000);
  const code = await server.exited;
  clearTimeout(timer);
  return { ...server, code, output: server.output };
}

module.exports = { TOKEN, bearer, fakePrinter, freePort, postJson, refusedStart, request, startServer };
