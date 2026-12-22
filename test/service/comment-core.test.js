'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {createWalineCore} = require('@waline/core');
const {CommentAdapter, UserAdapter} = require('../../src/service/comment-adapter');

const userConstants = {USER_COMMENTER: 4, USER_AVAILABLE: 1};

class MemoryModel {
  constructor() { this.rows = []; this.nextId = 1 }
  matches(row, where = {}) {
    return Object.entries(where).every(([key, value]) => {
      if (key === '_complex') return this.matches(row, value);
      if (key === '_logic') return true;
      if (!Array.isArray(value)) return row[key] === value;
      const [operator, operand] = value;
      if (operator === 'IN') return operand.includes(row[key]);
      if (operator === 'NOT IN') return !operand.includes(row[key]);
      if (operator === '!=') return row[key] !== operand;
      if (operator === '>') return row[key] > operand;
      return true;
    });
  }
  async select(where = {}, options = {}) {
    let rows = this.rows.filter(row => this.matches(row, where));
    if (options.order) {
      const order = options.order;
      rows = rows.sort((a, b) => {
        for (const item of order) {
          if (a[item.field] === b[item.field]) continue;
          const result = a[item.field] > b[item.field] ? 1 : -1;
          return item.direction === 'desc' ? -result : result;
        }
        return 0;
      });
    }
    return rows.slice(options.offset || 0, options.limit ? (options.offset || 0) + options.limit : undefined).map(row => ({...row}));
  }
  async count(where = {}) { return this.rows.filter(row => this.matches(row, where)).length }
  async add(data) { const row = {...data, objectId: String(this.nextId++)}; this.rows.push(row); return {...row} }
  async update(data, where) {
    return this.rows.filter(row => this.matches(row, where)).map(row => {
      Object.assign(row, typeof data === 'function' ? data(row) : data);
      return {...row};
    });
  }
  async delete(where) { this.rows = this.rows.filter(row => !this.matches(row, where)) }
}

test('Waline core creates, lists and counts comments', async() => {
  const Comment = new MemoryModel();
  const core = createWalineCore({
    models: {Comment, Counter: new MemoryModel(), Users: new MemoryModel()},
    services: {markdown: {render: value => `<p>${value}</p>`}}
  });
  const ctx = {headers: {}, state: {}, ip: '127.0.0.1'};
  const created = await core.comment.create({url: '/post/hello.html', comment: 'Hello', nick: 'Tester'}, ctx);
  assert.equal(created.comment, '<p>Hello</p>');
  const list = await core.comment.list({path: '/post/hello.html'}, ctx);
  assert.equal(list.count, 1);
  assert.equal(list.data[0].nick, 'Tester');
  assert.deepEqual(await core.comment.count({url: '/post/hello.html'}, ctx), [1]);
});

test('Waline core keeps waiting comments private', async() => {
  const Comment = new MemoryModel();
  const core = createWalineCore({
    models: {Comment, Counter: new MemoryModel(), Users: new MemoryModel()},
    config: {audit: true}
  });
  const ctx = {headers: {}, state: {}, ip: '127.0.0.1'};
  await core.comment.create({url: '/post/a.html', comment: 'Review me'}, ctx);
  assert.equal((await core.comment.list({path: '/post/a.html'}, ctx)).count, 0);
});

test('comment list includes parsed browser and operating system', async() => {
  const core = createWalineCore({
    models: {Comment: new MemoryModel(), Counter: new MemoryModel(), Users: new MemoryModel()},
    services: {userAgent: {parse: require('ua-parser-js')}}
  });
  const ctx = {headers: {}, state: {}, ip: '127.0.0.1'};
  await core.comment.create({url: '/post/a.html', comment: 'Hello', nick: 'Tester', ua: 'Windows NT 10.0 Chrome/120.0 Safari/537.36'}, ctx);
  const list = await core.comment.list({path: '/post/a.html'}, ctx);
  assert.equal(list.data[0].browser, 'Chrome120.0');
  assert.equal(list.data[0].os, 'Windows 10');
  await core.comment.create({url: '/post/unknown.html', comment: 'Unknown', nick: 'Tester', ua: 'unknown'}, {...ctx, ip: '127.0.0.2'});
  const unknown = await core.comment.list({path: '/post/unknown.html'}, ctx);
  assert.equal(unknown.data[0].browser, '');
  assert.equal(unknown.data[0].os, '');
});

test('Waline core rejects anonymous comments when login is required', async() => {
  const core = createWalineCore({
    models: {Comment: new MemoryModel(), Counter: new MemoryModel(), Users: new MemoryModel()},
    config: {forceLogin: true}
  });
  const ctx = {headers: {}, state: {}, ip: '127.0.0.1'};

  await assert.rejects(
    core.comment.create({url: '/post/a.html', comment: 'Anonymous'}, ctx),
    error => error.code === 'UNAUTHORIZED' && error.status === 401
  );
});

test('signed-in users without a website can post plain and annotated comments', async() => {
  const core = createWalineCore({
    models: {Comment: new MemoryModel(), Counter: new MemoryModel(), Users: new MemoryModel()},
    config: {forceLogin: true}
  });
  const adapter = new UserAdapter();
  const row = {
    id: 7,
    name: 'Reader',
    email: 'reader@example.com',
    url: null,
    type: userConstants.USER_COMMENTER,
    status: userConstants.USER_AVAILABLE
  };
  const userInfo = adapter.toApi(row);
  const ctx = {headers: {}, state: {userInfo}};
  const input = {
    url: '/post/hello.html',
    nick: userInfo.display_name,
    mail: userInfo.email,
    link: userInfo.url
  };
  const plain = await core.comment.create({...input, comment: 'Plain'}, ctx);
  assert.equal(plain.link, '');

  const anchor = {
    version: 1,
    quote: {exact: 'Hello', prefix: '', suffix: ''},
    position: {start: 0, end: 5}
  };
  const annotated = await core.comment.create({...input, comment: 'Annotated', anchor}, ctx);
  assert.deepEqual(annotated.anchor, anchor);
  assert.equal(adapter.toApi({...row, url: 'https://example.com/'}).url, 'https://example.com/');
});

test('comment login verifies the password without exposing it in profiles or sessions', async t => {
  const previousThink = global.think;
  const previousFirekylin = global.firekylin;
  global.think = {Service: class {}, md5: value => value};
  global.firekylin = userConstants;
  t.after(() => {
    global.think = previousThink;
    global.firekylin = previousFirekylin;
  });
  const CommentService = require('../../src/service/comment');
  const email = 'user@example.com';
  const user = {
    where() {
      return this;
    },
    field(fields) {
      this.fields = fields.split(',');
      return this;
    },
    async select() {
      return [{
        id: 1, email, url: null, type: firekylin.USER_COMMENTER, status: firekylin.USER_AVAILABLE, password: 'hash'
      }];
    },
    checkPassword({password}, value) {
      return password === 'hash' && value === 'salt-password';
    }
  };
  const models = {
    options: {getOptions: async() => ({password_salt: 'salt-', jwt_secret: 'test-secret'})},
    user
  };
  const {core} = await new CommentService().create({model: name => models[name]});
  const ctx = {state: {}};
  const result = await core.auth.login({email, password: 'password'}, ctx);
  assert.ok(user.fields.includes('password'));
  assert.equal(result.url, '');
  assert.equal(result.password, undefined);
  assert.ok(result.token);
  await assert.rejects(core.auth.login({email, password: 'wrong'}, ctx), {code: 'LOGIN_FAILED'});

  const session = await core.auth.resolveSession({token: result.token}, ctx);
  assert.equal(session.email, email);
  assert.equal(session.url, '');
  assert.equal(session.password, undefined);
  assert.ok(!user.fields.includes('password'));
  const profile = await core.user.get({email}, {state: {userInfo: {type: 'administrator'}}});
  assert.equal(profile.email, email);
  assert.equal(profile.password, undefined);
});

test('Waline hottest sorting uses Firekylin likes before pagination', async t => {
  const Model = require('think-model/lib/model');
  const model = new Model('comment', {
    handle: require('think-model-sqlite'),
    database: 'comment-order',
    path: ':memory:',
    prefix: 'test_',
    logConnect: false
  });
  const socket = model.db().query.socket();
  t.after(() => socket.close());
  await model.query(`CREATE TABLE test_comment (
    id INTEGER PRIMARY KEY, post_id INTEGER, rid TEXT, status TEXT, sticky INTEGER, "like" INTEGER
  )`);
  await model.query(`INSERT INTO test_comment VALUES
    (1, 42, NULL, 'approved', 0, 10),
    (2, 42, NULL, 'approved', 0, 1),
    (3, 42, NULL, 'approved', 1, 0)`);
  const Comment = new CommentAdapter(model, async() => 42);
  const core = createWalineCore({models: {Comment, Counter: new MemoryModel(), Users: new MemoryModel()}});
  const result = await core.comment.list({
    path: '/post/hello.html',
    sortBy: 'like_desc',
    pageSize: 2
  }, {state: {}});
  assert.deepEqual(result.data.map(item => item.objectId), ['3', '1']);
});

test('native anchors survive SQLite migration and preserve paged thread identity', async t => {
  const Model = require('think-model/lib/model');
  const {migrate} = require('../../src/service/migration/060-comment-anchor');
  const model = new Model('comment', {
    handle: require('think-model-sqlite'),
    database: 'comment-anchors',
    path: ':memory:',
    prefix: 'test_',
    logConnect: false
  });
  const socket = model.db().query.socket();
  t.after(() => socket.close());
  await model.query(`CREATE TABLE test_comment (
    id INTEGER PRIMARY KEY, post_id INTEGER, rid TEXT, pid TEXT, comment TEXT, status TEXT, sticky INTEGER, "like" INTEGER
  )`);
  await model.query(`INSERT INTO test_comment VALUES (7, 42, NULL, NULL, 'Old comment', 'approved', 0, 0)`);
  const migration = {getModel: () => model, config: {type: 'sqlite', sqlite: {prefix: 'test_'}}};
  await migrate(migration);
  await migrate(migration);
  const [old] = await model.where({id: 7}).select();
  assert.equal(old.anchor, null);
  assert.equal(old.comment, 'Old comment');

  const quote = exact => JSON.stringify({
    version: 1,
    quote: {exact, prefix: '', suffix: ''},
    position: {start: 0, end: exact.length}
  });
  await model.add({id: 101, post_id: 42, status: 'approved', comment: 'First', anchor: quote('第一处')});
  await model.add({id: 102, post_id: 42, status: 'approved', comment: 'Second', anchor: quote('第二处')});
  await model.add({id: 103, post_id: 42, status: 'approved', comment: 'Reply', rid: '101', pid: '101'});
  await model.add({id: 104, post_id: 42, status: 'waiting', comment: 'Waiting', anchor: quote('待审核')});
  await model.add({id: 105, post_id: 43, status: 'approved', comment: 'Other article', anchor: quote('其他文章')});

  const path = '/post/hello.html';
  const Comment = new CommentAdapter(model, async url => url === path ? 42 : null);
  const core = createWalineCore({models: {Comment, Counter: new MemoryModel(), Users: new MemoryModel()}});
  const ctx = {state: {}};
  const first = await core.comment.anchors({path, pageSize: 1}, ctx);
  const second = await core.comment.anchors({path, pageSize: 1, page: 2}, ctx);
  assert.equal(first.totalPages, 2);
  assert.deepEqual([...first.anchors, ...second.anchors].map(({objectId, replyCount}) => [objectId, replyCount]),
    [['101', 1], ['102', 0]]);
  const threads = await core.comment.list({path, ids: '101,104,105'}, ctx);
  assert.deepEqual(threads.data.map(item => item.objectId), ['101']);
  assert.deepEqual(threads.data[0].children.map(item => item.objectId), ['103']);
});
