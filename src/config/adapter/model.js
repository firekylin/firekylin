const path = require('path');
const mysql = require('think-model-mysql2');
const pgsql = require('think-model-postgresql');
const {getContext} = require('../../../lib/project-context');

let context;
let legacyModule;
try {
  context = getContext();
  legacyModule = context.legacy ? require('../db') : undefined; // eslint-disable-line import/extensions
} catch {
  // The legacy installer creates db.js on setup. Use environment settings until then.
}
const legacyDatabase = legacyModule?.default || legacyModule;
const projectDatabase = context?.legacy ? undefined : context?.config?.database;
const type = projectDatabase?.type || legacyDatabase?.type || process.env.FK_DB_MODE || 'mysql';
const sqlite = type === 'sqlite' ? require('think-model-sqlite') : undefined;

const isDev = think.env === 'development';
const msc = projectDatabase || (legacyDatabase?.type && legacyDatabase.adapter?.[type]) || {
  host: process.env.FK_DB_HOST,
  port: process.env.FK_DB_PORT,
  database: process.env.FK_DB_DATABASE,
  user: process.env.FK_DB_USER,
  password: process.env.FK_DB_PASSWORD,
  prefix: process.env.FK_DB_PREFIX,
  encoding: process.env.FK_DB_ENCODING,
  path: process.env.FK_DB_PATH,
  ssl: process.env.FK_DB_SSL,
};
const mysqlEncoding = msc.encoding || 'utf8mb4';

module.exports = {
  type,
  common: {
    logConnect: isDev,
    logSql: isDev,
    logger: msg => think.logger.info(msg)
  },
  mysql: {
    handle: mysql,
    dateStrings: true,
    host: msc.host,
    port: msc.port,
    database: msc.database,
    user: msc.user,
    password: msc.password,
    prefix: msc.prefix,
    encoding: mysqlEncoding
  },
  tidb: {
    handle: mysql,
    dateStrings: true,
    host: msc.host,
    port: msc.port,
    database: msc.database,
    user: msc.user,
    password: msc.password,
    prefix: msc.prefix,
    encoding: mysqlEncoding,
    ssl: {
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true
    }
  },
  postgresql: {
    handle: pgsql,
    user: msc.user,
    password: msc.password,
    database: msc.database,
    host: msc.host,
    port: msc.port,
    prefix: msc.prefix,
    connectionLimit: 1,
    max: msc.max ?? 1,
    ssl: msc.ssl ? { rejectUnauthorized: false } : false,
  },
  sqlite: {
    handle: sqlite,
    path: process.env.FIREKYLIN_PROJECT_PATH && msc.path
      ? path.dirname(path.resolve(process.env.FIREKYLIN_PROJECT_PATH, msc.path))
      : msc.path,
    database: process.env.FIREKYLIN_PROJECT_PATH && msc.path
      ? path.basename(msc.path, '.sqlite')
      : msc.database,
    prefix: msc.prefix
  }
};
