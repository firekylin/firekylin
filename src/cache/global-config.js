const {createHash} = require('node:crypto');
const {createClient, parseConnectionString} = require('@vercel/global-config');
const {encrypt, decrypt} = require('../ai/store');

module.exports = class GlobalConfigCache {
  constructor({connection, token, teamId, secret, timeout}) {
    this.token = token;
    this.secret = secret;
    this.timeout = timeout;
    const {id} = parseConnectionString(connection);
    this.client = createClient(connection);
    this.endpoint = new URL(`https://api.vercel.com/v1/edge-config/${encodeURIComponent(id)}/items`);
    if (teamId) this.endpoint.searchParams.set('teamId', teamId);
  }

  key(name) {
    return 'firekylin_' + createHash('sha256').update(name).digest('hex')
      .slice(0, 48);
  }

  async get(name) {
    const entry = await this.client.get(this.key(name), {consistentRead: true});
    if (!entry || entry.expires <= Date.now() || !entry.payload) return undefined;
    try {
      return JSON.parse(decrypt(entry.payload, this.secret));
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
        payload: encrypt(JSON.stringify(value), this.secret)
      }
    });
  }

  delete(name) {
    return this.write({operation: 'delete', key: this.key(name)});
  }

  async write(item) {
    const response = await fetch(this.endpoint, {
      method: 'PATCH',
      headers: {Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({items: [item]}),
      signal: AbortSignal.timeout(3000)
    });
    if (!response.ok) throw new Error(`Global Config cache write failed (${response.status})`);
  }
};
