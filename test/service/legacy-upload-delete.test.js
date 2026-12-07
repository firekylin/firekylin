const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {promisify} = require('node:util');
const qiniu = require('qiniu');
const upyun = require('upyun');

const previousThink = global.think;
global.think = {Service: class {}, promisify};
const QiniuUpload = require('../../src/service/upload/qiniu');
const UpyunUpload = require('../../src/service/upload/upyun');

test.after(() => {
  global.think = previousThink;
});

test('Qiniu passes through the uploaded key and distinguishes missing objects from failed deletes', async t => {
  const config = {bucket: 'media', accessKey: 'key', secretKey: 'secret', origin: 'cdn.example.com'};
  const key = 'images/20261207/etag.png';
  const service = new QiniuUpload();
  t.mock.method(service, 'makeUploadToken', () => 'token');
  t.mock.method(service, 'uploadToQiniu', async() => ({key}));

  let storedKey;
  const url = await service.run('/temporary', config, value => { storedKey = value; });
  assert.equal(url, `http://cdn.example.com/${key}`);
  assert.equal(storedKey, key);

  let statusCode = 200;
  const remove = t.mock.method(qiniu.rs.BucketManager.prototype, 'delete', async(bucket, objectKey) => {
    assert.equal(bucket, config.bucket);
    assert.equal(objectKey, key);
    return {ok: () => statusCode === 200, resp: {statusCode}};
  });
  await service.remove(storedKey, config);
  statusCode = 612;
  await service.remove(storedKey, config);
  statusCode = 403;
  await assert.rejects(service.remove(storedKey, config), /Qiniu delete failed \(403\)/);
  assert.equal(remove.mock.callCount(), 3);
});

test('Upyun keeps its uploaded path and propagates delete failures', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'firekylin-upyun-'));
  t.after(async() => fs.rm(directory, {recursive: true, force: true}));
  const filename = path.join(directory, 'temporary');
  await fs.writeFile(filename, 'file contents');
  const config = {
    upyunBucket: 'media',
    operater: 'operator',
    password: 'secret',
    upyunPrefix: 'images',
    upyunOrigin: 'https://cdn.example.com/static',
    file: {name: 'photo.png'}
  };
  const key = 'images/20261207/temporary.png';
  const service = new UpyunUpload();
  t.mock.method(service, 'formatNow', () => '20261207');
  t.mock.method(upyun.Client.prototype, 'putFile', async(objectKey, body) => {
    assert.equal(objectKey, key);
    assert.equal(body.toString(), 'file contents');
    return true;
  });

  let storedKey;
  const url = await service.run(filename, config, value => { storedKey = value; });
  assert.equal(url, `https://cdn.example.com/static/${key}`);
  assert.equal(storedKey, key);

  const denied = new Error('access denied');
  let result = true;
  const remove = t.mock.method(upyun.Client.prototype, 'deleteFile', async(objectKey) => {
    assert.equal(objectKey, key);
    if (result === denied) {
      throw denied;
    }
    return result;
  });
  await service.remove(storedKey, config);
  result = false;
  await service.remove(storedKey, config);
  result = denied;
  await assert.rejects(service.remove(storedKey, config), denied);
  await assert.rejects(service.remove('//example.com/photo.png', config), /Invalid Upyun object key/);
  assert.equal(remove.mock.callCount(), 3);
});
