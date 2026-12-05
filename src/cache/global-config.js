const {createHash, createCipheriv, createDecipheriv, randomBytes} = require('node:crypto');
const {createClient, parseConnectionString} = require('@vercel/global-config');

const reportedFailures = new Set();

function reportFailure(operation, status, code) {
  const detail = [operation, status, code].filter(Boolean).join(' ');
  if (reportedFailures.has(detail)) return;
  reportedFailures.add(detail);
  global.think?.logger?.warn(`[Global Config cache] ${detail} failed`);
}

function encode(value, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const content = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), content]).toString('base64');
}

function decode(payload, key) {
  const content = Buffer.from(payload, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, content.subarray(0, 12));
  decipher.setAuthTag(content.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(content.subarray(28)), decipher.final()]).toString());
}

module.exports = class GlobalConfigCache {
  constructor({connection, token, teamId, secret, timeout}) {
    this.token = token;
    if (typeof secret !== 'string' || secret.length < 16) {
      throw new TypeError('Global Config cache requires an encryption secret of at least 16 characters');
    }
    this.secret = createHash('sha256').update(secret).digest();
    this.timeout = timeout;
    const {id} = parseConnectionString(connection);
    this.client = createClient(connection);
    this.endpoint = new URL(`https://api.vercel.com/v1/global-config/${encodeURIComponent(id)}/items`);
    if (teamId) this.endpoint.searchParams.set('teamId', teamId);
  }

  key(name) {
    return 'thinkcache_' + createHash('sha256').update(name).digest('hex')
      .slice(0, 48);
  }

  async get(name) {
    let entry;
    try {
      entry = await this.client.get(this.key(name), {consistentRead: true});
    } catch (error) {
      reportFailure('read', error.response?.status);
      throw error;
    }
    if (!entry || entry.expires <= Date.now() || !entry.payload) return undefined;
    try {
      return decode(entry.payload, this.secret);
    } catch {
      return undefined;
    }
  }

  set(name, value) {
    return this.write({
      operation: 'upsert',
      key: this.key(name),
      value: {
        expires: Date.now() + this.timeout,
        payload: encode(value, this.secret)
      }
    });
  }

  delete(name) {
    return this.write({operation: 'delete', key: this.key(name)});
  }

  async write(item) {
    let response;
    try {
      response = await fetch(this.endpoint, {
        method: 'PATCH',
        headers: {Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json'},
        body: JSON.stringify({items: [item]}),
        signal: AbortSignal.timeout(3000)
      });
    } catch (error) {
      reportFailure(item.operation, undefined, 'network_error');
      throw error;
    }
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      const code = body?.error?.code;
      const safeCode = typeof code === 'string' && /^[a-z_]{1,64}$/.test(code) ? code : undefined;
      reportFailure(item.operation, response.status, safeCode);
      throw new Error(`Global Config cache write failed (${response.status})`);
    }
  }
};
