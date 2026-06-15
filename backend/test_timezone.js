const sqlite3 = require('sqlite3').verbose();
const moment = require('moment');

const db = new sqlite3.Database('./test_timezone.db');

db.serialize(() => {
  db.run('CREATE TABLE IF NOT EXISTS test (id INTEGER PRIMARY KEY, created_at TEXT DEFAULT CURRENT_TIMESTAMP, val TEXT)');
  
  db.run('INSERT INTO test (val) VALUES (?)', ['auto']);
  
  db.run('INSERT INTO test (val, created_at) VALUES (?, ?)', ['manual', moment().format('YYYY-MM-DD HH:mm:ss')]);
  
  db.all('SELECT * FROM test', (err, rows) => {
    if (err) {
      console.error('查询失败:', err);
      return;
    }
    console.log('=== 时间对比 ===');
    console.log('当前本地时间:', moment().format('YYYY-MM-DD HH:mm:ss'));
    console.log('');
    rows.forEach(row => {
      console.log(row.val + ':');
      console.log('  数据库值:', row.created_at);
      const diffMinutes = moment().diff(moment(row.created_at), 'minutes');
      console.log('  与当前时间差(分钟):', diffMinutes);
      console.log('');
    });
    db.close();
  });
});
