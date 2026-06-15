const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const bcrypt = require('bcryptjs');
const moment = require('moment');

const dbPath = path.join(__dirname, 'library.db');
const db = new sqlite3.Database(dbPath);

function initDatabase() {
  return new Promise((resolve, reject) => {
    db.serialize(() => {
      db.run(`CREATE TABLE IF NOT EXISTS rooms (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        code TEXT NOT NULL UNIQUE,
        description TEXT,
        rows INTEGER NOT NULL,
        cols INTEGER NOT NULL
      )`);

      db.run(`CREATE TABLE IF NOT EXISTS seats (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        room_id INTEGER NOT NULL,
        seat_code TEXT NOT NULL,
        type TEXT NOT NULL DEFAULT 'normal',
        row_pos INTEGER NOT NULL,
        col_pos INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'available',
        is_closed INTEGER DEFAULT 0,
        FOREIGN KEY (room_id) REFERENCES rooms(id)
      )`);

      db.run(`CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        password TEXT NOT NULL,
        name TEXT NOT NULL,
        student_id TEXT UNIQUE,
        phone TEXT,
        role TEXT NOT NULL DEFAULT 'user',
        is_blacklisted INTEGER DEFAULT 0,
        blacklist_reason TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      )`);

      db.run(`CREATE TABLE IF NOT EXISTS reservations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        seat_id INTEGER NOT NULL,
        room_id INTEGER NOT NULL,
        date TEXT NOT NULL,
        start_time TEXT NOT NULL,
        end_time TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'reserved',
        check_in_time TEXT,
        check_out_time TEXT,
        temporary_leave_time TEXT,
        verification_code TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id),
        FOREIGN KEY (seat_id) REFERENCES seats(id),
        FOREIGN KEY (room_id) REFERENCES rooms(id)
      )`);

      db.run(`CREATE TABLE IF NOT EXISTS violations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        reservation_id INTEGER,
        reason TEXT NOT NULL,
        date TEXT NOT NULL,
        penalty_weeks INTEGER DEFAULT 1,
        FOREIGN KEY (user_id) REFERENCES users(id),
        FOREIGN KEY (reservation_id) REFERENCES reservations(id)
      )`);

      db.run(`CREATE TABLE IF NOT EXISTS favorites (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        seat_id INTEGER NOT NULL,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id),
        FOREIGN KEY (seat_id) REFERENCES seats(id),
        UNIQUE(user_id, seat_id)
      )`);

      db.run(`CREATE TABLE IF NOT EXISTS usage_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        seat_id INTEGER NOT NULL,
        room_id INTEGER NOT NULL,
        date TEXT NOT NULL,
        start_time TEXT NOT NULL,
        end_time TEXT NOT NULL,
        duration_minutes INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (user_id) REFERENCES users(id)
      )`);

      resolve();
    });
  });
}

function seedData() {
  return new Promise((resolve, reject) => {
    db.get('SELECT COUNT(*) as count FROM rooms', (err, row) => {
      if (err) reject(err);
      if (row.count > 0) {
        resolve();
        return;
      }

      const today = moment().format('YYYY-MM-DD');
      const now = moment();

      db.serialize(() => {
        const stmtRoom = db.prepare('INSERT INTO rooms (name, code, description, rows, cols) VALUES (?, ?, ?, ?, ?)');
        stmtRoom.run('主馆A区', 'A', '主馆一楼A区自习室', 6, 5);
        stmtRoom.run('主馆B区', 'B', '主馆二楼B区自习室', 5, 4);
        stmtRoom.run('分馆', 'C', '分馆自习室', 4, 4);
        stmtRoom.finalize();

        const types = ['normal', 'window', 'power', 'private'];
        const stmtSeat = db.prepare('INSERT INTO seats (room_id, seat_code, type, row_pos, col_pos) VALUES (?, ?, ?, ?, ?)');
        
        for (let r = 0; r < 6; r++) {
          for (let c = 0; c < 5; c++) {
            const typeIdx = (r + c) % 4;
            stmtSeat.run(1, `A${r * 5 + c + 1}`, types[typeIdx], r, c);
          }
        }
        
        for (let r = 0; r < 5; r++) {
          for (let c = 0; c < 4; c++) {
            const typeIdx = (r + c + 1) % 4;
            stmtSeat.run(2, `B${r * 4 + c + 1}`, types[typeIdx], r, c);
          }
        }
        
        for (let r = 0; r < 4; r++) {
          for (let c = 0; c < 4; c++) {
            const typeIdx = (r + c + 2) % 4;
            stmtSeat.run(3, `C${r * 4 + c + 1}`, types[typeIdx], r, c);
          }
        }
        stmtSeat.finalize();

        const stmtUser = db.prepare('INSERT INTO users (username, password, name, student_id, phone, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
        const users = [
          { username: 'admin', password: 'admin123', name: '管理员', student_id: 'ADMIN001', role: 'admin' },
          { username: 'user1', password: '123456', name: '张三', student_id: '2024001', role: 'user' },
          { username: 'user2', password: '123456', name: '李四', student_id: '2024002', role: 'user' },
          { username: 'user3', password: '123456', name: '王五', student_id: '2024003', role: 'user' },
          { username: 'user4', password: '123456', name: '赵六', student_id: '2024004', role: 'user' },
          { username: 'user5', password: '123456', name: '孙七', student_id: '2024005', role: 'user' },
          { username: 'user6', password: '123456', name: '周八', student_id: '2024006', role: 'user' },
          { username: 'user7', password: '123456', name: '吴九', student_id: '2024007', role: 'user' },
          { username: 'user8', password: '123456', name: '郑十', student_id: '2024008', role: 'user' },
          { username: 'user9', password: '123456', name: '冯十一', student_id: '2024009', role: 'user' }
        ];

        const userCreatedAt = now.format('YYYY-MM-DD HH:mm:ss');
        users.forEach(u => {
          const hashed = bcrypt.hashSync(u.password, 8);
          stmtUser.run(u.username, hashed, u.name, u.student_id, `138${Math.floor(Math.random() * 100000000)}`, u.role, userCreatedAt);
        });
        stmtUser.finalize();

        const timeSlots = ['09:00-10:00', '10:00-11:00', '11:00-12:00', '14:00-15:00', '15:00-16:00', '16:00-17:00', '18:00-19:00', '19:00-20:00', '20:00-21:00'];
        const stmtRes = db.prepare('INSERT INTO reservations (user_id, seat_id, room_id, date, start_time, end_time, status, verification_code, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
        
        let reservationId = 1;
        
        for (let i = 0; i < 15; i++) {
          const userId = (i % 9) + 2;
          const seatId = (i % 50) + 1;
          const roomId = seatId <= 30 ? 1 : (seatId <= 50 ? 2 : 3);
          const slot = timeSlots[i % timeSlots.length];
          const [start, end] = slot.split('-');
          
          let status = 'reserved';
          let checkIn = null;
          const code = Math.floor(1000 + Math.random() * 9000).toString();
          
          if (i === 0 || i === 1) {
            status = 'checked_in';
            checkIn = now.format('YYYY-MM-DD HH:mm:ss');
          }
          if (i === 2) {
            status = 'violation';
          }
          
          stmtRes.run(userId, seatId, roomId, today, start, end, status, code, now.format('YYYY-MM-DD HH:mm:ss'), function(err) {
            if (err) {
              console.error('seedData 插入预约失败:', err);
              return;
            }
            const newId = this.lastID;
            
            if (status === 'checked_in' && checkIn) {
              db.run('UPDATE reservations SET check_in_time = ? WHERE id = ?', [checkIn, newId]);
            }
            
            if (i === 2) {
              db.run('INSERT INTO violations (user_id, reservation_id, reason, date, penalty_weeks) VALUES (?, ?, ?, ?, ?)', 
                [userId, newId, '预约后15分钟未签到', today, 1]);
            }
          });
        }
        stmtRes.finalize();

        resolve();
      });
    });
  });
}

function getDb() {
  return db;
}

module.exports = { initDatabase, seedData, getDb };
