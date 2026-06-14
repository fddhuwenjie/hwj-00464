/* ========================================
 * 图书馆座位预约系统 - 前端应用
 * ======================================== */

/* ========================================
 * 1. 全局配置与工具函数
 * ======================================== */

const API_BASE_URL = 'http://localhost:8464/api';

const SEAT_TYPE_MAP = {
  normal: { label: '普通座', icon: '' },
  window: { label: '靠窗座', icon: '🪟' },
  power: { label: '电源座', icon: '⚡' },
  private: { label: '独立隔间', icon: '🚪' }
};

const SEAT_STATUS_MAP = {
  available: { label: '空闲', color: '#10b981' },
  reserved: { label: '已预约', color: '#f59e0b' },
  in_use: { label: '使用中', color: '#ef4444' },
  temporary_leave: { label: '暂离', color: '#8b5cf6' },
  closed: { label: '维修中', color: '#6b7280' }
};

const ROLE_MAP = {
  admin: '管理员',
  user: '普通用户'
};

function getToken() {
  return localStorage.getItem('library_token');
}

function setToken(token) {
  localStorage.setItem('library_token', token);
}

function removeToken() {
  localStorage.removeItem('library_token');
}

function getUser() {
  const user = localStorage.getItem('library_user');
  return user ? JSON.parse(user) : null;
}

function setUser(user) {
  localStorage.setItem('library_user', JSON.stringify(user));
}

function removeUser() {
  localStorage.removeItem('library_user');
}

function getFavorites() {
  const favs = localStorage.getItem('library_favorites');
  return favs ? JSON.parse(favs) : [];
}

function setFavorites(favs) {
  localStorage.setItem('library_favorites', JSON.stringify(favs));
}

async function request(url, options = {}) {
  const token = getToken();
  const headers = {
    'Content-Type': 'application/json',
    ...options.headers
  };
  
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  try {
    const response = await fetch(`${API_BASE_URL}${url}`, {
      ...options,
      headers
    });

    if (response.status === 401 || response.status === 403) {
      removeToken();
      removeUser();
      showToast('登录已过期，请重新登录', 'error');
      navigateTo('login');
      return null;
    }

    const data = await response.json();
    
    if (!response.ok) {
      throw new Error(data.error || '请求失败');
    }
    
    return data;
  } catch (error) {
    if (error.message !== 'Failed to fetch') {
      showToast(error.message, 'error');
    }
    throw error;
  }
}

let toastTimeout = null;
function showToast(message, type = 'info') {
  const toast = document.getElementById('toast');
  if (!toast) return;

  const icons = {
    success: '✓',
    error: '✕',
    warning: '⚠',
    info: 'ℹ'
  };

  toast.innerHTML = `
    <div class="toast-icon">${icons[type]}</div>
    <div class="toast-content">
      <div class="toast-title">${type === 'success' ? '成功' : type === 'error' ? '错误' : type === 'warning' ? '警告' : '提示'}</div>
      <div class="toast-message">${message}</div>
    </div>
    <button class="toast-close" onclick="this.parentElement.classList.remove('visible')">×</button>
  `;
  
  toast.className = `toast ${type} visible`;

  if (toastTimeout) {
    clearTimeout(toastTimeout);
  }

  toastTimeout = setTimeout(() => {
    toast.classList.remove('visible');
  }, 3000);
}

function formatMinutesToHours(minutes) {
  if (!minutes) return '0';
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hours === 0) return `${mins}分钟`;
  if (mins === 0) return `${hours}小时`;
  return `${hours}小时${mins}分钟`;
}

function formatMinutesToHoursDecimal(minutes) {
  if (!minutes) return '0';
  return (minutes / 60).toFixed(1);
}

function showModal(content) {
  const modal = document.getElementById('modal');
  const modalBody = document.getElementById('modalBody');
  if (modal && modalBody) {
    modalBody.innerHTML = content;
    modal.classList.add('visible');
  }
}

function hideModal() {
  const modal = document.getElementById('modal');
  if (modal) {
    modal.classList.remove('visible');
  }
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function formatDate(dateStr) {
  if (!dateStr) return '';
  const date = new Date(dateStr);
  return date.toLocaleDateString('zh-CN');
}

function getToday() {
  return new Date().toISOString().split('T')[0];
}

/* ========================================
 * 2. 登录认证模块
 * ======================================== */

function initLoginForm() {
  const loginForm = document.getElementById('loginForm');
  if (loginForm) {
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const username = document.getElementById('username').value.trim();
      const password = document.getElementById('password').value;

      if (!username || !password) {
        showToast('请输入用户名和密码', 'warning');
        return;
      }

      try {
        const data = await request('/auth/login', {
          method: 'POST',
          body: JSON.stringify({ username, password })
        });

        if (data) {
          setToken(data.token);
          setUser(data.user);
          showToast(`欢迎回来，${data.user.name}！`, 'success');
          updateNavigation();
          navigateTo('seats');
          startPolling();
        }
      } catch (error) {
        console.error('登录失败:', error);
      }
    });
  }
}

function logout() {
  removeToken();
  removeUser();
  stopPolling();
  showToast('已退出登录', 'info');
  closeUserDropdown();
  updateNavigation();
  navigateTo('login');
}

/* ========================================
 * 3. 用户下拉菜单模块
 * ======================================== */

function initUserDropdown() {
  const userInfo = document.getElementById('userInfo');
  if (!userInfo) return;

  userInfo.addEventListener('click', (e) => {
    e.stopPropagation();
    if (userInfo.classList.contains('visible')) {
      userInfo.classList.toggle('open');
    }
  });

  document.addEventListener('click', (e) => {
    if (!userInfo.contains(e.target)) {
      userInfo.classList.remove('open');
    }
  });

  const dropdown = document.getElementById('userDropdown');
  if (dropdown) {
    dropdown.addEventListener('click', (e) => {
      e.stopPropagation();
      const item = e.target.closest('[data-action]');
      if (!item) return;
      
      const action = item.dataset.action;
      handleDropdownAction(action);
    });
  }
}

function closeUserDropdown() {
  const userInfo = document.getElementById('userInfo');
  if (userInfo) {
    userInfo.classList.remove('open');
  }
}

function handleDropdownAction(action) {
  closeUserDropdown();
  switch (action) {
    case 'profile':
      navigateTo('profile');
      break;
    case 'reservations':
      navigateTo('profile');
      break;
    case 'logout':
      logout();
      break;
  }
}

/* ========================================
 * 4. 页面导航模块
 * ======================================== */

let currentPage = 'login';
let pollingInterval = null;

const NAV_ITEMS = [
  { page: 'seats', label: '座位地图', roles: ['user', 'admin'] },
  { page: 'reserve', label: '预约座位', roles: ['user', 'admin'] },
  { page: 'checkin', label: '签到签离', roles: ['user', 'admin'] },
  { page: 'profile', label: '个人中心', roles: ['user', 'admin'] },
  { page: 'admin', label: '管理后台', roles: ['admin'] }
];

function updateNavigation() {
  const user = getUser();
  const nav = document.getElementById('nav');
  const userInfo = document.getElementById('userInfo');
  const userName = document.getElementById('userName');
  const userAvatar = document.getElementById('userAvatar');
  const dropdownUserName = document.getElementById('dropdownUserName');
  const dropdownUserRole = document.getElementById('dropdownUserRole');

  if (!nav) return;

  if (user) {
    const allowedNavs = NAV_ITEMS.filter(item => 
      item.roles.includes(user.role)
    );

    nav.innerHTML = allowedNavs.map(item => 
      `<a href="#" data-page="${item.page}" class="nav-link">${item.label}</a>`
    ).join('');

    nav.querySelectorAll('.nav-link').forEach(link => {
      link.addEventListener('click', (e) => {
        e.preventDefault();
        const page = link.dataset.page;
        navigateTo(page);
      });
    });

    if (userInfo && userName && userAvatar) {
      userName.textContent = user.name;
      userAvatar.textContent = user.name ? user.name.charAt(0).toUpperCase() : 'U';
      if (dropdownUserName) {
        dropdownUserName.textContent = user.name;
      }
      if (dropdownUserRole) {
        dropdownUserRole.textContent = ROLE_MAP[user.role] || user.role;
      }
      userInfo.classList.add('visible');
    }
  } else {
    nav.innerHTML = '<a href="#" data-page="login" class="nav-link active">登录</a>';
    const loginLink = nav.querySelector('.nav-link');
    if (loginLink) {
      loginLink.addEventListener('click', (e) => {
        e.preventDefault();
        navigateTo('login');
      });
    }
    if (userInfo) {
      userInfo.classList.remove('visible');
    }
  }
}

function navigateTo(page) {
  document.querySelectorAll('.page').forEach(p => {
    p.classList.remove('active');
  });

  const targetPage = document.getElementById(`page-${page}`);
  if (targetPage) {
    targetPage.classList.add('active');
  }

  document.querySelectorAll('.nav-link').forEach(link => {
    link.classList.remove('active');
    if (link.dataset.page === page) {
      link.classList.add('active');
    }
  });

  if (page === 'login') {
    document.body.classList.add('login-active');
  } else {
    document.body.classList.remove('login-active');
  }

  currentPage = page;
  window.scrollTo({ top: 0, behavior: 'smooth' });
  loadPageData(page);
}

function loadPageData(page) {
  switch (page) {
    case 'seats':
      loadSeatMap();
      loadSeatStats();
      loadPeakForecast();
      break;
    case 'reserve':
      loadRoomsForReserve();
      loadTimeSlots();
      loadFavorites();
      break;
    case 'checkin':
      loadPendingReservations();
      loadCurrentReservations();
      break;
    case 'profile':
      loadUsageStats();
      loadMyReservations();
      loadViolations();
      loadFavoritesForProfile();
      break;
    case 'admin':
      loadAdminSeats();
      loadAdminUsers();
      break;
  }
}

/* ========================================
 * 5. 座位地图模块
 * ======================================== */

let currentRoomId = null;
let rooms = [];

async function loadSeatMap() {
  try {
    rooms = await request('/rooms');
    if (!rooms || rooms.length === 0) {
      document.getElementById('seatMap').innerHTML = '<div class="empty-state">暂无自习室数据</div>';
      return;
    }

    const roomTabs = document.getElementById('roomTabs');
    roomTabs.innerHTML = rooms.map((room, index) => 
      `<button class="room-tab ${index === 0 ? 'active' : ''}" data-room-id="${room.id}">${escapeHtml(room.name)}</button>`
    ).join('');

    roomTabs.querySelectorAll('.room-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        roomTabs.querySelectorAll('.room-tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        currentRoomId = parseInt(tab.dataset.roomId);
        renderSeats(currentRoomId);
      });
    });

    currentRoomId = rooms[0].id;
    renderSeats(currentRoomId);
  } catch (error) {
    console.error('加载座位地图失败:', error);
  }
}

async function renderSeats(roomId) {
  try {
    const seats = await request(`/seats/${roomId}`);
    const room = rooms.find(r => r.id === roomId);
    const seatMap = document.getElementById('seatMap');

    if (!seats || seats.length === 0) {
      seatMap.innerHTML = '<div class="empty-state">暂无座位数据</div>';
      return;
    }

    seatMap.style.setProperty('--seat-cols', room.cols);
    seatMap.dataset.cols = room.cols;

    seatMap.innerHTML = seats.map(seat => {
      const typeClass = seat.type || 'normal';
      const statusClass = seat.status || 'available';
      
      return `
        <div class="seat ${statusClass} ${typeClass}" data-seat-id="${seat.id}">
          <span class="seat-number">${escapeHtml(seat.seat_code)}</span>
        </div>
      `;
    }).join('');

    seatMap.querySelectorAll('.seat').forEach(seatEl => {
      seatEl.addEventListener('click', () => {
        const seatId = parseInt(seatEl.dataset.seatId);
        const seat = seats.find(s => s.id === seatId);
        if (seat) {
          showSeatDetail(seat);
        }
      });
    });
  } catch (error) {
    console.error('渲染座位失败:', error);
  }
}

function showSeatDetail(seat) {
  const statusInfo = SEAT_STATUS_MAP[seat.status];
  const typeInfo = SEAT_TYPE_MAP[seat.type];
  const room = rooms.find(r => r.id === seat.room_id);
  const statusClass = seat.status;

  const content = `
    <h3 class="modal-title">座位详情 - ${escapeHtml(seat.seat_code)}</h3>
    <div class="seat-detail">
      <p class="detail-row"><strong>所属自习室：</strong>${escapeHtml(room?.name || '未知')}</p>
      <p class="detail-row"><strong>座位类型：</strong>${typeInfo?.icon || ''} ${typeInfo?.label || '普通座'}</p>
      <p class="detail-row"><strong>当前状态：</strong><span class="status-badge ${statusClass}">${statusInfo?.label || '未知'}</span></p>
      <p class="detail-row"><strong>位置：</strong>第${seat.row_pos}排，第${seat.col_pos}列</p>
      ${seat.current_reservation ? `
        <p class="detail-row"><strong>预约人：</strong>${seat.current_reservation.user_id ? '已被预约' : '-'}</p>
        <p class="detail-row"><strong>预约时段：</strong>${seat.current_reservation.start_time} - ${seat.current_reservation.end_time}</p>
      ` : ''}
    </div>
    <div class="modal-actions">
      <button class="btn btn-primary" onclick="toggleFavorite(${seat.id})">
        ${isFavorite(seat.id) ? '取消收藏' : '⭐ 收藏座位'}
      </button>
      ${seat.status === 'available' ? `
        <button class="btn btn-success" onclick="quickReserve(${seat.id}, ${seat.room_id})">
          立即预约
        </button>
      ` : ''}
      <button class="btn btn-secondary" onclick="hideModal()">关闭</button>
    </div>
  `;
  showModal(content);
}

function isFavorite(seatId) {
  const favs = getFavorites();
  return favs.includes(seatId);
}

async function toggleFavorite(seatId) {
  try {
    if (isFavorite(seatId)) {
      await request(`/favorites/${seatId}`, { method: 'DELETE' });
      const favs = getFavorites().filter(id => id !== seatId);
      setFavorites(favs);
      showToast('已取消收藏', 'success');
    } else {
      await request('/favorites', {
        method: 'POST',
        body: JSON.stringify({ seatId })
      });
      const favs = getFavorites();
      favs.push(seatId);
      setFavorites(favs);
      showToast('收藏成功', 'success');
    }
    hideModal();
    if (currentPage === 'reserve') {
      loadFavorites();
    }
    if (currentPage === 'profile') {
      loadFavoritesForProfile();
    }
  } catch (error) {
    console.error('收藏操作失败:', error);
  }
}

function quickReserve(seatId, roomId) {
  hideModal();
  navigateTo('reserve');
  setTimeout(() => {
    const roomSelect = document.getElementById('reserveRoom');
    const seatSelect = document.getElementById('reserveSeat');
    if (roomSelect) {
      roomSelect.value = roomId;
      loadSeatsForRoom(roomId, seatId);
    }
  }, 100);
}

async function loadSeatStats() {
  try {
    const stats = await request('/seats/stats');
    const statsBar = document.getElementById('statsBar');
    
    if (!stats) return;

    let totalAvailable = 0;
    let totalSeats = 0;
    const byType = { normal: 0, window: 0, power: 0, private: 0 };

    Object.values(stats).forEach(item => {
      totalAvailable += item.stats.available;
      totalSeats += item.stats.total;
      Object.keys(byType).forEach(type => {
        byType[type] += item.stats.byType[type] || 0;
      });
    });

    statsBar.innerHTML = `
      <div class="seat-stat-item">
        <div class="seat-stat-color available-color"></div>
        <span class="seat-stat-label">空闲座位</span>
        <span class="seat-stat-value">${totalAvailable}/${totalSeats}</span>
      </div>
      <div class="seat-stat-item">
        <div class="seat-stat-color normal-color"></div>
        <span class="seat-stat-label">普通座</span>
        <span class="seat-stat-value">${byType.normal}</span>
      </div>
      <div class="seat-stat-item">
        <div class="seat-stat-color window-color"></div>
        <span class="seat-stat-label">靠窗座</span>
        <span class="seat-stat-value">${byType.window}</span>
      </div>
      <div class="seat-stat-item">
        <div class="seat-stat-color power-color"></div>
        <span class="seat-stat-label">电源座</span>
        <span class="seat-stat-value">${byType.power}</span>
      </div>
      <div class="seat-stat-item">
        <div class="seat-stat-color private-color"></div>
        <span class="seat-stat-label">独立隔间</span>
        <span class="seat-stat-value">${byType.private}</span>
      </div>
    `;
  } catch (error) {
    console.error('加载座位统计失败:', error);
  }
}

async function loadPeakForecast() {
  try {
    const forecast = await request('/peak-forecast');
    const peakList = document.getElementById('peakForecast');
    
    if (!forecast) return;

    peakList.innerHTML = forecast.map(item => {
      let colorClass = 'level-1';
      if (item.level === 'high') colorClass = 'level-5';
      else if (item.level === 'medium') colorClass = 'level-3';

      return `
        <div class="peak-item">
          <span class="peak-time">${item.label}</span>
          <div class="peak-bar">
            <div class="peak-fill ${colorClass}"></div>
          </div>
          <span class="peak-rate">${item.usageRate}</span>
        </div>
      `;
    }).join('');

    forecast.forEach((item, index) => {
      const fillEl = peakList.querySelectorAll('.peak-fill')[index];
      if (fillEl) {
        fillEl.style.width = item.usageRate;
      }
    });
  } catch (error) {
    console.error('加载高峰预测失败:', error);
  }
}

/* ========================================
 * 6. 预约模块
 * ======================================== */

let selectedTimeSlots = [];

async function loadRoomsForReserve() {
  try {
    rooms = await request('/rooms');
    const roomSelect = document.getElementById('reserveRoom');
    
    roomSelect.innerHTML = '<option value="">请选择自习室</option>' + 
      rooms.map(room => `<option value="${room.id}">${escapeHtml(room.name)}</option>`).join('');

    roomSelect.addEventListener('change', () => {
      const roomId = parseInt(roomSelect.value);
      loadSeatsForRoom(roomId);
    });
  } catch (error) {
    console.error('加载自习室失败:', error);
  }
}

async function loadSeatsForRoom(roomId, preselectSeatId = null) {
  try {
    const seats = await request(`/seats/${roomId}`);
    const seatSelect = document.getElementById('reserveSeat');
    
    const availableSeats = seats.filter(s => s.status === 'available');
    
    seatSelect.innerHTML = availableSeats.length > 0 
      ? '<option value="">请选择座位</option>' + availableSeats.map(seat => 
          `<option value="${seat.id}" ${preselectSeatId === seat.id ? 'selected' : ''}>${escapeHtml(seat.seat_code)} - ${SEAT_TYPE_MAP[seat.type]?.label || '普通座'}</option>`
        ).join('')
      : '<option value="">当前自习室暂无可用座位</option>';
  } catch (error) {
    console.error('加载座位失败:', error);
  }
}

async function loadTimeSlots() {
  try {
    const slots = await request('/timeslots');
    const timeSlotsContainer = document.getElementById('timeSlots');
    
    selectedTimeSlots = [];
    timeSlotsContainer.innerHTML = slots.map(slot => 
      `<div class="time-slot ${slot.isPast ? 'time-slot-past' : ''}" 
            data-start="${slot.start}" data-end="${slot.end}"
            ${slot.isPast ? 'title="该时段已过期"' : ''}>
         <div class="time-slot-time">${slot.label}</div>
         <div class="time-slot-status">${slot.isPast ? '已过期' : '可预约'}</div>
       </div>`
    ).join('');

    timeSlotsContainer.querySelectorAll('.time-slot:not(.time-slot-past)').forEach(slotEl => {
      slotEl.addEventListener('click', () => {
        const start = slotEl.dataset.start;
        const end = slotEl.dataset.end;
        
        if (slotEl.classList.contains('selected')) {
          slotEl.classList.remove('selected');
          selectedTimeSlots = selectedTimeSlots.filter(s => s.start !== start);
        } else {
          if (selectedTimeSlots.length >= 3) {
            showToast('每天最多预约3个时段', 'warning');
            return;
          }
          slotEl.classList.add('selected');
          selectedTimeSlots.push({ start, end });
        }
      });
    });
  } catch (error) {
    console.error('加载时段失败:', error);
  }
}

async function loadFavorites() {
  try {
    const favorites = await request('/favorites');
    const favoritesList = document.getElementById('favoritesList');
    
    if (!favorites || favorites.length === 0) {
      favoritesList.innerHTML = '<div class="empty-state">暂无收藏的座位</div>';
      return;
    }

    favoritesList.innerHTML = favorites.map(fav => `
      <div class="favorite-item">
        <div class="favorite-info">
          <div class="favorite-icon">${SEAT_TYPE_MAP[fav.type]?.icon || ''}</div>
          <div class="favorite-details">
            <h4>${escapeHtml(fav.seat_code)} - ${escapeHtml(fav.room_name)}</h4>
            <p>${SEAT_TYPE_MAP[fav.type]?.label || '普通座'}</p>
          </div>
        </div>
        <div class="favorite-actions">
          <button class="btn btn-primary btn-sm" onclick="quickReserve(${fav.seat_id}, ${fav.room_id})">预约</button>
          <button class="btn btn-secondary btn-sm" onclick="toggleFavorite(${fav.seat_id})">取消收藏</button>
        </div>
      </div>
    `).join('');
  } catch (error) {
    console.error('加载收藏失败:', error);
  }
}

function initReserveButton() {
  const reserveBtn = document.getElementById('reserveBtn');
  if (reserveBtn) {
    reserveBtn.addEventListener('click', async () => {
      const roomId = parseInt(document.getElementById('reserveRoom').value);
      const seatId = parseInt(document.getElementById('reserveSeat').value);
      const today = getToday();

      if (!roomId) {
        showToast('请选择自习室', 'warning');
        return;
      }
      if (!seatId) {
        showToast('请选择座位', 'warning');
        return;
      }
      if (selectedTimeSlots.length === 0) {
        showToast('请选择预约时段', 'warning');
        return;
      }
      if (selectedTimeSlots.length > 3) {
        showToast('每天最多预约3个时段', 'warning');
        return;
      }

      try {
        for (const slot of selectedTimeSlots) {
          await request('/reservations', {
            method: 'POST',
            body: JSON.stringify({
              seatId,
              roomId,
              date: today,
              startTime: slot.start,
              endTime: slot.end
            })
          });
        }

        const lastSlot = selectedTimeSlots[selectedTimeSlots.length - 1];
        showReservationSuccess(lastSlot);
        
        selectedTimeSlots = [];
        loadTimeSlots();
        loadSeatsForRoom(roomId);
      } catch (error) {
        console.error('预约失败:', error);
      }
    });
  }
}

function showReservationSuccess(slot) {
  const content = `
    <div class="success-modal">
      <div class="success-icon">🎉</div>
      <h3>预约成功！</h3>
      <p class="success-desc">请在预约开始后15分钟内完成签到</p>
      <div class="success-info-box">
        <p class="info-row"><strong>预约时段：</strong>${slot.start} - ${slot.end}</p>
        <p class="info-row"><strong>验证码：</strong><span class="code-text">将在签到时显示</span></p>
      </div>
      <p class="success-tip">验证码可在"签到签离"页面查看</p>
      <button class="btn btn-primary" onclick="hideModal()">知道了</button>
    </div>
  `;
  showModal(content);
}

/* ========================================
 * 7. 签到签离模块
 * ======================================== */

async function loadPendingReservations() {
  try {
    const data = await request('/reservations/my');
    const pendingReservations = data.current.filter(r => r.status === 'reserved');
    const select = document.getElementById('checkinReservation');
    
    if (pendingReservations.length === 0) {
      select.innerHTML = '<option value="">暂无待签到的预约</option>';
      return;
    }

    select.innerHTML = '<option value="">请选择待签到的预约</option>' + 
      pendingReservations.map(r => 
        `<option value="${r.id}" data-seat-code="${escapeHtml(r.seat_code)}" data-code="${r.verification_code}">
          ${escapeHtml(r.room_name)} - ${escapeHtml(r.seat_code)} (${r.start_time}-${r.end_time})
        </option>`
      ).join('');

    select.addEventListener('change', () => {
      const selectedOption = select.options[select.selectedIndex];
      if (selectedOption.value) {
        document.getElementById('seatCode').value = selectedOption.dataset.seatCode || '';
      }
    });
  } catch (error) {
    console.error('加载待签到预约失败:', error);
  }
}

async function loadCurrentReservations() {
  try {
    const data = await request('/reservations/my');
    const container = document.getElementById('currentReservations');
    
    const activeReservations = data.current.filter(r => 
      r.status === 'reserved' || r.status === 'checked_in'
    );

    if (activeReservations.length === 0) {
      container.innerHTML = '<div class="empty-state">暂无当前预约</div>';
      return;
    }

    container.innerHTML = activeReservations.map(r => {
      const statusText = r.status === 'reserved' ? '待签到' : 
                        r.temporary_leave_time ? '暂离中' : '使用中';
      const statusClass = r.status === 'reserved' ? 'pending' : 
                          r.temporary_leave_time ? 'warning' : 'confirmed';
      
      let actions = '';
      if (r.status === 'reserved') {
        actions = `
          <button class="btn btn-primary btn-sm" onclick="showCheckinInfo(${r.id}, '${escapeHtml(r.seat_code)}', '${r.verification_code}')">查看签到码</button>
          <button class="btn btn-secondary btn-sm" onclick="cancelReservation(${r.id})">取消预约</button>
        `;
      } else if (r.status === 'checked_in') {
        if (r.temporary_leave_time) {
          actions = `<button class="btn btn-success btn-sm" onclick="returnFromLeave(${r.id})">返回座位</button>`;
        } else {
          actions = `
            <button class="btn btn-warning btn-sm" onclick="temporaryLeave(${r.id})">暂离</button>
            <button class="btn btn-danger btn-sm" onclick="checkout(${r.id})">签离</button>
          `;
        }
      }

      return `
        <div class="booking-card">
          <div class="booking-card-header">
            <div class="booking-card-title">${escapeHtml(r.room_name)} - ${escapeHtml(r.seat_code)}</div>
            <span class="booking-status ${statusClass}">${statusText}</span>
          </div>
          <div class="booking-card-body">
            <div class="booking-info">
              <span class="booking-info-label">日期：</span>
              <span class="booking-info-value">${formatDate(r.date)}</span>
            </div>
            <div class="booking-info">
              <span class="booking-info-label">时段：</span>
              <span class="booking-info-value">${r.start_time} - ${r.end_time}</span>
            </div>
            <div class="booking-info">
              <span class="booking-info-label">座位类型：</span>
              <span class="booking-info-value">${SEAT_TYPE_MAP[r.type]?.label || '普通座'}</span>
            </div>
            ${r.verification_code ? `
            <div class="booking-info">
              <span class="booking-info-label">验证码：</span>
              <span class="booking-info-value code-text">${r.verification_code}</span>
            </div>
            ` : ''}
          </div>
          <div class="booking-card-actions">${actions}</div>
        </div>
      `;
    }).join('');
  } catch (error) {
    console.error('加载当前预约失败:', error);
  }
}

function showCheckinInfo(reservationId, seatCode, verificationCode) {
  const content = `
    <div class="checkin-modal">
      <h3>签到信息</h3>
      <div class="checkin-info-box">
        <p class="info-row"><strong>座位编号</strong></p>
        <p class="seat-code-display">${escapeHtml(seatCode)}</p>
        <p class="info-row"><strong>验证码</strong></p>
        <p class="verification-code-display">${verificationCode}</p>
      </div>
      <p class="checkin-tip">请在签到签离页面输入以上信息完成签到</p>
      <button class="btn btn-primary" onclick="hideModal()">知道了</button>
    </div>
  `;
  showModal(content);
}

function initCheckinButton() {
  const checkinBtn = document.getElementById('checkinBtn');
  if (checkinBtn) {
    checkinBtn.addEventListener('click', async () => {
      const reservationId = document.getElementById('checkinReservation').value;
      const seatCode = document.getElementById('seatCode').value.trim();
      const verificationCode = document.getElementById('verificationCode').value.trim();

      if (!reservationId) {
        showToast('请选择预约', 'warning');
        return;
      }
      if (!seatCode) {
        showToast('请输入座位编号', 'warning');
        return;
      }
      if (!verificationCode) {
        showToast('请输入验证码', 'warning');
        return;
      }

      try {
        await request(`/reservations/${reservationId}/checkin`, {
          method: 'POST',
          body: JSON.stringify({ seatCode, verificationCode })
        });
        showToast('签到成功！', 'success');
        document.getElementById('seatCode').value = '';
        document.getElementById('verificationCode').value = '';
        loadPendingReservations();
        loadCurrentReservations();
      } catch (error) {
        console.error('签到失败:', error);
      }
    });
  }
}

async function temporaryLeave(reservationId) {
  try {
    await request(`/reservations/${reservationId}/temporary-leave`, {
      method: 'POST'
    });
    showToast('暂离成功，请在30分钟内返回', 'success');
    loadCurrentReservations();
  } catch (error) {
    console.error('暂离失败:', error);
  }
}

async function returnFromLeave(reservationId) {
  try {
    await request(`/reservations/${reservationId}/return`, {
      method: 'POST'
    });
    showToast('返回成功', 'success');
    loadCurrentReservations();
  } catch (error) {
    console.error('返回失败:', error);
  }
}

async function checkout(reservationId) {
  if (!confirm('确定要签离吗？签离后座位将被释放。')) {
    return;
  }
  try {
    await request(`/reservations/${reservationId}/checkout`, {
      method: 'POST'
    });
    showToast('签离成功，感谢使用！', 'success');
    loadCurrentReservations();
    loadPendingReservations();
  } catch (error) {
    console.error('签离失败:', error);
  }
}

async function cancelReservation(reservationId) {
  if (!confirm('确定要取消该预约吗？')) {
    return;
  }
  try {
    await request(`/reservations/${reservationId}/cancel`, {
      method: 'POST'
    });
    showToast('取消成功', 'success');
    loadCurrentReservations();
    loadPendingReservations();
  } catch (error) {
    console.error('取消失败:', error);
  }
}

/* ========================================
 * 8. 个人中心模块
 * ======================================== */

let currentReservationTab = 'current';

async function loadUsageStats() {
  try {
    const stats = await request('/usage/stats');
    if (!stats) return;

    document.getElementById('statWeek').textContent = formatMinutesToHoursDecimal(stats.weekMinutes);
    document.getElementById('statMonth').textContent = formatMinutesToHoursDecimal(stats.monthMinutes);
    document.getElementById('statTotal').textContent = formatMinutesToHoursDecimal(stats.totalMinutes);

    const habitTimes = document.getElementById('habitTimes');
    const habitRooms = document.getElementById('habitRooms');

    if (stats.favoriteTimes && stats.favoriteTimes.length > 0) {
      const maxCount = Math.max(...stats.favoriteTimes.map(t => t.count));
      habitTimes.innerHTML = stats.favoriteTimes.map(time => `
        <div class="habit-bar-item">
          <span class="habit-bar-label">${time.start_time}</span>
          <div class="habit-bar-track">
            <div class="habit-bar-fill"></div>
          </div>
          <span class="habit-bar-value">${time.count}次</span>
        </div>
      `).join('');

      setTimeout(() => {
        const fills = habitTimes.querySelectorAll('.habit-bar-fill');
        stats.favoriteTimes.forEach((time, i) => {
          if (fills[i]) fills[i].style.width = (time.count / maxCount * 100) + '%';
        });
      }, 50);
    } else {
      habitTimes.innerHTML = '<p class="text-muted">暂无数据</p>';
    }

    if (stats.favoriteRooms && stats.favoriteRooms.length > 0) {
      const maxCount = Math.max(...stats.favoriteRooms.map(r => r.count));
      habitRooms.innerHTML = stats.favoriteRooms.map(room => `
        <div class="habit-bar-item">
          <span class="habit-bar-label">${escapeHtml(room.room_name)}</span>
          <div class="habit-bar-track">
            <div class="habit-bar-fill"></div>
          </div>
          <span class="habit-bar-value">${room.count}次</span>
        </div>
      `).join('');

      setTimeout(() => {
        const fills = habitRooms.querySelectorAll('.habit-bar-fill');
        stats.favoriteRooms.forEach((room, i) => {
          if (fills[i]) fills[i].style.width = (room.count / maxCount * 100) + '%';
        });
      }, 50);
    } else {
      habitRooms.innerHTML = '<p class="text-muted">暂无数据</p>';
    }
  } catch (error) {
    console.error('加载使用统计失败:', error);
  }
}

async function loadMyReservations() {
  try {
    const data = await request('/reservations/my');
    const container = document.getElementById('myReservations');

    const reservations = currentReservationTab === 'current' ? data.current : data.history;

    if (reservations.length === 0) {
      container.innerHTML = `<div class="empty-state">暂无${currentReservationTab === 'current' ? '当前' : '历史'}预约</div>`;
      return;
    }

    const statusMap = {
      reserved: { label: '待签到', class: 'pending' },
      checked_in: { label: '使用中', class: 'confirmed' },
      completed: { label: '已完成', class: 'confirmed' },
      cancelled: { label: '已取消', class: 'cancelled' },
      violation: { label: '违约', class: 'cancelled' }
    };

    container.innerHTML = reservations.map(r => {
      const status = statusMap[r.status] || { label: r.status, class: '' };
      return `
        <div class="booking-card">
          <div class="booking-card-header">
            <div class="booking-card-title">${escapeHtml(r.room_name)} - ${escapeHtml(r.seat_code)}</div>
            <span class="booking-status ${status.class}">${status.label}</span>
          </div>
          <div class="booking-card-body">
            <div class="booking-info">
              <span class="booking-info-label">日期：</span>
              <span class="booking-info-value">${formatDate(r.date)}</span>
            </div>
            <div class="booking-info">
              <span class="booking-info-label">时段：</span>
              <span class="booking-info-value">${r.start_time} - ${r.end_time}</span>
            </div>
            <div class="booking-info">
              <span class="booking-info-label">座位类型：</span>
              <span class="booking-info-value">${SEAT_TYPE_MAP[r.type]?.label || '普通座'}</span>
            </div>
            ${r.check_in_time ? `
            <div class="booking-info">
              <span class="booking-info-label">签到时间：</span>
              <span class="booking-info-value">${r.check_in_time}</span>
            </div>
            ` : ''}
            ${r.check_out_time ? `
            <div class="booking-info">
              <span class="booking-info-label">签离时间：</span>
              <span class="booking-info-value">${r.check_out_time}</span>
            </div>
            ` : ''}
          </div>
        </div>
      `;
    }).join('');
  } catch (error) {
    console.error('加载我的预约失败:', error);
  }
}

async function loadViolations() {
  try {
    const violations = await request('/violations/my');
    const container = document.getElementById('violationsList');

    if (!violations || violations.length === 0) {
      container.innerHTML = '<div class="empty-state">暂无违约记录，继续保持！</div>';
      return;
    }

    container.innerHTML = violations.map(v => `
      <div class="violation-item">
        <div class="violation-info">
          <h4>${escapeHtml(v.reason)}</h4>
          <p>日期：${formatDate(v.date)} ${v.seat_code ? `| 座位：${escapeHtml(v.seat_code)}` : ''}</p>
        </div>
        <div class="violation-points">-1 分</div>
      </div>
    `).join('');
  } catch (error) {
    console.error('加载违约记录失败:', error);
  }
}

async function loadFavoritesForProfile() {
  try {
    const favorites = await request('/favorites');
    const favoritesList = document.getElementById('favoritesList');
    
    if (!favorites || favorites.length === 0) {
      favoritesList.innerHTML = '<div class="empty-state">暂无收藏的座位</div>';
      return;
    }

    favoritesList.innerHTML = favorites.map(fav => `
      <div class="favorite-item">
        <div class="favorite-info">
          <div class="favorite-icon">${SEAT_TYPE_MAP[fav.type]?.icon || ''}</div>
          <div class="favorite-details">
            <h4>${escapeHtml(fav.seat_code)} - ${escapeHtml(fav.room_name)}</h4>
            <p>${SEAT_TYPE_MAP[fav.type]?.label || '普通座'}</p>
          </div>
        </div>
        <div class="favorite-actions">
          <button class="btn btn-primary btn-sm" onclick="quickReserve(${fav.seat_id}, ${fav.room_id})">预约</button>
          <button class="btn btn-secondary btn-sm" onclick="toggleFavorite(${fav.seat_id})">取消收藏</button>
        </div>
      </div>
    `).join('');
  } catch (error) {
    console.error('加载收藏失败:', error);
  }
}

function initProfileTabs() {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentReservationTab = btn.dataset.tab;
      loadMyReservations();
    });
  });
}

/* ========================================
 * 9. 管理后台模块
 * ======================================== */

let currentAdminTab = 'seats';

function initAdminTabs() {
  document.querySelectorAll('.admin-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.admin-tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      
      document.querySelectorAll('.admin-content').forEach(c => c.classList.remove('active'));
      const tabName = btn.dataset.adminTab;
      document.getElementById(`admin-${tabName}`).classList.add('active');
      
      currentAdminTab = tabName;
      
      if (tabName === 'reports') {
        initReportDate();
      }
    });
  });
}

async function loadAdminSeats() {
  try {
    const seats = await request('/admin/seats');
    const container = document.getElementById('adminSeatsList');
    const filter = document.getElementById('adminRoomFilter');

    const roomsMap = {};
    seats.forEach(s => {
      if (!roomsMap[s.room_id]) {
        roomsMap[s.room_id] = s.room_name;
      }
    });

    filter.innerHTML = '<option value="">全部自习室</option>' + 
      Object.entries(roomsMap).map(([id, name]) => 
        `<option value="${id}">${escapeHtml(name)}</option>`
      ).join('');

    filter.addEventListener('change', () => renderAdminSeats(seats, filter.value));
    
    renderAdminSeats(seats);
  } catch (error) {
    console.error('加载管理座位失败:', error);
  }
}

function renderAdminSeats(seats, roomFilter = '') {
  const container = document.getElementById('adminSeatsList');
  let filteredSeats = seats;
  
  if (roomFilter) {
    filteredSeats = seats.filter(s => s.room_id === parseInt(roomFilter));
  }

  if (filteredSeats.length === 0) {
    container.innerHTML = '<div class="empty-state">暂无座位数据</div>';
    return;
  }

  container.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>自习室</th>
          <th>座位编号</th>
          <th>类型</th>
          <th>状态</th>
          <th>操作</th>
        </tr>
      </thead>
      <tbody>
        ${filteredSeats.map(seat => `
          <tr>
            <td>${escapeHtml(seat.room_name)}</td>
            <td>${escapeHtml(seat.seat_code)}</td>
            <td>${SEAT_TYPE_MAP[seat.type]?.label || '普通座'}</td>
            <td>
              <span class="badge ${seat.is_closed ? 'badge-danger' : 'badge-success'}">
                ${seat.is_closed ? '已关闭' : '正常开放'}
              </span>
            </td>
            <td>
              <button class="btn ${seat.is_closed ? 'btn-success' : 'btn-warning'} btn-sm" 
                      onclick="toggleSeatClose(${seat.id}, ${seat.is_closed})">
                ${seat.is_closed ? '开放' : '关闭'}
              </button>
            </td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

async function toggleSeatClose(seatId, isClosed) {
  try {
    await request(`/admin/seats/${seatId}/toggle-close`, {
      method: 'PUT'
    });
    showToast(isClosed ? '座位已开放' : '座位已关闭', 'success');
    loadAdminSeats();
    if (currentPage === 'seats') {
      renderSeats(currentRoomId);
    }
  } catch (error) {
    console.error('切换座位状态失败:', error);
  }
}

async function loadAdminUsers() {
  try {
    const users = await request('/admin/users');
    const container = document.getElementById('adminUsersList');

    if (users.length === 0) {
      container.innerHTML = '<div class="empty-state">暂无用户数据</div>';
      return;
    }

    container.innerHTML = `
      <table class="data-table">
        <thead>
          <tr>
            <th>用户名</th>
            <th>姓名</th>
            <th>学号</th>
            <th>违约次数</th>
            <th>黑名单状态</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          ${users.map(user => `
            <tr>
              <td>${escapeHtml(user.username)}</td>
              <td>${escapeHtml(user.name)}</td>
              <td>${escapeHtml(user.student_id || '-')}</td>
              <td>
                <span class="badge ${user.violation_count > 0 ? 'badge-warning' : 'badge-success'}">
                  ${user.violation_count} 次
                </span>
              </td>
              <td>
                <span class="badge ${user.is_blacklisted ? 'badge-danger' : 'badge-success'}">
                  ${user.is_blacklisted ? '已拉黑' : '正常'}
                </span>
                ${user.blacklist_reason ? `<br><small>${escapeHtml(user.blacklist_reason)}</small>` : ''}
              </td>
              <td>
                <button class="btn ${user.is_blacklisted ? 'btn-success' : 'btn-danger'} btn-sm" 
                        onclick="toggleUserBlacklist(${user.id}, ${user.is_blacklisted})">
                  ${user.is_blacklisted ? '移出黑名单' : '加入黑名单'}
                </button>
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
  } catch (error) {
    console.error('加载管理用户失败:', error);
  }
}

async function toggleUserBlacklist(userId, isBlacklisted) {
  let reason = '';
  if (!isBlacklisted) {
    reason = prompt('请输入拉黑原因：');
    if (reason === null) return;
    if (!reason.trim()) {
      showToast('请输入拉黑原因', 'warning');
      return;
    }
  }

  try {
    await request(`/admin/users/${userId}/toggle-blacklist`, {
      method: 'PUT',
      body: JSON.stringify({ reason: reason.trim() })
    });
    showToast(isBlacklisted ? '已移出黑名单' : '已加入黑名单', 'success');
    loadAdminUsers();
  } catch (error) {
    console.error('切换黑名单失败:', error);
  }
}

function initReportDate() {
  const reportDate = document.getElementById('reportDate');
  if (reportDate && !reportDate.value) {
    reportDate.value = getToday();
  }
}

function initLoadReportButton() {
  const loadBtn = document.getElementById('loadReportBtn');
  if (loadBtn) {
    loadBtn.addEventListener('click', loadUsageReport);
  }
}

async function loadUsageReport() {
  try {
    const date = document.getElementById('reportDate').value || getToday();
    const data = await request(`/admin/reports/usage?date=${date}`);
    const container = document.getElementById('usageReport');

    if (!data) return;

    const rooms = Object.values(data);
    const slots = Object.keys(rooms[0]?.bySlot || {});

    let html = `
      <h3 class="report-title">${date} 使用率报表</h3>
      <div class="heatmap-grid">
    `;

    html += `
      <div class="heatmap-row">
        <div class="heatmap-day-label"></div>
        ${slots.map(slot => `<div class="heatmap-cell-label" title="${slot}">${slot.slice(0, 5)}</div>`).join('')}
      </div>
    `;

    rooms.forEach(roomData => {
      html += `
        <div class="heatmap-row">
          <div class="heatmap-day-label">${escapeHtml(roomData.room.name)}</div>
          ${slots.map(slot => {
            const slotData = roomData.bySlot[slot];
            const rate = parseFloat(slotData?.rate || 0);
            let level = 0;
            if (rate >= 80) level = 5;
            else if (rate >= 60) level = 4;
            else if (rate >= 40) level = 3;
            else if (rate >= 20) level = 2;
            else if (rate > 0) level = 1;
            
            return `<div class="heatmap-cell ${level > 0 ? 'level-' + level : ''}" 
                        title="${escapeHtml(roomData.room.name)} ${slot}: ${slotData?.rate || '0%'} (${slotData?.used || 0}/${slotData?.total || 0})">
                    </div>`;
          }).join('')}
        </div>
      `;
    });

    html += `
      </div>
      <div class="heatmap-legend">
        <span>使用率：</span>
        <div class="heatmap-legend-colors">
          <div class="heatmap-legend-color level-0"></div>
          <div class="heatmap-legend-color level-1"></div>
          <div class="heatmap-legend-color level-2"></div>
          <div class="heatmap-legend-color level-3"></div>
          <div class="heatmap-legend-color level-4"></div>
          <div class="heatmap-legend-color level-5"></div>
        </div>
        <span>高</span>
      </div>
    `;

    container.innerHTML = html;
  } catch (error) {
    console.error('加载使用率报表失败:', error);
  }
}

function initExportButton() {
  const exportBtn = document.getElementById('exportBtn');
  if (exportBtn) {
    exportBtn.addEventListener('click', async () => {
      try {
        const token = getToken();
        const today = getToday();
        const response = await fetch(`${API_BASE_URL}/admin/export/reservations?date=${today}`, {
          headers: {
            'Authorization': `Bearer ${token}`
          }
        });

        if (!response.ok) {
          const errorData = await response.json();
          throw new Error(errorData.error || '导出失败');
        }

        const blob = await response.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `reservations_${today}.csv`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);
        
        showToast('导出成功', 'success');
      } catch (error) {
        showToast(error.message || '导出失败', 'error');
        console.error('导出失败:', error);
      }
    });
  }
}

/* ========================================
 * 10. 初始化与轮询
 * ======================================== */

function startPolling() {
  stopPolling();
  pollingInterval = setInterval(() => {
    if (currentPage === 'seats' && currentRoomId) {
      renderSeats(currentRoomId);
      loadSeatStats();
    }
    if (currentPage === 'checkin') {
      loadPendingReservations();
      loadCurrentReservations();
    }
  }, 10000);
}

function stopPolling() {
  if (pollingInterval) {
    clearInterval(pollingInterval);
    pollingInterval = null;
  }
}

function initModalClose() {
  const modal = document.getElementById('modal');
  const closeModal = document.getElementById('closeModal');
  
  if (closeModal) {
    closeModal.addEventListener('click', hideModal);
  }
  
  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        hideModal();
      }
    });
  }
}

function init() {
  const user = getUser();
  const token = getToken();

  updateNavigation();
  initLoginForm();
  initUserDropdown();
  initReserveButton();
  initCheckinButton();
  initProfileTabs();
  initAdminTabs();
  initLoadReportButton();
  initExportButton();
  initModalClose();

  if (user && token) {
    navigateTo('seats');
    startPolling();
  } else {
    navigateTo('login');
  }
}

document.addEventListener('DOMContentLoaded', init);
