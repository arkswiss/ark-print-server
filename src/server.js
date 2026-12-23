#!/usr/bin/env node

const { randomUUID } = require('crypto');
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const config = require('./config');
const logger = require('./logger');
const printer = require('./printer');
const { scanPrinters } = require('./scanner');
const { isPrivateIpv4, localOnly, requireToken } = require('./access');
const { version } = require('../package.json');

// ARK Stock gives up after 15 seconds, so every print request is answered before that.
const RESPONSE_TIMEOUT = 12000;
// Room for 100 labels with embedded logos, the largest batch ARK Stock sends.
const BODY_LIMIT = '10mb';

const app = express();
app.set('query parser', 'simple');

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'none'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'unsafe-inline'"],
      imgSrc: ["'self'", 'data:'],
      connectSrc: ["'self'"],
      formAction: ["'self'"],
      baseUri: ["'none'"],
      frameAncestors: ["'none'"]
    }
  }
}));

app.use((req, res, next) => {
  logger.info(`${req.method} ${req.path.slice(0, 200)}`, {
    ip: req.ip,
    userAgent: (req.get('user-agent') || '').slice(0, 200)
  });
  next();
});

const authenticate = requireToken(config.authToken, (req) => {
  logger.warn('Unauthorized access attempt', { ip: req.ip });
});
const management = [localOnly, authenticate];

// ============================================
// Routes reachable through the tunnel
// ============================================

/** Health check, public. Says nothing about the local network. */
app.get('/health', (req, res) => {
  res.json({ success: true, status: 'healthy', version, uptime: process.uptime() });
});

/** Connection test used by ARK Stock. Also checks the token. */
app.get('/api/health', authenticate, (req, res) => {
  res.json({ success: true, status: 'healthy', version });
});

const PRINT_FAILURES = {
  QUEUE_FULL: [503, 'Print queue is full, try again shortly'],
  PRINTER_UNAVAILABLE: [502, 'Printer is unreachable, nothing was printed'],
  INTERRUPTED: [502, 'Printing was interrupted, check the printer before trying again']
};

/** Send ZPL to the configured printer and answer the HTTP request. */
async function printAndRespond(res, zpl, jobId, message) {
  if (!config.printerIp) {
    return res.status(503).json({ success: false, error: 'No printer is configured', jobId });
  }

  const caller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) caller.abort(); });

  let timer;
  try {
    const job = printer.submit(zpl, {
      ip: config.printerIp,
      port: config.printerPort,
      maxRetries: config.maxRetries,
      retryDelay: config.retryDelay,
      signal: caller.signal
    });
    job.done.then(
      () => logger.info('Print job completed', { jobId }),
      (error) => logger.error('Print job failed', { jobId, code: error.code, error: error.message })
    );
    const slow = new Promise((resolve) => { timer = setTimeout(resolve, RESPONSE_TIMEOUT, 'slow'); });
    if (await Promise.race([job.done, slow]) === 'slow') {
      // The printer is still reading a long batch. An error here would make the caller print it twice.
      return res.status(202).json({ success: true, message: 'Label is being sent to the printer', jobId });
    }
    return res.json({ success: true, message, jobId });
  } catch (error) {
    if (error.code === 'CANCELLED') return undefined;
    const [status, text] = PRINT_FAILURES[error.code] || [500, 'Printing failed'];
    return res.status(status).json({ success: false, error: text, jobId });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Print a ZPL label on the configured printer.
 *
 * Body: raw ZPL as application/x-zpl (sent by ARK Stock), or JSON
 * {"zpl": "^XA^FO50,50^A0N,50,50^FDTEST^FS^XZ", "jobId": "optional-job-id"}
 */
app.post(
  '/api/print',
  authenticate,
  express.text({ type: 'application/x-zpl', limit: BODY_LIMIT }),
  express.json({ limit: BODY_LIMIT }),
  (req, res, next) => {
    const body = typeof req.body === 'string' ? { zpl: req.body } : req.body || {};
    if (typeof body.zpl !== 'string' || !body.zpl) {
      return res.status(400).json({ success: false, error: 'Missing or invalid ZPL content' });
    }
    const jobId = typeof body.jobId === 'string' && /^[\w.:-]{1,100}$/.test(body.jobId) ? body.jobId : randomUUID();
    logger.info('Print job received', { jobId, zplLength: body.zpl.length });
    return printAndRespond(res, body.zpl, jobId, 'Label printed successfully').catch(next);
  }
);

// ============================================
// Management, from this computer only
// ============================================

const printerConfig = () => ({ printerIp: config.printerIp, printerPort: config.printerPort });

app.get('/api/config', management, (req, res) => {
  res.json({
    success: true,
    config: {
      ...printerConfig(),
      maxRetries: config.maxRetries,
      retryDelay: config.retryDelay,
      logLevel: config.logLevel
    }
  });
});

app.post('/api/config', management, express.json({ limit: '10kb' }), (req, res) => {
  const { printerIp = config.printerIp, printerPort = config.printerPort } = req.body || {};
  const port = /^\d{1,5}$/.test(printerPort) ? Number(printerPort) : 0;

  if (!isPrivateIpv4(printerIp)) {
    return res.status(400).json({
      success: false,
      error: 'Printer IP must be a private IPv4 address (10.x, 172.16-31.x or 192.168.x)'
    });
  }
  if (port < 1 || port > 65535) {
    return res.status(400).json({ success: false, error: 'Printer port must be between 1 and 65535' });
  }

  config.saveSettings({ PRINTER_IP: printerIp, PRINTER_PORT: port });
  config.printerIp = printerIp;
  config.printerPort = port;
  logger.info('Configuration updated', printerConfig());

  return res.json({
    success: true,
    message: config.printerSetOutside
      ? 'Applied until the next restart. To keep it, also change PRINTER_IP and PRINTER_PORT in the Docker .env file.'
      : 'Configuration saved',
    config: printerConfig()
  });
});

app.post('/api/test', management, (req, res, next) => {
  printAndRespond(
    res, '^XA^FO50,50^A0N,50,50^FDTEST PRINT^FS^XZ', randomUUID(), 'Test print sent successfully to printer'
  ).catch(next);
});

app.get('/api/queue', management, (req, res) => {
  res.json({ success: true, queue: printer.getQueueStatus() });
});

let scanning = false;
app.get('/api/scan-printers', management, async (req, res) => {
  if (scanning) {
    return res.status(409).json({ success: false, error: 'A scan is already running' });
  }
  scanning = true;
  try {
    const result = await scanPrinters();
    logger.info(`Network scan completed. Found ${result.printers.length} printer(s)`);
    return res.json({ success: true, ...result });
  } catch (error) {
    logger.error('Network scan failed', { error: error.message });
    return res.status(500).json({ success: false, error: 'Network scan failed' });
  } finally {
    scanning = false;
  }
});

app.use(localOnly, express.static(path.join(__dirname, 'web-ui')));

// ============================================
// Error handling
// ============================================

app.use((req, res) => {
  res.status(404).json({ success: false, error: 'Not found' });
});

app.use((err, req, res, next) => {
  const status = err.status >= 400 && err.status < 500 ? err.status : 500;
  // Parser messages can quote the body, so only their type is logged.
  if (status === 500) logger.error('Unhandled error', { error: err.message, stack: err.stack });
  else logger.warn('Invalid request', { status, type: err.type });
  if (res.headersSent) return res.end();
  return res.status(status).json({
    success: false,
    error: status === 413 ? 'Request is too large' : status === 500 ? 'Internal server error' : 'Invalid request'
  });
});

// ============================================
// Start server
// ============================================

const server = app.listen(config.port, config.host, () => {
  logger.info('ARK Print Server started', { version, port: config.port, host: config.host });

  console.log('');
  console.log(`  🖨️  ARK Print Server ${version}`);
  console.log(`  📍 Web UI:   http://localhost:${config.port}`);
  console.log(`  🖨️  Printer:  ${config.printerIp ? `${config.printerIp}:${config.printerPort}` : 'not configured'}`);
  console.log(`  🔐 Token:    AUTH_TOKEN in ${config.envPath}, or in the container environment`);
  console.log('');
  console.log('  Press Ctrl+C to stop the server');
  console.log('');
});
server.requestTimeout = 30000;
server.on('error', (error) => {
  console.error(`Unable to start: ${error.message}`);
  process.exit(1);
});

// Let the current label finish before stopping.
function shutdown(signal) {
  logger.info(`${signal} received, shutting down`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 8000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
