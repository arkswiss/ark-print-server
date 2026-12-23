const net = require('net');
const { setTimeout: delay } = require('timers/promises');
const logger = require('./logger');

const MAX_WAITING = 20;
const CONNECT_TIMEOUT = 3000;
const IDLE_TIMEOUT = 10000;
const CLOSE_GRACE = 500;

class PrintError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// ZPL printers accept one connection at a time, so jobs go through one after the other.
let tail = Promise.resolve();
const stats = { pending: 0, processing: 0, completed: 0, failed: 0 };

/**
 * Queue a label.
 *
 * The job must start reaching the printer within startTimeout, otherwise it is dropped:
 * a caller told about a failure must not see the label come out later. For the same reason,
 * only connection failures are retried. Once data has been sent, part of the label may exist.
 *
 * @returns {{done: Promise<void>, isSending: function(): boolean}}
 */
function submit(zpl, options) {
  const { ip, port, maxRetries = 3, retryDelay = 2000, startTimeout = 8000, signal } = options;
  if (stats.pending >= MAX_WAITING) {
    throw new PrintError('QUEUE_FULL', 'Print queue is full');
  }

  const cancel = new AbortController();
  const job = { zpl, ip, port, maxRetries, retryDelay, signal: cancel.signal, sending: false };
  const deadline = setTimeout(() => {
    cancel.abort(new PrintError('PRINTER_UNAVAILABLE', 'Printer did not become available in time'));
  }, startTimeout);
  const onCallerGone = () => cancel.abort(new PrintError('CANCELLED', 'Caller disconnected'));
  if (signal) signal.addEventListener('abort', onCallerGone, { once: true });

  stats.pending++;
  const done = new Promise((resolve, reject) => {
    cancel.signal.addEventListener('abort', () => {
      if (job.sending) return;
      job.zpl = null; // Free the label now, even if the queue is still busy.
      reject(cancel.signal.reason);
    }, { once: true });
    tail = tail.then(() => run(job)).then(resolve, reject);
  }).then(
    () => { stats.completed++; },
    (error) => { stats.failed++; throw error; }
  ).finally(() => {
    clearTimeout(deadline);
    if (signal) signal.removeEventListener('abort', onCallerGone);
    if (!job.started) stats.pending--;
  });

  return { done, isSending: () => job.sending };
}

async function run(job) {
  if (job.signal.aborted) return;
  job.started = true;
  stats.pending--;
  stats.processing = 1;
  try {
    for (let attempt = 1; ; attempt++) {
      try {
        return await send(job);
      } catch (error) {
        logger.warn('Print attempt failed', {
          attempt, ip: job.ip, port: job.port, error: error.message
        });
        if (job.sending || job.signal.aborted || attempt >= job.maxRetries) throw error;
        await delay(job.retryDelay, undefined, { signal: job.signal });
      }
    }
  } finally {
    stats.processing = 0;
    job.zpl = null;
  }
}

function send(job) {
  return new Promise((resolve, reject) => {
    let sent = false;
    const socket = net.connect({ host: job.ip, port: job.port });
    const fail = (code, message) => socket.destroy(new PrintError(code, message));

    const connectTimer = setTimeout(
      () => fail('PRINTER_UNAVAILABLE', 'Connection timeout'), CONNECT_TIMEOUT
    );
    const onAbort = () => { if (!job.sending) socket.destroy(job.signal.reason); };
    job.signal.addEventListener('abort', onAbort, { once: true });

    socket.on('connect', () => {
      clearTimeout(connectTimer);
      job.sending = true;
      socket.setTimeout(IDLE_TIMEOUT);
      socket.end(job.zpl, 'utf8');
    });
    // Read and ignore printer replies: unread data would reset the connection on close.
    socket.resume();
    socket.on('finish', () => {
      sent = true;
      setTimeout(() => socket.destroy(), CLOSE_GRACE);
    });
    socket.on('timeout', () => { if (!sent) fail('INTERRUPTED', 'Printer stopped reading'); });
    socket.on('error', (error) => {
      reject(error instanceof PrintError
        ? error
        : new PrintError(job.sending ? 'INTERRUPTED' : 'PRINTER_UNAVAILABLE', error.message));
    });
    socket.on('close', () => {
      clearTimeout(connectTimer);
      job.signal.removeEventListener('abort', onAbort);
      if (sent) resolve();
      else reject(new PrintError('INTERRUPTED', 'Printer closed the connection early'));
    });
  });
}

const getQueueStatus = () => ({ ...stats });

module.exports = { PrintError, submit, getQueueStatus };
