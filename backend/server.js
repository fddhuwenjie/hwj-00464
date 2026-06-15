const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const moment = require('moment');
const { initDatabase, seedData, getDb } = require('./database');

const app = express();
const PORT = 8464;
const JWT_SECRET = 'library-secret-key-2024';

app.use(cors());
app.use(express.json());

process.on('unhandledRejection', (reason, promise) => {
  console.error('[未处理的Promise拒绝]', reason);
});

process.on('uncaughtException', (err) => {
  console.error('[未捕获的异常]', err.message, err.stack);
});

const db = getDb();

function generateTimeSlots() {
  const slots = [];
  for (let h = 6; h < 22; h++) {
    const start = `${h.toString().padStart(2, '0')}:00`;
    const end = `${(h + 1).toString().padStart(2, '0')}:00`;
    slots.push({ start, end, label: `${start}-${end}` });
  }
  return slots;
}

function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) return res.status(401).json({ error: '未登录' });

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ error: '登录已过期' });
    req.user = user;
    next();
  });
}

function requireAdmin(req, res, next) {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: '需要管理员权限' });
  }
  next();
}

function checkViolationBan(userId) {
  return new Promise((resolve, reject) => {
    const weekStart = moment().startOf('week').format('YYYY-MM-DD');
    db.get(
      'SELECT COUNT(*) as count FROM violations WHERE user_id = ? AND date >= ?',
      [userId, weekStart],
      (err, row) => {
        if (err) reject(err);
        resolve(row ? row.count >= 3 : false);
      }
    );
  });
}

function getTodayReservationsCount(userId, date) {
  return new Promise((resolve, reject) => {
    const queryDate = date || moment().format('YYYY-MM-DD');
    db.get(
      'SELECT COUNT(*) as count FROM reservations WHERE user_id = ? AND date = ? AND status != "cancelled" AND status != "violation"',
      [userId, queryDate],
      (err, row) => {
        if (err) reject(err);
        resolve(row ? row.count : 0);
      }
    );
  });
}

function isSlotPast(startTime, date) {
  const now = moment();
  const slotDate = date || moment().format('YYYY-MM-DD');
  const slotTime = moment(`${slotDate} ${startTime}`, 'YYYY-MM-DD HH:mm');
  if (slotTime.isBefore(now)) {
    return true;
  }
  return false;
}

function computeDurationMinutes(checkInTime, date, startTime, endTime) {
  const checkIn = moment(checkInTime);
  const end = moment(`${date} ${endTime}`);
  let duration = null;
  if (checkIn.isValid() && end.isValid()) {
    duration = end.diff(checkIn, 'minutes');
  }
  if (duration === null || isNaN(duration) || duration <= 0) {
    const start = moment(startTime, 'HH:mm');
    const fallbackEnd = moment(endTime, 'HH:mm');
    if (start.isValid() && fallbackEnd.isValid()) {
      duration = fallbackEnd.diff(start, 'minutes');
    }
  }
  if (duration === null || isNaN(duration) || duration <= 0) {
    duration = 60;
  }
  const result = Math.max(duration, 1);
  return isNaN(result) || result === null || result <= 0 ? 60 : result;
}

app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body;
  db.get('SELECT * FROM users WHERE username = ?', [username], async (err, user) => {
    if (err) {
      console.error('[登录错误] 查询用户失败:', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
    if (!user) return res.status(400).json({ error: '用户名或密码错误' });
    if (user.is_blacklisted) return res.status(403).json({ error: '您已被列入黑名单，禁止预约' });

    const valid = await bcrypt.compare(password, user.password);
    if (!valid) return res.status(400).json({ error: '用户名或密码错误' });

    const token = jwt.sign(
      { id: user.id, username: user.username, role: user.role, name: user.name },
      JWT_SECRET,
      { expiresIn: '24h' }
    );

    res.json({
      token,
      user: {
        id: user.id,
        username: user.username,
        name: user.name,
        role: user.role,
        student_id: user.student_id
      }
    });
  });
});

app.get('/api/rooms', (req, res) => {
  db.all('SELECT * FROM rooms', (err, rooms) => {
    if (err) {
      console.error('[房间列表错误] 查询房间失败:', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
    res.json(rooms);
  });
});

app.get('/api/seats/:roomId', (req, res) => {
  const { roomId } = req.params;
  const { date, time } = req.query;
  
  db.all('SELECT * FROM seats WHERE room_id = ? ORDER BY row_pos, col_pos', [roomId], (err, seats) => {
    if (err) {
      console.error('[座位列表错误] 查询座位失败:', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
    
    const queryDate = date || moment().format('YYYY-MM-DD');
    const queryTime = time || moment().format('HH:mm');
    
    db.all(
      'SELECT * FROM reservations WHERE room_id = ? AND date = ? AND start_time <= ? AND end_time > ?',
      [roomId, queryDate, queryTime, queryTime],
      (err, reservations) => {
        if (err) {
          console.error('[座位列表错误] 查询预约失败:', err.message, err.stack);
          return res.status(500).json({ error: '服务器错误' });
        }
        
        const reservationMap = {};
        reservations.forEach(r => {
          reservationMap[r.seat_id] = r;
        });
        
        const seatsWithStatus = seats.map(seat => {
          const reservation = reservationMap[seat.id];
          let status = 'available';
          
          if (seat.is_closed) {
            status = 'closed';
          } else if (reservation) {
            if (reservation.status === 'checked_in') {
              status = reservation.temporary_leave_time ? 'temporary_leave' : 'in_use';
            } else if (reservation.status === 'reserved') {
              status = 'reserved';
            }
          }
          
          return { ...seat, status, current_reservation: reservation };
        });
        
        res.json(seatsWithStatus);
      }
    );
  });
});

app.get('/api/seats/stats', (req, res) => {
  const { date, time } = req.query;
  const queryDate = date || moment().format('YYYY-MM-DD');
  const queryTime = time || moment().format('HH:mm');
  
  db.all('SELECT * FROM rooms', (err, rooms) => {
    if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
    
    const result = {};
    let completed = 0;
    
    rooms.forEach(room => {
      db.all('SELECT * FROM seats WHERE room_id = ?', [room.id], (err, seats) => {
        if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
        
        db.all(
          'SELECT * FROM reservations WHERE room_id = ? AND date = ? AND start_time <= ? AND end_time > ?',
          [room.id, queryDate, queryTime, queryTime],
          (err, reservations) => {
            if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
            
            const resMap = {};
            reservations.forEach(r => {
              if (r.status === 'reserved' || r.status === 'checked_in') {
                resMap[r.seat_id] = r;
              }
            });
            
            const stats = {
              total: seats.length,
              available: 0,
              byType: { normal: 0, window: 0, power: 0, private: 0 }
            };
            
            seats.forEach(seat => {
              if (!seat.is_closed && !resMap[seat.id]) {
                stats.available++;
                stats.byType[seat.type] = (stats.byType[seat.type] || 0) + 1;
              }
            });
            
            result[room.id] = { room, stats };
            completed++;
            
            if (completed === rooms.length) {
              res.json(result);
            }
          }
        );
      });
    });
  });
});

app.get('/api/timeslots', (req, res) => {
  const { date } = req.query;
  const slots = generateTimeSlots().map(slot => {
    return {
      ...slot,
      isPast: isSlotPast(slot.start, date)
    };
  });
  res.json(slots);
});

app.post('/api/reservations', authenticateToken, async (req, res) => {
  const { seatId, roomId, date, startTime, endTime } = req.body;
  const userId = req.user.id;

  if (isSlotPast(startTime, date)) {
    return res.status(400).json({ error: '不能预约已过去的时段' });
  }

  try {
    const banned = await checkViolationBan(userId);
    if (banned) {
      return res.status(400).json({ error: '本周违约次数已达3次，禁止预约' });
    }

    const todayCount = await getTodayReservationsCount(userId, date);
    if (todayCount >= 3) {
      return res.status(400).json({ error: '每人每天最多预约3个时段' });
    }
  } catch (err) {
    console.error('[预约错误] 前置检查失败:', err.message, err.stack);
    return res.status(500).json({ error: '服务器错误' });
  }

  db.get(
    'SELECT * FROM seats WHERE id = ? AND is_closed = 0',
    [seatId],
    (err, seat) => {
      if (err) {
        console.error('[预约错误] 查询座位失败:', err.message, err.stack);
        return res.status(500).json({ error: '服务器错误' });
      }
      if (!seat) return res.status(400).json({ error: '座位不存在或已关闭' });

      db.get(
        'SELECT * FROM reservations WHERE seat_id = ? AND date = ? AND start_time = ? AND status IN ("reserved", "checked_in")',
        [seatId, date, startTime],
        (err, existing) => {
          if (err) {
            console.error('[预约错误] 查询重复预约失败:', err.message, err.stack);
            return res.status(500).json({ error: '服务器错误' });
          }
          if (existing) return res.status(400).json({ error: '该时段已被预约' });

          db.get(
            'SELECT * FROM reservations WHERE user_id = ? AND date = ? AND start_time = ? AND status IN ("reserved", "checked_in")',
            [userId, date, startTime],
            (err, conflict) => {
              if (err) {
                console.error('[预约错误] 查询冲突预约失败:', err.message, err.stack);
                return res.status(500).json({ error: '服务器错误' });
              }
              if (conflict) return res.status(400).json({ error: '您已预约了该时段的其他座位' });

              const verificationCode = Math.floor(1000 + Math.random() * 9000).toString();
              const createdAt = moment().format('YYYY-MM-DD HH:mm:ss');

              db.run(
                'INSERT INTO reservations (user_id, seat_id, room_id, date, start_time, end_time, verification_code, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                [userId, seatId, roomId, date, startTime, endTime, verificationCode, createdAt],
                function(err) {
                  if (err) {
                    console.error('[预约错误] 插入预约失败:', err.message, err.stack);
                    return res.status(500).json({ error: '服务器错误' });
                  }
                  res.json({
                    id: this.lastID,
                    verificationCode,
                    message: '预约成功，请在15分钟内签到'
                  });
                }
              );
            }
          );
        }
      );
    }
  );
});

app.get('/api/reservations/my', authenticateToken, (req, res) => {
  const userId = req.user.id;
  const today = moment().format('YYYY-MM-DD');
  
  db.all(
    `SELECT r.*, s.seat_code, s.type, rm.name as room_name 
     FROM reservations r 
     JOIN seats s ON r.seat_id = s.id 
     JOIN rooms rm ON r.room_id = rm.id 
     WHERE r.user_id = ? 
     ORDER BY r.date DESC, r.start_time DESC`,
    [userId],
    (err, rows) => {
      if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
      
      const current = [];
      const history = [];
      
      rows.forEach(row => {
        if (row.date >= today && (row.status === 'reserved' || row.status === 'checked_in')) {
          current.push(row);
        } else {
          history.push(row);
        }
      });
      
      res.json({ current, history });
    }
  );
});

app.post('/api/reservations/:id/checkin', authenticateToken, (req, res) => {
  const { id } = req.params;
  const { seatCode, verificationCode } = req.body;
  const userId = req.user.id;

  db.get(
    'SELECT r.*, s.seat_code FROM reservations r JOIN seats s ON r.seat_id = s.id WHERE r.id = ? AND r.user_id = ?',
    [id, userId],
    (err, reservation) => {
      if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
      if (!reservation) return res.status(404).json({ error: '预约不存在' });
      if (reservation.status !== 'reserved') return res.status(400).json({ error: '该预约状态不允许签到' });
      
      const createdAt = moment(reservation.created_at);
      if (moment().diff(createdAt, 'minutes') > 15) {
        db.run('UPDATE reservations SET status = "violation" WHERE id = ?', [id], (err) => {
          db.run(
            'INSERT INTO violations (user_id, reservation_id, reason, date) VALUES (?, ?, ?, ?)',
            [userId, id, '预约后15分钟未签到', moment().format('YYYY-MM-DD')]
          );
        });
        return res.status(400).json({ error: '签到超时，预约已取消，记违约一次' });
      }

      if (reservation.seat_code !== seatCode) {
        return res.status(400).json({ error: '座位编号不匹配' });
      }
      if (reservation.verification_code !== verificationCode) {
        return res.status(400).json({ error: '验证码错误' });
      }

      db.run(
        'UPDATE reservations SET status = "checked_in", check_in_time = ? WHERE id = ?',
        [moment().format('YYYY-MM-DD HH:mm:ss'), id],
        (err) => {
          if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
          res.json({ message: '签到成功' });
        }
      );
    }
  );
});

app.post('/api/reservations/:id/temporary-leave', authenticateToken, (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  db.get(
    'SELECT * FROM reservations WHERE id = ? AND user_id = ?',
    [id, userId],
    (err, reservation) => {
      if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
      if (!reservation) return res.status(404).json({ error: '预约不存在' });
      if (reservation.status !== 'checked_in') return res.status(400).json({ error: '请先签到' });

      db.run(
        'UPDATE reservations SET temporary_leave_time = ? WHERE id = ?',
        [moment().format('YYYY-MM-DD HH:mm:ss'), id],
        (err) => {
          if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
          res.json({ message: '暂离成功，请在30分钟内返回' });
        }
      );
    }
  );
});

app.post('/api/reservations/:id/return', authenticateToken, (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  db.get(
    'SELECT * FROM reservations WHERE id = ? AND user_id = ?',
    [id, userId],
    (err, reservation) => {
      if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
      if (!reservation) return res.status(404).json({ error: '预约不存在' });
      if (!reservation.temporary_leave_time) return res.status(400).json({ error: '未处于暂离状态' });

      db.run(
        'UPDATE reservations SET temporary_leave_time = NULL WHERE id = ?',
        [id],
        (err) => {
          if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
          res.json({ message: '返回成功' });
        }
      );
    }
  );
});

app.post('/api/reservations/:id/checkout', authenticateToken, (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  db.get(
    'SELECT * FROM reservations WHERE id = ? AND user_id = ?',
    [id, userId],
    (err, reservation) => {
      if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
      if (!reservation) return res.status(404).json({ error: '预约不存在' });
      if (reservation.status !== 'checked_in') return res.status(400).json({ error: '请先签到' });

      const checkOutTime = moment();
      const checkInTime = moment(reservation.check_in_time);
      let duration = checkInTime.isValid() ? checkOutTime.diff(checkInTime, 'minutes') : NaN;
      if (!duration || isNaN(duration) || duration <= 0) {
        duration = computeDurationMinutes(
          reservation.check_in_time,
          reservation.date,
          reservation.start_time,
          reservation.end_time
        );
      }
      duration = Math.max(duration, 1);

      db.run(
        'UPDATE reservations SET status = "completed", check_out_time = ? WHERE id = ?',
        [checkOutTime.format('YYYY-MM-DD HH:mm:ss'), id],
        (err) => {
          if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
          
          db.run(
            'INSERT INTO usage_history (user_id, seat_id, room_id, date, start_time, end_time, duration_minutes) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [userId, reservation.seat_id, reservation.room_id, reservation.date, reservation.start_time, reservation.end_time, Math.max(duration, 1) || 60],
            (err) => {
              if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
              res.json({ message: '签离成功' });
            }
          );
        }
      );
    }
  );
});

app.post('/api/reservations/:id/cancel', authenticateToken, (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  db.get(
    'SELECT * FROM reservations WHERE id = ? AND user_id = ?',
    [id, userId],
    (err, reservation) => {
      if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
      if (!reservation) return res.status(404).json({ error: '预约不存在' });
      if (reservation.status !== 'reserved') return res.status(400).json({ error: '该状态无法取消' });

      db.run(
        'UPDATE reservations SET status = "cancelled" WHERE id = ?',
        [id],
        (err) => {
          if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
          res.json({ message: '取消成功' });
        }
      );
    }
  );
});

app.get('/api/violations/my', authenticateToken, (req, res) => {
  const userId = req.user.id;
  db.all(
    'SELECT v.*, r.date as reservation_date, r.start_time, s.seat_code FROM violations v LEFT JOIN reservations r ON v.reservation_id = r.id LEFT JOIN seats s ON r.seat_id = s.id WHERE v.user_id = ? ORDER BY v.date DESC',
    [userId],
    (err, rows) => {
      if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
      res.json(rows);
    }
  );
});

app.get('/api/favorites', authenticateToken, (req, res) => {
  const userId = req.user.id;
  db.all(
    'SELECT f.*, s.seat_code, s.type, rm.name as room_name, rm.id as room_id FROM favorites f JOIN seats s ON f.seat_id = s.id JOIN rooms rm ON s.room_id = rm.id WHERE f.user_id = ? ORDER BY f.created_at DESC',
    [userId],
    (err, rows) => {
      if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
      res.json(rows);
    }
  );
});

app.post('/api/favorites', authenticateToken, (req, res) => {
  const { seatId } = req.body;
  const userId = req.user.id;
  const createdAt = moment().format('YYYY-MM-DD HH:mm:ss');

  db.run(
    'INSERT OR IGNORE INTO favorites (user_id, seat_id, created_at) VALUES (?, ?, ?)',
    [userId, seatId, createdAt],
    function(err) {
      if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
      res.json({ message: '收藏成功' });
    }
  );
});

app.delete('/api/favorites/:seatId', authenticateToken, (req, res) => {
  const { seatId } = req.params;
  const userId = req.user.id;

  db.run(
    'DELETE FROM favorites WHERE user_id = ? AND seat_id = ?',
    [userId, seatId],
    (err) => {
      if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
      res.json({ message: '取消收藏成功' });
    }
  );
});

app.get('/api/usage/stats', authenticateToken, (req, res) => {
  const userId = req.user.id;
  const weekStart = moment().startOf('week').format('YYYY-MM-DD');
  const monthStart = moment().startOf('month').format('YYYY-MM-DD');

  db.get(
    'SELECT COALESCE(SUM(duration_minutes), 0) as total FROM usage_history WHERE user_id = ?',
    [userId],
    (err, totalRow) => {
      if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
      
      db.get(
        'SELECT COALESCE(SUM(duration_minutes), 0) as week FROM usage_history WHERE user_id = ? AND date >= ?',
        [userId, weekStart],
        (err, weekRow) => {
          if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
          
          db.get(
            'SELECT COALESCE(SUM(duration_minutes), 0) as month FROM usage_history WHERE user_id = ? AND date >= ?',
            [userId, monthStart],
            (err, monthRow) => {
              if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
              
              db.all(
                'SELECT start_time, COUNT(*) as count FROM reservations WHERE user_id = ? AND status = "completed" GROUP BY start_time ORDER BY count DESC LIMIT 3',
                [userId],
                (err, timeHabits) => {
                  if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
                  
                  db.all(
                    'SELECT room_id, rm.name as room_name, COUNT(*) as count FROM reservations r JOIN rooms rm ON r.room_id = rm.id WHERE user_id = ? AND status = "completed" GROUP BY room_id ORDER BY count DESC LIMIT 3',
                    [userId],
                    (err, roomHabits) => {
                      if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
                      
                      res.json({
                        totalMinutes: totalRow.total,
                        weekMinutes: weekRow.week,
                        monthMinutes: monthRow.month,
                        favoriteTimes: timeHabits,
                        favoriteRooms: roomHabits
                      });
                    }
                  );
                }
              );
            }
          );
        }
      );
    }
  );
});

app.get('/api/peak-forecast', (req, res) => {
  const slots = generateTimeSlots();
  
  db.all(
    `SELECT date, start_time, COUNT(*) as count 
     FROM reservations 
     WHERE date >= date('now', '-7 days') 
     AND status IN ('checked_in', 'completed')
     GROUP BY date, start_time`,
    (err, rows) => {
      if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
      
      const slotCounts = {};
      slots.forEach(slot => {
        slotCounts[slot.start] = [];
      });
      
      rows.forEach(row => {
        if (slotCounts[row.start_time]) {
          slotCounts[row.start_time].push(row.count);
        }
      });
      
      const forecast = slots.map(slot => {
        const counts = slotCounts[slot.start] || [];
        const avg = counts.length > 0 ? counts.reduce((a, b) => a + b, 0) / counts.length : 0;
        const totalSeats = 66;
        const usageRate = totalSeats > 0 ? (avg / totalSeats * 100).toFixed(1) : 0;
        
        let level = 'low';
        if (usageRate >= 70) level = 'high';
        else if (usageRate >= 40) level = 'medium';
        
        return {
          ...slot,
          avgUsage: avg.toFixed(1),
          usageRate: `${usageRate}%`,
          level
        };
      });
      
      res.json(forecast);
    }
  );
});

app.get('/api/admin/seats', authenticateToken, requireAdmin, (req, res) => {
  db.all(
    'SELECT s.*, rm.name as room_name FROM seats s JOIN rooms rm ON s.room_id = rm.id ORDER BY rm.id, s.seat_code',
    (err, rows) => {
      if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
      res.json(rows);
    }
  );
});

app.put('/api/admin/seats/:id/toggle-close', authenticateToken, requireAdmin, (req, res) => {
  const { id } = req.params;
  db.get('SELECT * FROM seats WHERE id = ?', [id], (err, seat) => {
    if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
    if (!seat) return res.status(404).json({ error: '座位不存在' });
    
    const newStatus = seat.is_closed ? 0 : 1;
    db.run('UPDATE seats SET is_closed = ? WHERE id = ?', [newStatus, id], (err) => {
      if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
      res.json({ message: newStatus ? '座位已关闭' : '座位已开放', is_closed: newStatus });
    });
  });
});

app.get('/api/admin/users', authenticateToken, requireAdmin, (req, res) => {
  db.all(
    'SELECT u.*, (SELECT COUNT(*) FROM violations v WHERE v.user_id = u.id) as violation_count FROM users u WHERE role = "user" ORDER BY u.id',
    (err, rows) => {
      if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
      res.json(rows);
    }
  );
});

app.put('/api/admin/users/:id/toggle-blacklist', authenticateToken, requireAdmin, (req, res) => {
  const { id } = req.params;
  const { reason } = req.body;
  
  db.get('SELECT * FROM users WHERE id = ?', [id], (err, user) => {
    if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
    if (!user) return res.status(404).json({ error: '用户不存在' });
    
    const newStatus = user.is_blacklisted ? 0 : 1;
    const newReason = newStatus ? (reason || '管理员操作') : null;
    
    db.run('UPDATE users SET is_blacklisted = ?, blacklist_reason = ? WHERE id = ?', [newStatus, newReason, id], (err) => {
      if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
      res.json({ message: newStatus ? '已加入黑名单' : '已移出黑名单', is_blacklisted: newStatus });
    });
  });
});

app.get('/api/admin/reports/usage', authenticateToken, requireAdmin, (req, res) => {
  const { date } = req.query;
  const queryDate = date || moment().format('YYYY-MM-DD');
  
  db.all('SELECT * FROM rooms', (err, rooms) => {
    if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
    
    const slots = generateTimeSlots();
    const result = {};
    
    let completed = 0;
    rooms.forEach(room => {
      result[room.id] = {
        room,
        bySlot: {}
      };
      
      let slotCompleted = 0;
      slots.forEach(slot => {
        db.get(
          'SELECT COUNT(*) as count FROM reservations WHERE room_id = ? AND date = ? AND start_time = ? AND status IN ("reserved", "checked_in", "completed")',
          [room.id, queryDate, slot.start],
          (err, row) => {
            if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
            
            db.get('SELECT COUNT(*) as total FROM seats WHERE room_id = ?', [room.id], (err, totalRow) => {
              if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
              
              const total = totalRow.total;
              const used = row.count;
              const rate = total > 0 ? (used / total * 100).toFixed(1) : 0;
              
              result[room.id].bySlot[slot.start] = {
                slot: slot.label,
                used,
                total,
                rate: `${rate}%`
              };
              
              slotCompleted++;
              if (slotCompleted === slots.length) {
                completed++;
                if (completed === rooms.length) {
                  res.json(result);
                }
              }
            });
          }
        );
      });
    });
  });
});

app.get('/api/admin/export/reservations', authenticateToken, requireAdmin, (req, res) => {
  const { date } = req.query;
  const queryDate = date || moment().format('YYYY-MM-DD');
  
  db.all(
    `SELECT r.id, u.name as user_name, u.student_id, s.seat_code, rm.name as room_name, 
            r.date, r.start_time, r.end_time, r.status, r.check_in_time, r.check_out_time
     FROM reservations r
     JOIN users u ON r.user_id = u.id
     JOIN seats s ON r.seat_id = s.id
     JOIN rooms rm ON r.room_id = rm.id
     WHERE r.date = ?
     ORDER BY r.created_at`,
    [queryDate],
    (err, rows) => {
      if (err) {
      console.error('[数据库错误]', err.message, err.stack);
      return res.status(500).json({ error: '服务器错误' });
    }
      
      const statusMap = {
        'reserved': '已预约',
        'checked_in': '使用中',
        'completed': '已完成',
        'cancelled': '已取消',
        'violation': '违约'
      };
      
      let csv = '预约ID,姓名,学号,座位号,自习室,日期,开始时间,结束时间,状态,签到时间,签离时间\n';
      rows.forEach(row => {
        csv += `${row.id},${row.user_name},${row.student_id},${row.seat_code},${row.room_name},${row.date},${row.start_time},${row.end_time},${statusMap[row.status] || row.status},${row.check_in_time || ''},${row.check_out_time || ''}\n`;
      });
      
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="reservations_${queryDate}.csv"`);
      res.send('\ufeff' + csv);
    }
  );
});

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

app.use((err, req, res, next) => {
  console.error('[全局错误处理]', err.message, err.stack);
  if (!res.headersSent) {
    res.status(500).json({ error: '服务器错误' });
  }
});

async function startServer() {
  try {
    await initDatabase();
    await seedData();
    
    setInterval(() => {
      const now = moment();
      
      db.all(
        'SELECT * FROM reservations WHERE status = "reserved"',
        (err, reservations) => {
          if (err) {
            console.error('[定时任务错误] 查询待签到预约失败:', err.message, err.stack);
            return;
          }
          reservations.forEach(r => {
            const createdAt = moment(r.created_at);
            if (now.diff(createdAt, 'minutes') > 15) {
              db.run('UPDATE reservations SET status = "violation" WHERE id = ?', [r.id], (err) => {
                if (err) console.error('[定时任务错误] 更新预约状态失败:', err.message);
              });
              db.run('INSERT INTO violations (user_id, reservation_id, reason, date) VALUES (?, ?, ?, ?)',
                [r.user_id, r.id, '预约后15分钟未签到', moment().format('YYYY-MM-DD')],
                (err) => {
                  if (err) console.error('[定时任务错误] 插入违约记录失败:', err.message);
                });
            }
          });
        }
      );
      
      db.all(
        'SELECT * FROM reservations WHERE status = "checked_in" AND temporary_leave_time IS NOT NULL',
        (err, reservations) => {
          if (err) {
            console.error('[定时任务错误] 查询暂离预约失败:', err.message, err.stack);
            return;
          }
          reservations.forEach(r => {
            const leaveTime = moment(r.temporary_leave_time);
            if (now.diff(leaveTime, 'minutes') > 30) {
              db.run('UPDATE reservations SET status = "completed", temporary_leave_time = NULL, check_out_time = ? WHERE id = ?',
                [now.format('YYYY-MM-DD HH:mm:ss'), r.id],
                (err) => {
                  if (err) console.error('[定时任务错误] 更新暂离预约状态失败:', err.message);
                });
            }
          });
        }
      );
      
      const today = moment().format('YYYY-MM-DD');
      const currentTime = now.format('HH:mm');
      db.all(
        'SELECT * FROM reservations WHERE status = "checked_in" AND date = ? AND end_time <= ? AND check_in_time IS NOT NULL',
        [today, currentTime],
        (err, reservations) => {
          if (err) {
            console.error('[定时任务错误] 查询到期预约失败:', err.message, err.stack);
            return;
          }
          reservations.forEach(r => {
            const duration = computeDurationMinutes(
              r.check_in_time,
              r.date,
              r.start_time,
              r.end_time
            );
            const endTime = moment(`${r.date} ${r.end_time}`);
            db.run('UPDATE reservations SET status = "completed", check_out_time = ? WHERE id = ?',
              [endTime.format('YYYY-MM-DD HH:mm:ss'), r.id],
              (err) => {
                if (err) console.error('[定时任务错误] 更新到期预约状态失败:', err.message);
              });
            db.run('INSERT INTO usage_history (user_id, seat_id, room_id, date, start_time, end_time, duration_minutes) VALUES (?, ?, ?, ?, ?, ?, ?)',
              [r.user_id, r.seat_id, r.room_id, r.date, r.start_time, r.end_time, Math.max(duration, 1) || 60],
              (err) => {
                if (err) console.error('[定时任务错误] 插入使用记录失败:', err.message);
              });
          });
        }
      );
    }, 60000);
    
    app.listen(PORT, () => {
      console.log(`图书馆座位预约系统后端运行在 http://localhost:${PORT}`);
    });
  } catch (err) {
    console.error('启动失败:', err);
  }
}

startServer();
