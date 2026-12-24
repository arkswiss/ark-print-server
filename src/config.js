const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

// Packaged code lives in a read-only snapshot. Keep writable files beside the executable.
const dataDir = path.resolve(
  process.env.ARK_PRINT_DATA_DIR ||
  (process.pkg ? path.dirname(process.execPath) : path.join(__dirname, '..'))
);
const envPath = path.join(dataDir, '.env');

// Compose passes unset variables as empty strings, which would hide the saved token.
if (!process.env.AUTH_TOKEN) delete process.env.AUTH_TOKEN;
// A printer set by Docker or the shell wins over .env at the next start.
const printerSetOutside = Boolean(process.env.PRINTER_IP || process.env.PRINTER_PORT);
dotenv.config({ path: envPath, quiet: true });

/** Write settings to .env. The file holds the token, so only its owner may read it. */
function saveSettings(settings) {
  let content = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
  for (const [key, value] of Object.entries(settings)) {
    if (/[\r\n]/.test(String(value))) throw new Error(`Invalid value for ${key}`);
    const line = `${key}=${value}`;
    const pattern = new RegExp(`^${key}=.*$`, 'gm');
    if (pattern.test(content)) {
      content = content.replace(pattern, () => line);
    } else {
      content += `${content && !content.endsWith('\n') ? '\n' : ''}${line}\n`;
    }
  }
  fs.writeFileSync(envPath, content, { mode: 0o600 });
  fs.chmodSync(envPath, 0o600);
}

function readInt(name, fallback, min, max) {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

// A label waits 8 seconds for the printer at most, so larger retry settings change nothing.
// They are brought back within bounds: an old .env must not stop the server after an update.
function readBounded(name, fallback, min, max) {
  const value = parseInt(process.env[name], 10);
  return Number.isNaN(value) ? fallback : Math.min(Math.max(value, min), max);
}

// An unreleased build printed over USB. Started with its settings, this server would look
// healthy and refuse every label.
function checkPrinterMode() {
  if (/^\s*usb\s*$/i.test(process.env.PRINTER_MODE || '')) {
    throw new Error(
      'PRINTER_MODE=usb is not supported, this version prints over the network only. ' +
      'To keep printing over USB, go back to the version installed before.'
    );
  }
}

const PUBLIC_TOKENS = ['your-secure-token-here', 'your-auth-token', 'your_token'];
const MIN_TOKEN_LENGTH = 16;

function readToken() {
  const token = (process.env.AUTH_TOKEN || '').trim();
  if (!token) {
    const generated = crypto.randomBytes(32).toString('hex');
    saveSettings({ AUTH_TOKEN: generated });
    console.log(`A new AUTH_TOKEN was created in ${envPath}`);
    return generated;
  }
  if (PUBLIC_TOKENS.includes(token.toLowerCase()) || token.length < MIN_TOKEN_LENGTH) {
    throw new Error(
      `AUTH_TOKEN is a documentation example or has fewer than ${MIN_TOKEN_LENGTH} characters. ` +
      'Create one with "openssl rand -hex 32", then enter it here and in ARK Stock.'
    );
  }
  return token;
}

function loadConfig() {
  checkPrinterMode();
  return {
    envPath,
    logsDir: path.join(dataDir, 'logs'),
    saveSettings,
    printerSetOutside,

    // Server configuration
    port: readInt('PORT', 8099, 1, 65535),
    host: process.env.HOST || '127.0.0.1',

    // Printer configuration
    printerIp: (process.env.PRINTER_IP || '').trim(),
    printerPort: readInt('PRINTER_PORT', 9100, 1, 65535),

    // Security
    authToken: readToken(),

    // Logging
    logLevel: process.env.LOG_LEVEL || 'info',

    // Connection attempts
    maxRetries: readBounded('MAX_RETRIES', 3, 1, 10),
    retryDelay: readBounded('RETRY_DELAY_MS', 2000, 0, 60000)
  };
}

try {
  module.exports = loadConfig();
} catch (error) {
  console.error(`Configuration error: ${error.message}`);
  process.exit(1);
}
