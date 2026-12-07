const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const originalThink = global.think;
global.think = {
  Service: class {
    init() {}
  },
  UPLOAD_PATH: '',
  UPLOAD_BASE_URL: '/uploads/'
};
const FilesSdkUpload = require('../../src/service/upload/files-sdk');

test.after(() => {
  if (originalThink === undefined) delete global.think;
  else global.think = originalThink;
});

test('maps legacy Firekylin S3 endpoint configuration to files-sdk', () => {
  const service = new FilesSdkUpload();
  const config = service.getAdapterOptions({
    type: 's3',
    bucket: 'blog-assets',
    accessKeyId: 'access-key',
    accessKeySecret: 'secret-key',
    region: 's3.example.com',
    origin: 'https://cdn.example.com'
  });

  assert.deepEqual(config, {
    bucket: 'blog-assets',
    region: 'us-east-1',
    endpoint: 'http://s3.example.com',
    accessKeyId: 'access-key',
    secretAccessKey: 'secret-key',
    publicBaseUrl: 'https://cdn.example.com',
    forcePathStyle: true
  });
});

test('maps the old Tencent credential names without requiring migration', () => {
  const service = new FilesSdkUpload();
  const config = service.getAdapterOptions({
    type: 'tencent',
    bucket: 'images-1250000000',
    region: 'ap-guangzhou',
    secretId: 'secret-id',
    secretKey: 'secret-key',
    origin: 'https://cdn.example.com'
  });

  assert.equal(config.accessKeyId, 'secret-id');
  assert.equal(config.secretAccessKey, 'secret-key');
  assert.equal(config.publicBaseUrl, 'https://cdn.example.com');
});

test('uploads local files through files-sdk and reports the normalized storage key', async() => {
  const tempDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'firekylin-files-sdk-'));
  const uploadDirectory = path.join(tempDirectory, 'uploads');
  const filename = path.join(tempDirectory, 'temporary-file');
  await fs.writeFile(filename, 'file contents');
  global.think.UPLOAD_PATH = uploadDirectory;

  const service = new FilesSdkUpload();
  service.formatNow = () => '20261013';
  let key;

  try {
    const location = await service.run(filename, {
      type: 'local',
      name: 'cover',
      prefix: '/media/',
      file: {name: 'photo.png', type: 'image/png'}
    }, storedKey => {
      key = storedKey;
    });

    assert.equal(key, 'media/20261013/cover.png');
    assert.equal(location, '/uploads/media/20261013/cover.png');
    assert.equal(await fs.readFile(path.join(uploadDirectory, key), 'utf8'), 'file contents');
  } finally {
    await fs.rm(tempDirectory, {recursive: true});
  }
});

test('locates objects from both public and signed storage URLs without the upload prefix', async() => {
  const service = new FilesSdkUpload();
  const config = {
    type: 'minio',
    bucket: 'media',
    endpoint: 'https://storage.example.com',
    accessKeyId: 'fixture-key',
    accessKeySecret: 'fixture-secret',
    prefix: 'current-prefix'
  };

  assert.equal(await service.getRemoteBaseUrl({...config, origin: 'https://cdn.example.com/assets/'}),
    'https://cdn.example.com/assets/');
  assert.equal(await service.getRemoteBaseUrl(config), 'https://storage.example.com/media/');
});

test('checks that Vercel Blob credentials and the recorded URL identify the same store', async() => {
  const service = new FilesSdkUpload();
  const previousStoreId = process.env.BLOB_STORE_ID;
  const config = {type: 'vercel', token: 'vercel_blob_rw_current123_fixture'};
  const base = 'https://current123.public.blob.vercel-storage.com/';
  process.env.BLOB_STORE_ID = 'store_current123';

  try {
    assert.equal(await service.getRemoteBaseUrl(config, `${base}old-prefix/file.png`), base);
    await assert.rejects(service.getRemoteBaseUrl(config, 'https://other123.public.blob.vercel-storage.com/file.png'),
      {message: 'UPLOAD_STORAGE_TARGET_MISMATCH'});
    process.env.BLOB_STORE_ID = 'store_other123';
    await assert.rejects(service.remove('old-prefix/file.png', config), {message: 'UPLOAD_STORAGE_TARGET_MISMATCH'});
  } finally {
    if (previousStoreId === undefined) {
      delete process.env.BLOB_STORE_ID;
    } else {
      process.env.BLOB_STORE_ID = previousStoreId;
    }
  }
});

test('deletes exact stored S3 keys and distinguishes missing objects from a missing bucket', async() => {
  const service = new FilesSdkUpload();
  const requests = [];
  const server = http.createServer((req, res) => {
    const {pathname} = new URL(req.url, 'http://127.0.0.1');
    requests.push([req.method, pathname]);
    if (pathname.endsWith('/deleted.png')) {
      res.writeHead(204).end();
    } else {
      const code = pathname.endsWith('/missing.png') ? 'NoSuchKey' : 'NoSuchBucket';
      res.writeHead(404, {'content-type': 'application/xml'}).end(`<Error><Code>${code}</Code></Error>`);
    }
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const config = {
      type: 'minio',
      bucket: 'media',
      endpoint: `http://127.0.0.1:${server.address().port}`,
      accessKeyId: 'fixture-key',
      accessKeySecret: 'fixture-secret',
      prefix: 'current-prefix'
    };

    await service.remove('old prefix/deleted.png', config);
    await service.remove('old prefix/missing.png', config);
    await assert.rejects(service.remove('old prefix/failure.png', config), {code: 'NotFound'});
    assert.deepEqual(requests, [
      ['DELETE', '/media/old%20prefix/deleted.png'],
      ['DELETE', '/media/old%20prefix/missing.png'],
      ['DELETE', '/media/old%20prefix/failure.png']
    ]);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('unified upload registers local audio once and retains stored bytes when registration fails', async() => {
  const {uploadMedia} = require('../../src/service/media-upload');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'firekylin-media-integration-'));
  global.think.UPLOAD_PATH = path.join(root, 'stored');
  const service = new FilesSdkUpload();
  service.formatNow = () => '20261118';
  let registrations = 0;
  try {
    for (const fail of [false, true]) {
      const name = fail ? 'failed.ogg' : 'voice.ogg';
      const filename = path.join(root, name);
      await fs.writeFile(filename, 'OggS-audio');
      const operation = uploadMedia({file: {path: filename, name, size: 10, type: 'audio/ogg'},
        config: {type: 'local', name}, userId: 18}, {
        getUploader: () => service,
        createAttachment: async input => {
          registrations++;
          assert.equal(input.userId, 18);
          assert.equal(input.file.type, 'audio/ogg');
          if (fail) throw new Error('database unavailable');
          return {id: 33};
        }
      });
      if (fail) await assert.rejects(operation, {code: 'MEDIA_REGISTRATION_FAILED'});
      else assert.deepEqual(await operation, {url: '/uploads/20261118/voice.ogg', id: 33});
      assert.equal(await fs.readFile(path.join(root, 'stored', '20261118', name), 'utf8'), 'OggS-audio');
    }
    assert.equal(registrations, 2);
  } finally {
    await fs.rm(root, {recursive: true, force: true});
  }
});
