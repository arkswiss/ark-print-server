const crypto = require('crypto');
const net = require('net');

const digest = (value) => crypto.createHash('sha256').update(value).digest();

/** Require "Authorization: Bearer <token>". */
function requireToken(expected, onRefused = () => {}) {
  const expectedDigest = digest(expected);
  return (req, res, next) => {
    const [, token] = /^Bearer (\S+)$/i.exec(req.get('authorization') || '') || [];
    if (token && crypto.timingSafeEqual(digest(token), expectedDigest)) return next();
    onRefused(req);
    return res.status(401).json({
      success: false,
      error: 'Unauthorized - Invalid or missing token'
    });
  };
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const PROXY_HEADERS = [
  'cf-ray', 'cf-connecting-ip', 'cdn-loop', 'forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-real-ip'
];

/**
 * Keep the management page and its API on this computer.
 *
 * The client address proves nothing here: a tunnel on the same machine connects from
 * 127.0.0.1 and Docker shows its gateway. A tunnel adds proxy headers, and a browser sent
 * here through DNS rebinding keeps the other site's name in Host. This check comes on top
 * of the token and never replaces it.
 */
function localOnly(req, res, next) {
  const forwarded = PROXY_HEADERS.some((name) => req.get(name) !== undefined);
  if (!forwarded && LOCAL_HOSTS.has(String(req.hostname).toLowerCase())) return next();
  return res.status(404).json({ success: false, error: 'Not found' });
}

const privateNetworks = new net.BlockList();
privateNetworks.addSubnet('10.0.0.0', 8, 'ipv4');
privateNetworks.addSubnet('172.16.0.0', 12, 'ipv4');
privateNetworks.addSubnet('192.168.0.0', 16, 'ipv4');

const isPrivateIpv4 = (value) =>
  typeof value === 'string' && net.isIPv4(value) && privateNetworks.check(value, 'ipv4');

module.exports = { isPrivateIpv4, localOnly, requireToken };
