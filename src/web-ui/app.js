const TOKEN_KEY = 'ark_print_server_token';
const byId = (id) => document.getElementById(id);

// Older versions kept a made-up token here that never worked.
localStorage.removeItem(TOKEN_KEY);
let authToken = sessionStorage.getItem(TOKEN_KEY) || '';
let alertTimer;

async function api(url, { method = 'GET', body } = {}) {
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${authToken}`,
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body && JSON.stringify(body)
  });
  const data = await response.json();
  if (response.status === 401) {
    disconnect();
    throw new Error('This token is not the one configured on the server');
  }
  if (!data.success) throw new Error(data.error);
  return data;
}

function showAlert(message, type) {
  const alert = byId('alert');
  alert.className = `alert alert-${type} show`;
  alert.textContent = message;
  clearTimeout(alertTimer);
  alertTimer = setTimeout(() => alert.classList.remove('show'), 8000);
}

function element(tag, { text, className } = {}, children = []) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  node.append(...children);
  return node;
}

async function withBusy(button, label, action) {
  const content = [...button.childNodes];
  button.disabled = true;
  button.replaceChildren(element('div', { className: 'spinner' }), element('span', { text: label }));
  try {
    await action();
  } finally {
    button.disabled = false;
    button.replaceChildren(...content);
  }
}

function formatUptime(seconds) {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const parts = [days && `${days}d`, hours && `${hours}h`, minutes && `${minutes}m`].filter(Boolean);
  return parts.join(' ') || `${Math.floor(seconds)}s`;
}

async function loadStatus() {
  try {
    const data = await (await fetch('/health')).json();
    byId('serverStatus').textContent = data.status;
    byId('serverVersion').textContent = data.version;
    byId('serverUptime').textContent = formatUptime(data.uptime);
    byId('statusCard').classList.remove('error');
  } catch {
    byId('serverStatus').textContent = 'unreachable';
    byId('statusCard').classList.add('error');
  }
}

function showPrinter({ printerIp, printerPort }) {
  byId('printerAddress').textContent = printerIp ? `${printerIp}:${printerPort}` : 'not configured';
  byId('printerIpInput').value = printerIp;
  byId('printerPortInput').value = printerPort;
}

function disconnect() {
  authToken = '';
  sessionStorage.removeItem(TOKEN_KEY);
  byId('management').hidden = true;
  byId('login').hidden = false;
}

async function connect() {
  const { config } = await api('/api/config');
  sessionStorage.setItem(TOKEN_KEY, authToken);
  showPrinter(config);
  byId('login').hidden = true;
  byId('management').hidden = false;
}

byId('loginForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  authToken = byId('authToken').value.trim();
  try {
    await connect();
    byId('authToken').value = '';
  } catch (error) {
    showAlert(`Connection failed: ${error.message}`, 'error');
  }
});

byId('configForm').addEventListener('submit', (event) => {
  event.preventDefault();
  withBusy(byId('saveBtn'), 'Saving...', async () => {
    try {
      const { config, message } = await api('/api/config', {
        method: 'POST',
        body: { printerIp: byId('printerIpInput').value.trim(), printerPort: Number(byId('printerPortInput').value) }
      });
      showPrinter(config);
      showAlert(message, 'success');
    } catch (error) {
      showAlert(`Save failed: ${error.message}`, 'error');
    }
  });
});

byId('testBtn').addEventListener('click', () => withBusy(byId('testBtn'), 'Testing...', async () => {
  try {
    await api('/api/test', { method: 'POST' });
    showAlert('Test label sent. Check your printer.', 'success');
  } catch (error) {
    showAlert(`Test failed: ${error.message}`, 'error');
  }
}));

function usePrinter({ ip, port }) {
  byId('printerIpInput').value = ip;
  byId('printerPortInput').value = port;
  showAlert(`Printer selected: ${ip}:${port}. Click "Save Configuration" to apply.`, 'success');
  byId('configForm').scrollIntoView({ behavior: 'smooth' });
}

function scanResult(data) {
  const title = data.printers.length
    ? `Found ${data.printers.length} printer(s) on network ${data.localNetwork}`
    : `No printers found on network ${data.localNetwork}`;
  const rows = data.printers.map((printer) => {
    const button = element('button', { text: 'Use This Printer', className: 'btn btn-primary' });
    button.type = 'button';
    button.addEventListener('click', () => usePrinter(printer));
    return element('div', { className: 'status-item' }, [
      element('span', { text: `${printer.ip}:${printer.port}`, className: 'status-value' }),
      button
    ]);
  });
  if (!rows.length) {
    rows.push(element('p', {
      text: 'Check that the printer is on, connected to the same network and listening on port 9100.',
      className: 'form-help'
    }));
  }
  return element('div', { className: data.printers.length ? 'status-card' : 'status-card warning' }, [
    element('h4', { text: title }), ...rows
  ]);
}

byId('scanBtn').addEventListener('click', () => withBusy(byId('scanBtn'), 'Scanning...', async () => {
  try {
    byId('scanResults').replaceChildren(scanResult(await api('/api/scan-printers')));
  } catch (error) {
    byId('scanResults').replaceChildren();
    showAlert(`Scan failed: ${error.message}`, 'error');
  }
}));

loadStatus();
setInterval(loadStatus, 30000);
if (authToken) connect().catch((error) => showAlert(error.message, 'error'));
