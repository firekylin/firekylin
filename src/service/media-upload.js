'use strict';

const {createHash} = require('node:crypto');
const {createAttachment} = require('./media-attachment');

const SDK_PROVIDERS = ['r2', 'minio', 'backblaze', 'wasabi', 'digitalocean', 'vercel'];
const PROVIDERS = ['local', 'qiniu', 'upyun', 'aliyun', 'tencent', 's3', ...SDK_PROVIDERS];
const RAW_URL_PROVIDERS = ['qiniu', 'upyun'];

function getMediaUploader(type, getUploader = service => think.service('upload/' + service)) {
  const service = SDK_PROVIDERS.includes(type) ? 'files-sdk' : type;
  return getUploader(service);
}

function remoteUrl(value) {
  if (typeof value !== 'string') return null;
  const url = URL.parse(value.startsWith('//') ? 'https:' + value : value);
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
  return url;
}

function storageTarget(config, uploader, url) {
  let destination;
  switch (config.type) {
    case 'qiniu':
      destination = [config.bucket];
      break;
    case 'upyun':
      destination = [config.upyunBucket];
      break;
    case 'vercel':
      destination = [remoteUrl(url)?.origin];
      break;
    default: {
      const {bucket, region, endpoint, accountId} = uploader.getAdapterOptions(config);
      destination = [bucket, region, endpoint, accountId];
    }
  }
  if (!destination[0]) return null;
  return createHash('sha256').update(JSON.stringify([config.type, ...destination])).digest('hex');
}

function keyFromUrl(value, base, raw) {
  const url = remoteUrl(value);
  const root = remoteUrl(base);
  if (!url || !root || url.host !== root.host || root.search || root.hash) return null;
  if (raw) {
    // Qiniu and Upyun append an unescaped object key to the configured base.
    const authority = /^(?:https?:)?\/\/[^/?#]+/i;
    const prefix = base.replace(authority, '') + '/';
    const path = value.replace(authority, '');
    return path.startsWith(prefix) ? path.slice(prefix.length) : null;
  }
  const prefix = root.pathname.replace(/\/$/, '') + '/';
  if (!url.pathname.startsWith(prefix)) return null;
  const segments = url.pathname.slice(prefix.length).split('/').map(decodeURIComponent);
  if (segments.some(segment => !segment || segment.includes('/') || segment.includes('\\') ||
      segment.includes('\0') || segment === '.' || segment === '..')) {
    return null;
  }
  return segments.join('/');
}

function locationError(cause) {
  return Object.assign(new Error('Unable to identify the original media storage location', {cause}), {
    code: 'MEDIA_STORAGE_MISMATCH'
  });
}

async function removeRemoteMedia({attachment, config}, getUploader) {
  const {storage, url, remoteObject} = attachment;
  if (storage === 'local' || !PROVIDERS.includes(storage) || config?.type !== storage) throw locationError();
  const uploader = getMediaUploader(storage, getUploader);
  let key;
  try {
    if (remoteObject) {
      const base = storage === 'vercel' ? await uploader.getRemoteBaseUrl(config, url) : undefined;
      const target = storageTarget(config, uploader, base);
      if (target && target === remoteObject.target) key = remoteObject.key;
    } else {
      const base = await uploader.getRemoteBaseUrl(config, url);
      key = keyFromUrl(url, base, RAW_URL_PROVIDERS.includes(storage));
    }
  } catch (cause) {
    throw locationError(cause);
  }
  if (typeof key !== 'string' || !key) throw locationError();
  await uploader.remove(key, config);
}

function shareRemoteObject(left, right) {
  if (left.storage !== right.storage) return false;
  if (left.remoteObject && right.remoteObject) {
    return left.remoteObject.target === right.remoteObject.target && left.remoteObject.key === right.remoteObject.key;
  }
  if (!left.url || !right.url) return false;
  if (RAW_URL_PROVIDERS.includes(left.storage)) return left.url === right.url;
  const first = remoteUrl(left.url);
  const second = remoteUrl(right.url);
  return Boolean(first && second && first.host === second.host && first.pathname === second.pathname);
}

// Trusted server API. Callers enforce their own authorization, type and size limits.
async function uploadMedia({file, config, userId}, dependencies = {}) {
  userId = Number(userId);
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    throw new TypeError('An explicit upload owner is required');
  }
  if (!file || !file.path || !file.name) throw new TypeError('Upload file metadata required');
  if (!config || !PROVIDERS.includes(config.type)) {
    throw new Error('Configured upload provider is not supported');
  }
  const register = dependencies.createAttachment || (input => createAttachment(input, {
    getModel: () => think.model('post'),
    now: () => think.datetime(),
    uuid: () => think.uuid(20)
  }));
  const uploader = getMediaUploader(config.type, dependencies.getUploader);
  let objectKey;
  const url = await uploader.run(file.path, {...config, file}, key => {
    objectKey = key;
  });
  try {
    const target = objectKey && config.type !== 'local' && storageTarget(config, uploader, url);
    const remoteObject = target ? {key: objectKey, target} : undefined;
    const attachment = await register({url, file, storage: config.type, userId, ...(remoteObject && {remoteObject})});
    return {url, id: attachment.id};
  } catch (cause) {
    // The write may have committed before failing. Never delete the object or
    // retry either step automatically: inspect/reconcile the URL first.
    const error = new Error('MEDIA_REGISTRATION_FAILED: File uploaded but media registration failed; ' +
      'do not retry the upload automatically. Inspect the uploaded URL before retrying.', {cause});
    error.code = 'MEDIA_REGISTRATION_FAILED';
    error.uploadedUrl = url;
    error.storage = config.type;
    error.retryable = false;
    throw error;
  }
}

module.exports = {uploadMedia, removeRemoteMedia, shareRemoteObject};
