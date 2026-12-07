const fs = require('fs');
const path = require('path');
const Base = require('./base');

const filesSdkModule = import('./files-sdk-providers.mjs');

function clean(value) {
  return typeof value === 'string' ? value.trim() : value;
}

function getVercelBaseUrl(config, originalUrl) {
  const envStoreId = clean(process.env.BLOB_STORE_ID)?.replace(/^store_/, '');
  // Blob may fall back to the environment token when the OIDC token is unavailable.
  const token = clean(config.token) || clean(process.env.BLOB_READ_WRITE_TOKEN);
  const tokenStoreId = /^vercel_blob_rw_([A-Za-z0-9]{8,})(?:_|$)/.exec(token)?.[1];
  if ((token && !tokenStoreId) || (envStoreId && tokenStoreId && envStoreId !== tokenStoreId)) {
    throw new Error('UPLOAD_STORAGE_TARGET_MISMATCH');
  }
  const storeId = tokenStoreId || envStoreId;
  if (!/^[A-Za-z0-9]{8,}$/.test(storeId || '')) {
    throw new Error('UPLOAD_STORAGE_TARGET_MISMATCH');
  }
  const base = new URL(`https://${storeId}.public.blob.vercel-storage.com/`);
  if (originalUrl && new URL(originalUrl).origin !== base.origin) {
    throw new Error('UPLOAD_STORAGE_TARGET_MISMATCH');
  }
  return base.href;
}

module.exports = class extends Base {
  async createFiles(config) {
    const {Files, providers} = await filesSdkModule;
    const provider = providers[config.type];
    if (!provider) throw new Error(`UPLOAD_PROVIDER_NOT_SUPPORTED: ${config.type}`);

    const adapter = provider(this.getAdapterOptions(config));
    return new Files({
      adapter,
      prefix: clean(config.prefix) || undefined
    });
  }

  getAdapterOptions(config) {
    const type = config.type;
    const publicBaseUrl = clean(config.origin) || undefined;

    if (type === 'local') {
      return {
        root: think.UPLOAD_PATH,
        urlBaseUrl: think.UPLOAD_BASE_URL || '/static/upload/'
      };
    }

    if (type === 'vercel') {
      return {
        token: clean(config.token) || undefined,
        access: 'public',
        addRandomSuffix: false,
        allowOverwrite: true
      };
    }

    const common = {
      bucket: clean(config.bucket),
      region: clean(config.region) || undefined,
      endpoint: clean(config.endpoint) || undefined,
      accessKeyId: clean(config.accessKeyId) || undefined,
      secretAccessKey: clean(config.accessKeySecret) || undefined,
      publicBaseUrl
    };

    if (type === 'aliyun') {
      common.region = common.region && common.region.replace(/^oss-/, '');
      return common;
    }
    if (type === 'tencent') {
      common.accessKeyId = clean(config.secretId) || common.accessKeyId;
      common.secretAccessKey = clean(config.secretKey) || common.secretAccessKey;
      return common;
    }
    if (type === 'r2') {
      delete common.region;
      common.accountId = clean(config.accountId) || undefined;
      return common;
    }
    if (type === 'minio') {
      common.forcePathStyle = true;
      return common;
    }
    if (type === 's3' && !common.endpoint && /\.\w+$/.test(common.region || '')) {
      // Compatibility with Firekylin's former "region or endpoint" field.
      common.endpoint = this.getAbsOrigin(common.region);
      common.region = 'us-east-1';
      common.forcePathStyle = true;
    }
    if (type === 's3' && !common.publicBaseUrl) {
      common.publicBaseUrl = common.endpoint
        ? `${common.endpoint.replace(/\/$/, '')}/${common.bucket}`
        : `https://${common.bucket}.s3.${common.region}.amazonaws.com`;
    }
    return common;
  }

  getKey(filename, config) {
    const originalName = (config.file && config.file.name) || path.basename(filename);
    const ext = path.extname(originalName);
    const stem = path.basename(filename, path.extname(filename));
    const requestedName = config.name && path.basename(config.name);
    const name = requestedName ? `${requestedName}${path.extname(requestedName) ? '' : ext}` : `${stem}${ext}`;
    return `${this.formatNow()}/${name.replace(/[\\/]/g, '')}`;
  }

  async getRemoteBaseUrl(config, originalUrl) {
    if (config.type === 'vercel') {
      return getVercelBaseUrl(config, originalUrl);
    }
    const files = await this.createFiles({...config, prefix: undefined});
    const probeKey = 'firekylin-storage-url-probe';
    const url = new URL(await files.url(probeKey));
    if (!url.pathname.endsWith(`/${probeKey}`)) {
      throw new Error('UPLOAD_STORAGE_URL_NOT_SUPPORTED');
    }
    url.pathname = url.pathname.slice(0, -probeKey.length);
    url.search = '';
    url.hash = '';
    return url.href;
  }

  async remove(key, config) {
    if (config.type === 'vercel') {
      getVercelBaseUrl(config);
    }
    const files = await this.createFiles({...config, prefix: undefined});
    try {
      await files.delete(key);
    } catch (error) {
      const cause = error.cause;
      const missingObject = cause?.name === 'NoSuchKey' || cause?.Code === 'NoSuchKey' ||
        cause?.constructor?.name === 'BlobNotFoundError';
      if (error.code !== 'NotFound' || !missingObject) {
        throw error;
      }
    }
  }

  async run(filename, config, onStored) {
    const files = await this.createFiles(config);
    const key = this.getKey(filename, config);
    const body = await fs.promises.readFile(filename);
    await files.upload(key, body, {
      contentType: (config.file && config.file.type) || 'application/octet-stream'
    });
    if (config.type === 'local') {
      await fs.promises.unlink(filename).catch(() => {});
    }
    if (onStored) {
      onStored(files.prefix ? `${files.prefix}/${key}` : key);
    }
    return files.url(key);
  }
};
