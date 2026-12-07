'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {uploadMedia, removeRemoteMedia, shareRemoteObject} = require('../../src/service/media-upload');

const file = {path: '/tmp/voice.ogg', name: 'voice.ogg', type: 'audio/ogg', size: 100};

for (const type of ['local', 'qiniu', 'upyun', 'aliyun', 'tencent', 's3',
  'r2', 'minio', 'backblaze', 'wasabi', 'digitalocean', 'vercel']) {
  test(`uploads and registers audio exactly once with ${type}`, async() => {
    const calls = [];
    const config = {type, name: 'voice'};
    const result = await uploadMedia({file, config, userId: 8}, {
      getUploader: service => ({run: async(filename, options) => {
        assert.equal(service, ['r2', 'minio', 'backblaze', 'wasabi', 'digitalocean', 'vercel']
          .includes(type) ? 'files-sdk' : type);
        assert.equal(filename, file.path);
        assert.deepEqual(options, {...config, file});
        calls.push('upload');
        return '/voice.ogg';
      }}),
      createAttachment: async input => {
        calls.push('register');
        assert.deepEqual(input, {file, url: '/voice.ogg', storage: type, userId: 8});
        return {id: 12};
      }
    });
    assert.deepEqual(result, {url: '/voice.ogg', id: 12});
    assert.deepEqual(calls, ['upload', 'register']);
    assert.deepEqual(config, {type, name: 'voice'});
  });
}

test('rejects missing owners before uploading, never defaults to admin', async() => {
  for (const userId of [undefined, null, 0, -1, 'bad', 1.5]) {
    await assert.rejects(uploadMedia({file, config: {type: 'local'}, userId}), /explicit upload owner/);
  }
});

test('upload failure does not register; registration failure preserves URL and never retries', async() => {
  let uploads = 0;
  let registrations = 0;
  const input = {file, config: {type: 'local'}, userId: 7};
  const cause = new Error('database unavailable');
  const dependencies = {
    getUploader: () => ({run: async() => { uploads++; return '/voice.ogg'; }}),
    createAttachment: async() => { registrations++; throw cause; }
  };
  await assert.rejects(uploadMedia(input, dependencies), error => {
    assert.equal(error.code, 'MEDIA_REGISTRATION_FAILED');
    assert.equal(error.uploadedUrl, '/voice.ogg');
    assert.equal(error.retryable, false);
    assert.equal(error.cause, cause);
    return true;
  });
  assert.equal(uploads, 1);
  assert.equal(registrations, 1);
  dependencies.getUploader = () => ({run: async() => { throw new Error('provider unavailable'); }});
  await assert.rejects(uploadMedia(input, dependencies), /provider unavailable/);
  assert.equal(registrations, 1);
});

test('deletes a new remote upload by its stored key and rejects a changed bucket', async() => {
  const config = {type: 'r2', bucket: 'original', accountId: 'account', prefix: 'old-prefix'};
  const key = 'old-prefix/20261207/voice #1.ogg';
  const deleted = [];
  let attachment;
  const getUploader = service => {
    assert.equal(service, 'files-sdk');
    return {
      async run(filename, options, onStored) {
        onStored(key);
        return 'https://cdn.example.test/old-prefix/20261207/voice%20%231.ogg';
      },
      getAdapterOptions: options => options,
      async remove(storedKey) {
        deleted.push(storedKey);
      }
    };
  };
  await uploadMedia({file, config, userId: 8}, {
    getUploader,
    async createAttachment(value) {
      attachment = value;
      return {id: 1};
    }
  });
  assert.equal(attachment.remoteObject.key, key);
  await assert.rejects(removeRemoteMedia({attachment, config: {...config, bucket: 'different'}}, getUploader), {
    code: 'MEDIA_STORAGE_MISMATCH'
  });
  assert.deepEqual(deleted, []);
  const updated = {...config, prefix: 'new-prefix', origin: 'https://new-cdn.example.test', accessKeySecret: 'rotated'};
  await removeRemoteMedia({attachment, config: updated}, getUploader);
  assert.deepEqual(deleted, [key]);
});

test('identifies existing remote objects from the configured URL base and exact path', async() => {
  const s3 = 'https://cdn.example.test/files';
  const qiniu = '//legacy.example.test/cdn/';
  const deleted = [];
  const getUploader = service => ({
    getRemoteBaseUrl: async() => service === 'qiniu' ? qiniu : s3,
    async remove(key) {
      deleted.push(key);
    }
  });
  const storage = 's3';
  const config = {type: storage};
  await removeRemoteMedia({attachment: {storage, url: s3 + '/v1/%2520%20x.png?signature=old'}, config}, getUploader);
  await removeRemoteMedia({
    attachment: {storage: 'qiniu', url: 'https:' + qiniu + '/v1/%20x.png'},
    config: {type: 'qiniu'}
  }, getUploader);
  for (const url of [
    'https://other.example.test/files/x.png',
    'https://cdn.example.test/files-old/x.png',
    s3 + '/v1%2Fx.png'
  ]) {
    await assert.rejects(removeRemoteMedia({attachment: {storage, url}, config}, getUploader), {
      code: 'MEDIA_STORAGE_MISMATCH'
    });
  }
  assert.deepEqual(deleted, ['v1/%20 x.png', 'v1/%20x.png']);
});

test('recognizes shared remote objects even when a URL has a different signature', () => {
  const storage = 's3';
  const url = 'https://cdn.example.test/old-prefix/voice.ogg';
  assert.equal(shareRemoteObject({storage, url}, {storage, url: url + '?signature=new'}), true);
  const remoteObject = {key: 'old-prefix/voice.ogg', target: 'original'};
  assert.equal(shareRemoteObject({storage, remoteObject}, {storage, remoteObject}), true);
  assert.equal(shareRemoteObject({storage, remoteObject}, {
    storage, remoteObject: {...remoteObject, target: 'other'}
  }), false);
});
