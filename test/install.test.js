const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const root = process.env.ARK_PRINT_TEST_ROOT || path.resolve(__dirname, '..');
const skip = process.platform === 'win32' && 'install.sh vise macOS et Linux';

// Faux docker et faux curl : aucun conteneur ni accès réseau pendant le test.
function sandbox() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-print-install-'));
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  const stub = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  stub('docker', 'echo "$@" >> "$HOME/docker.log"; echo running');
  stub('sleep', 'exit 0');
  stub('curl', [
    'echo "$@" >> "$HOME/curl.log"',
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
  return { home, install, envFile: path.join(home, 'ark-print-server', '.env') };
}

const tokenIn = (file) => /^AUTH_TOKEN=([0-9a-f]{64})$/m.exec(fs.readFileSync(file, 'utf8'))[1];

test('install.sh protège le token et le conserve lors d’une mise à jour', { skip }, () => {
  const { install, envFile } = sandbox();
  const first = install({ PRINTER_IP: '192.168.1.50' });
  assert.equal(first.status, 0, first.stderr);
  assert.equal(fs.statSync(envFile).mode & 0o777, 0o600);
  const token = tokenIn(envFile);

  const second = install({ PRINTER_IP: '192.168.1.99' });
  assert.equal(second.status, 0, second.stderr);
  assert.equal(tokenIn(envFile), token);
  assert.ok(!second.stdout.includes(token));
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

test('le dépôt public ne propose plus l’adresse d’une imprimante réelle', () => {
  const files = ['.env.example', 'README.md', 'docker-compose.yml', 'install.sh', 'src/config.js', 'src/web-ui/index.html'];
  for (const file of files) {
    assert.ok(!fs.readFileSync(path.join(root, file), 'utf8').includes('10.1.55.'), file);
  }
});
