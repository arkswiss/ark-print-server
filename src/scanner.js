const net = require('net');
const os = require('os');

const PRINTER_PORT = 9100;
const TIMEOUT = 800;

function localNetwork() {
  const address = Object.values(os.networkInterfaces()).flat()
    .find((entry) => entry.family === 'IPv4' && !entry.internal);
  return address ? address.address.split('.').slice(0, 3).join('.') : null;
}

const answers = (ip) => new Promise((resolve) => {
  const socket = net.connect({ host: ip, port: PRINTER_PORT });
  const finish = (found) => {
    socket.destroy();
    resolve(found);
  };
  socket.setTimeout(TIMEOUT, () => finish(false));
  socket.on('connect', () => finish(true));
  socket.on('error', () => finish(false));
});

/** Look for devices listening on the ZPL port in this computer's /24 network. */
async function scanPrinters() {
  const network = localNetwork();
  if (!network) throw new Error('Unable to determine local IP address');
  const ips = Array.from({ length: 254 }, (_, i) => `${network}.${i + 1}`);
  const found = await Promise.all(ips.map(answers));
  return {
    printers: ips.filter((_, i) => found[i]).map((ip) => ({ ip, port: PRINTER_PORT, status: 'available' })),
    localNetwork: `${network}.0/24`,
    scannedIPs: ips.length
  };
}

module.exports = { scanPrinters };
