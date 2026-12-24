const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const root = process.env.ARK_PRINT_TEST_ROOT || path.resolve(__dirname, '..');
const skip = process.platform === 'win32' && 'install.sh vise macOS et Linux';

// Faux docker et faux curl : aucun conteneur ni accès réseau pendant le test. HEALTH est la réponse
// d'un serveur déjà en place, CONTAINER_DIR le dossier de son conteneur, CHECK_STATUS le résultat
// de la relecture des réglages par la nouvelle version.
function sandbox() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-print-install-'));
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  const stub = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  stub('docker', [
    'echo "$@" >> "$HOME/docker.log"',
    'case "$*" in',
    '  "container inspect"*) [ -n "${CONTAINER_DIR+x}" ] || exit 1; echo "$CONTAINER_DIR" ;;',
    '  *" run "*) exit "${CHECK_STATUS:-0}" ;;',
    'esac'
  ].join('\n'));
  stub('sleep', 'exit 0');
  stub('curl', [
    'echo "$@" >> "$HOME/curl.log"',
    'if [[ "$*" == */health* ]]; then',
    '  grep -q " up " "$HOME/docker.log" 2>/dev/null && HEALTH=\'{"success":true,"version":"9.9.9","uptime":1}\'',
    '  [ -n "${HEALTH:-}" ] || exit 7',
    '  echo "$HEALTH"; exit 0',
    'fi',
    'while [ $# -gt 0 ]; do [ "$1" = "-o" ] && cp "$COMPOSE" "$2"; shift; done'
  ].join('\n'));
  const install = (env = {}) => spawnSync('bash', [], {
    input: fs.readFileSync(path.join(root, 'install.sh')),
    encoding: 'utf8',
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      HOME: home,
      COMPOSE: path.join(root, 'docker-compose.yml'),
      ...env
    }
  });
  const dir = path.join(home, 'ark-print-server');
  const commands = () => {
    const log = path.join(home, 'docker.log');
    return fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
  };
  // Poste déjà installé : ses fichiers doivent rester intacts quand la mise à jour est refusée.
  const existing = (settings) => {
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, '.env'), settings);
    fs.writeFileSync(path.join(dir, 'docker-compose.yml'), 'ancien');
  };
  return { home, dir, install, commands, existing, envFile: path.join(dir, '.env') };
}

const tokenIn = (file) => /^AUTH_TOKEN=([0-9a-f]{64})$/m.exec(fs.readFileSync(file, 'utf8'))[1];

test('install.sh protège le token et le conserve lors d’une mise à jour', { skip }, () => {
  const { install, envFile, dir } = sandbox();
  const first = install({ PRINTER_IP: '192.168.1.50' });
  assert.equal(first.status, 0, first.stderr);
  assert.equal(fs.statSync(envFile).mode & 0o777, 0o600);
  const token = tokenIn(envFile);

  const second = install({ PRINTER_IP: '192.168.1.99', CONTAINER_DIR: dir });
  assert.equal(second.status, 0, second.stderr);
  assert.equal(tokenIn(envFile), token);
  assert.ok(!second.stdout.includes(token));
  assert.match(second.stdout, /9\.9\.9/, 'la version en service est annoncée');
});

test('install.sh refuse un poste en USB sans rien changer', { skip }, () => {
  const settings = `PRINTER_MODE="usb" # ZD421\r\nPRINTER_CUPS_NAME=ZD421t\r\nAUTH_TOKEN=${'a'.repeat(64)}\r\n`;
  const configured = sandbox();
  configured.existing(settings);
  const refused = configured.install({ CONTAINER_DIR: configured.dir });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /USB/);
  assert.doesNotMatch(configured.commands(), /compose .*(pull|up|run)/);
  assert.deepEqual(fs.readdirSync(configured.dir).sort(), ['.env', 'docker-compose.yml']);
  assert.equal(fs.readFileSync(configured.envFile, 'utf8'), settings);

  // Installé ailleurs avec Node.js : seul le serveur en marche dit qu'il imprime en USB.
  const running = sandbox();
  const result = running.install({
    PRINTER_IP: '192.168.1.50',
    HEALTH: '{"success":true,"status":"healthy","version":"1.0.0","uptime":5,"printer":{"mode":"usb","cupsName":"ZD421t"}}'
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /USB/);
  assert.ok(!fs.existsSync(running.dir));
});

test('install.sh ne remplace pas un serveur installé autrement', { skip }, () => {
  const HEALTH = '{"success":true,"status":"healthy","version":"1.0.2","uptime":5,"printer":{"ip":"192.168.1.50","port":9100}}';
  const other = '/srv/autre/ark-print-server';
  for (const place of [{}, { CONTAINER_DIR: '' }, { CONTAINER_DIR: other }]) {
    const { install, dir, commands } = sandbox();
    const result = install({ PRINTER_IP: '192.168.1.50', HEALTH, ...place });
    assert.equal(result.status, 1, JSON.stringify(place));
    assert.ok(!fs.existsSync(dir), 'aucun nouveau token ne doit être créé');
    assert.doesNotMatch(commands(), /compose .*(pull|up|run)/);
    if (place.CONTAINER_DIR) assert.ok(result.stderr.includes(other));
  }
});

test('install.sh garde l’ancien serveur si la nouvelle version refuse ses réglages', { skip }, () => {
  const { install, existing, dir, commands } = sandbox();
  existing('PRINTER_IP=192.168.1.50\nAUTH_TOKEN=court\n');
  const result = install({ CONTAINER_DIR: dir, CHECK_STATUS: '1' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /ancien/i);
  assert.doesNotMatch(commands(), / up /);
  assert.equal(fs.readFileSync(path.join(dir, 'docker-compose.yml'), 'utf8'), 'ancien');
});

test('install.sh télécharge depuis le dépôt actuel et refuse une page d’erreur', { skip }, () => {
  const { home, install } = sandbox();
  install({ PRINTER_IP: '192.168.1.50' });
  const calls = fs.readFileSync(path.join(home, 'curl.log'), 'utf8').split('\n').filter((line) => line.includes(' -o '));
  assert.ok(calls.length > 0);
  for (const call of calls) {
    assert.match(call, /^-f\S* https:\/\/raw\.githubusercontent\.com\/arkswiss\//);
  }
});

test('install.sh refuse une adresse d’imprimante invalide', { skip }, () => {
  for (const PRINTER_IP of ['8.8.8.8', '192.168.1.999', '192.168.1.5\nAUTH_TOKEN=x']) {
    const { install, envFile } = sandbox();
    assert.equal(install({ PRINTER_IP }).status, 1, PRINTER_IP);
    assert.ok(!fs.existsSync(envFile));
  }
});

test('Docker n’expose le serveur qu’à l’ordinateur et exige un token', () => {
  const compose = fs.readFileSync(path.join(root, 'docker-compose.yml'), 'utf8');
  assert.match(compose, /"\$\{BIND_ADDRESS:-127\.0\.0\.1\}:\$\{PORT:-8099\}:8099"/);
  assert.match(compose, /AUTH_TOKEN: \$\{AUTH_TOKEN:\?/);
});

test('un tunnel lancé dans un conteneur retrouve le serveur après une mise à jour', () => {
  // Le réseau doit rester celui des versions 1.0.0 à 1.0.2, au même nom et avec les mêmes options.
  const compose = fs.readFileSync(path.join(root, 'docker-compose.yml'), 'utf8');
  assert.match(compose, /^    networks:\n      - ark-network\n/m);
  assert.match(compose, /^networks:\n  ark-network:\n    driver: bridge\n/m);
});

test('le dépôt public ne propose plus l’adresse d’une imprimante réelle', () => {
  const files = ['.env.example', 'README.md', 'docker-compose.yml', 'install.sh', 'src/config.js', 'src/web-ui/index.html'];
  for (const file of files) {
    assert.ok(!fs.readFileSync(path.join(root, file), 'utf8').includes('10.1.55.'), file);
  }
});
