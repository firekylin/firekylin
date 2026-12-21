'use strict';

async function migrate({getModel, config}) {
  const type = config.type;
  const prefix = config[type]?.prefix ?? 'fk_';
  if (!/^[a-zA-Z0-9_]*$/.test(prefix)) throw new Error('Invalid database prefix');
  const column = type === 'postgresql' ? 'ADD COLUMN IF NOT EXISTS anchor TEXT' : 'ADD COLUMN anchor TEXT';
  try {
    await getModel('comment').query(`ALTER TABLE ${prefix}comment ${column}`);
  } catch (error) {
    if (!/duplicate column/i.test(error.message)) throw error;
  }
}

module.exports = {version: 1, migrate};
