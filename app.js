/* ============================================================
   BAHULU ASLI YONG — POS Jualan (Sales Only)
   ============================================================ */

'use strict';

// ========== CONSTANTS & DEFAULT DATA ==========

const DEFAULT_PRODUCTS = [
  { id: 'bb-40', name: 'Bahulu Biasa', pcs: 40, price: 16.00, emoji: '🟡', category: 'biasa' },
  { id: 'bb-30', name: 'Bahulu Biasa', pcs: 30, price: 14.00, emoji: '🟡', category: 'biasa' },
  { id: 'bb-10', name: 'Bahulu Biasa', pcs: 10, price: 6.00, emoji: '🟡', category: 'biasa' },
  { id: 'bi-40', name: 'Bahulu Ikan', pcs: 40, price: 18.00, emoji: '🐟', category: 'ikan' },
  { id: 'bi-9',  name: 'Bahulu Ikan', pcs: 9, price: 6.00, emoji: '🐟', category: 'ikan' },
  { id: 'bp-40', name: 'Bahulu Pandan', pcs: 40, price: 18.00, emoji: '🟢', category: 'pandan' },
  { id: 'bp-30', name: 'Bahulu Pandan', pcs: 30, price: 16.00, emoji: '🟢', category: 'pandan' },
  { id: 'bp-9',  name: 'Bahulu Pandan', pcs: 9, price: 6.00, emoji: '🟢', category: 'pandan' },
  { id: 'bc-40', name: 'Bahulu Coklat', pcs: 40, price: 22.00, emoji: '🍫', category: 'coklat' },
  { id: 'bc-30', name: 'Bahulu Coklat', pcs: 30, price: 20.00, emoji: '🍫', category: 'coklat' },
  { id: 'bc-8',  name: 'Bahulu Coklat', pcs: 8, price: 6.00, emoji: '🍫', category: 'coklat' },
  { id: 'bcp-40', name: 'Bahulu Coklat Peanut', pcs: 40, price: 22.00, emoji: '🥜', category: 'coklatpeanut' },
  { id: 'bcp-30', name: 'Bahulu Coklat Peanut', pcs: 30, price: 20.00, emoji: '🥜', category: 'coklatpeanut' },
  { id: 'bcp-8',  name: 'Bahulu Coklat Peanut', pcs: 8, price: 6.00, emoji: '🥜', category: 'coklatpeanut' },
];

const DEFAULT_SETTINGS = {
  storeName: 'Bahulu Asli Yong',
  address: 'Jalan Bahulu, 10000 Penang',
  phone: '012-345 6789',
  currency: 'RM',
  taxEnabled: false,
  taxRate: 6,
  userRole: '',
  theme: 'gold',
  pin: '',
  cashierPin: '',
  managerPassword: '',
  cashierPassword: '',
  useDemoData: false,
  cloudEnabled: false,
  supabaseUrl: '',
  supabaseKey: '',
  supabaseStoreId: 'bahulu-asli-yong',
  lastSync: null,
  dailyModal: {}, // { 'YYYY-MM-DD': amount }
};

const DEFAULT_EMPLOYEES = [];

const DATA_VERSION = 3;

// ========== STATE ==========

let state = {
  products: [],
  sales: [],
  employees: [],
  settings: {},
  cart: [],
  selectedPayment: 'cash',
  selectedEmployee: '',
  receiptCounter: 1,
  charts: {},
  activePage: 'dashboard',
};

// ========== STORAGE ==========

function saveToStorage(key, data) {
  try { localStorage.setItem('bay_' + key, JSON.stringify(data)); } catch(e) {}
}

function loadFromStorage(key, defaultVal) {
  try {
    const d = localStorage.getItem('bay_' + key);
    return d ? JSON.parse(d) : defaultVal;
  } catch(e) { return defaultVal; }
}

// ========== SECURITY ==========

async function hashPassword(password) {
  if (!password) return '';
  const encoder = new TextEncoder();
  const data = encoder.encode('BAY_SALT_2024_' + password);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

const _loginAttempts = { manager: 0, cashier: 0, lockedUntil: { manager: 0, cashier: 0 } };
const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 30000;

function isLoginLocked(role) {
  return Date.now() < _loginAttempts.lockedUntil[role];
}

function recordFailedAttempt(role) {
  _loginAttempts[role] = (_loginAttempts[role] || 0) + 1;
  if (_loginAttempts[role] >= MAX_ATTEMPTS) {
    _loginAttempts.lockedUntil[role] = Date.now() + LOCKOUT_MS;
    _loginAttempts[role] = 0;
  }
}

function resetLoginAttempts(role) {
  _loginAttempts[role] = 0;
  _loginAttempts.lockedUntil[role] = 0;
}

const AUTO_LOGOUT_MS = 8 * 60 * 60 * 1000;
let _idleTimer = null;

function resetIdleTimer() {
  clearTimeout(_idleTimer);
  if (!state.settings.userRole) return;
  _idleTimer = setTimeout(() => {
    if (state.settings.userRole) {
      state.settings.userRole = '';
      saveToStorage('settings', state.settings);
      showLoginScreen();
      showToast('Sesi tamat — sila log masuk semula', 'warning');
    }
  }, AUTO_LOGOUT_MS);
}

function needsFirstTimeSetup() {
  const s = state.settings;
  return !s.managerPassword && !s.pin && !s.setupComplete;
}

// Migrate existing plaintext passwords ke SHA-256 (sekali sahaja, background)
async function migratePasswordsIfNeeded() {
  const s = state.settings;
  const isHex64 = (v) => v && /^[0-9a-f]{64}$/.test(v);
  let changed = false;

  if (s.managerPassword && !isHex64(s.managerPassword)) {
    s.managerPassword = await hashPassword(s.managerPassword);
    s.pin = s.managerPassword;
    changed = true;
  }
  if (s.cashierPassword && !isHex64(s.cashierPassword)) {
    s.cashierPassword = await hashPassword(s.cashierPassword);
    s.cashierPin = s.cashierPassword;
    changed = true;
  }
  if (changed) {
    s.setupComplete = true;
    saveToStorage('settings', s);
    console.log('🔒 Passwords migrated to SHA-256');
  }
}

// ========== DATE UTILITIES ==========

/** Tarikh local (elak bug UTC dengan toISOString) */
function toLocalDateInput(date) {
  const d = date instanceof Date ? date : new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function parseDateInputStart(dateStr) {
  if (!dateStr) return new Date(new Date().setHours(0, 0, 0, 0));
  const [y, m, day] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, day, 0, 0, 0, 0);
}

function parseDateInputEnd(dateStr) {
  if (!dateStr) return new Date(new Date().setHours(23, 59, 59, 999));
  const [y, m, day] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, day, 23, 59, 59, 999);
}

function getReportDateRange() {
  const from = parseDateInputStart(document.getElementById('reportFrom')?.value);
  const to = parseDateInputEnd(document.getElementById('reportTo')?.value);
  return { from, to };
}

function filterSalesByDateRange(sales, from, to) {
  return sales.filter(s => {
    const d = new Date(s.date);
    return d >= from && d <= to;
  });
}

function clearTransactionalData() {
  state.sales = [];
  state.receiptCounter = 1;
  state.settings.useDemoData = false;
}

function purgeLegacyStorage() {
  ['customers', 'inventory', 'recipes', 'waste'].forEach(k => localStorage.removeItem('bay_' + k));
}

function initData() {
  state.settings = loadFromStorage('settings', DEFAULT_SETTINGS);
  state.products   = loadFromStorage('products', DEFAULT_PRODUCTS);
  state.sales      = loadFromStorage('sales', []);
  state.employees  = loadFromStorage('employees', []);
  state.receiptCounter = loadFromStorage('receiptCounter', 1);

  if ((state.settings.dataVersion || 1) < DATA_VERSION) {
    clearTransactionalData();
    purgeLegacyStorage();
    state.settings.dataVersion = DATA_VERSION;
    state.settings.pendingCloudClear = true;
    saveAll();
  }
}

async function initCloud() {
  if (!state.settings.cloudEnabled || !state.settings.supabaseUrl || !state.settings.supabaseKey) {
    if (typeof CloudSync !== 'undefined') CloudSync.updateStatusUI();
    return;
  }
  const ok = await CloudSync.init(
    state.settings.supabaseUrl,
    state.settings.supabaseKey,
    state.settings.supabaseStoreId
  );
  if (ok) {
    if (state.settings.pendingCloudClear) {
      clearTransactionalData();
      delete state.settings.pendingCloudClear;
      saveAll();
      await CloudSync.push();
      navigateTo(state.activePage);
    } else {
      const localModified = state.settings.localModifiedAt;
      const lastSync = state.settings.lastSync;
      if (localModified && lastSync && new Date(localModified) > new Date(lastSync)) {
        await CloudSync.push();
      } else {
        const result = await CloudSync.pull();
        if (result.ok && !result.empty) navigateTo(state.activePage);
      }
    }
  }
  CloudSync.updateStatusUI();
}

function saveAll() {
  saveToStorage('products', state.products);
  saveToStorage('sales', state.sales);
  saveToStorage('employees', state.employees);
  saveToStorage('settings', state.settings);
  saveToStorage('receiptCounter', state.receiptCounter);
  state.settings.localModifiedAt = new Date().toISOString();
  saveToStorage('settings', state.settings);
  if (typeof CloudSync !== 'undefined') CloudSync.schedulePush();
}

// ========== DEMO DATA GENERATOR ==========

function generateDemoSales() {
  const sales = [];
  const products = DEFAULT_PRODUCTS;
  const demoEmps = state.employees.length ? state.employees : [
    { id: 'emp-1', name: 'Yong' },
    { id: 'emp-2', name: 'Siti' },
    { id: 'emp-3', name: 'Ali' },
  ];
  const now = new Date();
  const payMethods = ['cash', 'duitnow', 'tng', 'card'];
  
  for (let d = 29; d >= 0; d--) {
    const date = new Date(now);
    date.setDate(date.getDate() - d);
    const txCount = Math.floor(Math.random() * 8) + 3;
    
    for (let t = 0; t < txCount; t++) {
      const itemCount = Math.floor(Math.random() * 3) + 1;
      const items = [];
      let total = 0;
      let profit = 0;
      
      for (let i = 0; i < itemCount; i++) {
        const prod = products[Math.floor(Math.random() * products.length)];
        const qty = Math.floor(Math.random() * 3) + 1;
        items.push({ productId: prod.id, name: prod.name, pcs: prod.pcs, price: prod.price, qty });
        total += prod.price * qty;
      }
      
      const saleDate = new Date(date);
      saleDate.setHours(Math.floor(Math.random() * 10) + 8, Math.floor(Math.random() * 60));
      
      sales.push({
        id: 'sale-' + Date.now() + '-' + Math.random().toString(36).substr(2, 6),
        receipt: 'BAY-' + saleDate.getFullYear() + '-' + String(sales.length + 1).padStart(6, '0'),
        date: saleDate.toISOString(),
        items,
        subtotal: total,
        discount: 0,
        tax: 0,
        total,
        payment: payMethods[Math.floor(Math.random() * payMethods.length)],
        customerId: '',
        employeeId: demoEmps[Math.floor(Math.random() * demoEmps.length)].id,
        employeeName: demoEmps[Math.floor(Math.random() * demoEmps.length)].name,
      });
    }
  }
  
  return sales;
}

// ========== NAVIGATION ==========

function navigateTo(page) {
  // Cashier role: only pos and reports
  const role = state.settings.userRole;
  const allowedForCashier = ['pos', 'reports'];
  if (role === 'cashier' && !allowedForCashier.includes(page)) {
    page = 'pos';
  }

  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  
  const pageEl = document.getElementById('page-' + page);
  if (pageEl) pageEl.classList.add('active');
  
  const navEl = document.querySelector(`.nav-item[data-page="${page}"]`);
  if (navEl) navEl.classList.add('active');
  
  state.activePage = page;
  
  const titles = {
    dashboard: 'Dashboard', pos: 'POS Jualan', employees: 'Pekerja',
    reports: 'Laporan', settings: 'Settings', products: 'Urus Produk',
  };
  document.getElementById('pageTitle').textContent = titles[page] || page;
  
  const renders = {
    dashboard: renderDashboard,
    pos: renderPOS,
    employees: renderEmployees,
    reports: renderReports,
    settings: renderSettings,
    products: renderProductManager,
  };
  if (renders[page]) renders[page]();
  
  // Update nav visibility based on role
  updateNavForRole();

  // Close mobile sidebar
  if (window.innerWidth <= 768) {
    document.getElementById('sidebar').classList.remove('mobile-open');
  }
}

function updateNavForRole() {
  const role = state.settings.userRole;
  // cashier: pos & reports sahaja (tiada dashboard, employees, settings)
  const cashierHidden = ['dashboard', 'employees', 'settings', 'products'];

  document.querySelectorAll('.nav-item[data-page]').forEach(nav => {
    const page = nav.dataset.page;
    if (role === 'cashier') {
      nav.style.display = cashierHidden.includes(page) ? 'none' : '';
    } else {
      // manager: semua boleh
      nav.style.display = '';
    }
  });
}

function toggleSidebar() {
  const sidebar = document.getElementById('sidebar');
  const wrapper = document.getElementById('mainWrapper');
  
  if (window.innerWidth <= 768) {
    sidebar.classList.toggle('mobile-open');
  } else {
    sidebar.classList.toggle('collapsed');
    wrapper.classList.toggle('expanded');
  }
}

function quickSale() { navigateTo('pos'); }

// ========== CLOCK ==========

function updateClock() {
  const now = new Date();
  const timeEl = document.getElementById('topbarTime');
  const dateEl = document.getElementById('pageDate');
  
  timeEl.textContent = now.toLocaleTimeString('ms-MY', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  
  const days = ['Ahad','Isnin','Selasa','Rabu','Khamis','Jumaat','Sabtu'];
  const months = ['Jan','Feb','Mac','Apr','Mei','Jun','Jul','Ogs','Sep','Okt','Nov','Dis'];
  dateEl.textContent = `${days[now.getDay()]}, ${now.getDate()} ${months[now.getMonth()]} ${now.getFullYear()}`;
}

// ========== DASHBOARD ==========

function renderDashboard() {
  updateKPIs();
  renderDashboardCharts();
  renderEmployeeChartDashboard();
}

function renderDashboardCharts() {
  renderSalesChart('daily');
  renderProductChart();
  renderPaymentChart();
  renderMarginChart();
}

function getSalesToday() {
  const today = new Date().toDateString();
  return state.sales.filter(s => new Date(s.date).toDateString() === today);
}

function getSalesThisWeek() {
  const now = new Date();
  const weekStart = new Date(now);
  weekStart.setDate(now.getDate() - now.getDay());
  weekStart.setHours(0,0,0,0);
  return state.sales.filter(s => new Date(s.date) >= weekStart);
}

function getSalesThisMonth() {
  const now = new Date();
  return state.sales.filter(s => {
    const d = new Date(s.date);
    return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
  });
}

function setKpiChange(id, pct, suffix) {
  const el = document.getElementById(id);
  if (!el) return;
  if (suffix) {
    el.textContent = suffix;
    el.className = 'kpi-change';
    return;
  }
  const sign = pct >= 0 ? '+' : '';
  el.textContent = sign + pct.toFixed(1) + '%';
  el.className = 'kpi-change ' + (pct >= 0 ? 'positive' : 'negative');
}

function updateKPIs() {
  const today = getSalesToday();
  const week  = getSalesThisWeek();
  const month = getSalesThisMonth();
  
  const todayTotal  = today.reduce((s, t) => s + t.total, 0);
  const weekTotal   = week.reduce((s, t) => s + t.total, 0);
  const monthTotal  = month.reduce((s, t) => s + t.total, 0);
  
  const now2 = new Date();
  const todayKey = toLocalDateInput(now2);
  const todayModal = getModalForDate(todayKey);
  const todayProfit = todayTotal - todayModal;
  
  const monthStart = new Date(now2.getFullYear(), now2.getMonth(), 1);
  const monthEnd = new Date(now2.getFullYear(), now2.getMonth() + 1, 0, 23, 59, 59);
  const monthModal = getTotalModalForRange(monthStart, monthEnd);
  const monthProfit = monthTotal - monthModal;
  
  const avgOrder = today.length ? todayTotal / today.length : 0;
  const margin   = monthTotal ? (monthProfit / monthTotal * 100) : 0;
  const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);
  const yesterdaySales = state.sales.filter(s => new Date(s.date).toDateString() === yesterday.toDateString());
  const yesterdayTotal = yesterdaySales.reduce((s, t) => s + t.total, 0);

  const prevWeekStart = new Date(); prevWeekStart.setDate(prevWeekStart.getDate() - prevWeekStart.getDay() - 7);
  const prevWeekEnd = new Date(prevWeekStart); prevWeekEnd.setDate(prevWeekStart.getDate() + 6);
  const prevWeek = state.sales.filter(s => { const d = new Date(s.date); return d >= prevWeekStart && d <= prevWeekEnd; });
  const prevWeekTotal = prevWeek.reduce((s, t) => s + t.total, 0);

  const now = new Date();
  const prevMonth = state.sales.filter(s => {
    const d = new Date(s.date);
    const pm = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    return d.getMonth() === pm.getMonth() && d.getFullYear() === pm.getFullYear();
  });
  const prevMonthTotal = prevMonth.reduce((s, t) => s + t.total, 0);
  const now3 = new Date();
  const pm = new Date(now3.getFullYear(), now3.getMonth() - 1, 1);
  const pmEnd = new Date(now3.getFullYear(), now3.getMonth(), 0, 23, 59, 59);
  const prevMonthModal = getTotalModalForRange(pm, pmEnd);
  const prevMonthProfit = prevMonthTotal - prevMonthModal;
  
  setText('kpiToday',  fmt(todayTotal));
  setText('kpiWeek',   fmt(weekTotal));
  setText('kpiMonth',  fmt(monthTotal));
  setText('kpiTransactions', today.length);
  setText('kpiAvgOrder', fmt(avgOrder));
  setText('kpiProfit', fmt(monthProfit));
  setText('kpiMargin', margin.toFixed(1) + '%');

  setKpiChange('kpiTodayChange', yesterdayTotal > 0 ? ((todayTotal - yesterdayTotal) / yesterdayTotal * 100) : 0);
  setKpiChange('kpiWeekChange', prevWeekTotal > 0 ? ((weekTotal - prevWeekTotal) / prevWeekTotal * 100) : 0);
  setKpiChange('kpiMonthChange', prevMonthTotal > 0 ? ((monthTotal - prevMonthTotal) / prevMonthTotal * 100) : 0);
  setKpiChange('kpiProfitChange', prevMonthProfit > 0 ? ((monthProfit - prevMonthProfit) / prevMonthProfit * 100) : 0);
  setKpiChange('kpiTransChange', null, today.length + ' hari ini');
  setKpiChange('kpiAvgChange', null, 'Per transaksi');
  
  // Best product
  const productSales = {};
  state.sales.forEach(sale => {
    sale.items.forEach(item => {
      const key = item.name + ' ' + item.pcs + 'pcs';
      productSales[key] = (productSales[key] || 0) + item.qty;
    });
  });
  const best = Object.entries(productSales).sort((a,b) => b[1]-a[1])[0];
  if (best) {
    setText('kpiBestProduct', best[0]);
    setText('kpiBestQty', best[1] + ' bekas');
  }

  // === KPI BARU ===

  // Bekas terjual hari ini
  const bekasHariIni = today.reduce((s, sale) => s + sale.items.reduce((a, i) => a + i.qty, 0), 0);
  setText('kpiBekas', bekasHariIni);

  // Modal vs Jualan hari ini
  const modalJualanEl = document.getElementById('kpiModalJualan');
  if (modalJualanEl) {
    const pct = todayModal > 0 ? (todayModal / Math.max(todayTotal, 0.01) * 100).toFixed(0) : 0;
    modalJualanEl.innerHTML = `
      <div style="display:flex;justify-content:space-between;font-size:0.8rem;margin-bottom:4px">
        <span style="color:var(--text-muted)">Jualan</span><strong>${fmt(todayTotal)}</strong>
      </div>
      <div style="display:flex;justify-content:space-between;font-size:0.8rem;margin-bottom:6px">
        <span style="color:var(--text-muted)">Modal</span><strong style="color:var(--danger)">${fmt(todayModal)}</strong>
      </div>
      <div style="background:var(--border);border-radius:99px;height:6px;overflow:hidden">
        <div style="height:6px;border-radius:99px;width:${Math.min(pct,100)}%;background:${todayProfit>=0?'var(--success)':'var(--danger)'}"></div>
      </div>
      <div style="display:flex;justify-content:space-between;font-size:0.8rem;margin-top:5px">
        <span style="color:var(--text-muted)">Untung Hari Ini</span>
        <strong style="color:${todayProfit>=0?'var(--success)':'var(--danger)'}">${fmt(todayProfit)}</strong>
      </div>`;
  }

  // Pekerja terbaik hari ini
  const empTodaySales = {};
  today.forEach(s => {
    if (s.employeeName) empTodaySales[s.employeeName] = (empTodaySales[s.employeeName] || 0) + s.total;
  });
  const bestEmp = Object.entries(empTodaySales).sort((a,b) => b[1]-a[1])[0];
  setText('kpiBestEmp', bestEmp ? bestEmp[0] : '—');
  setText('kpiBestEmpSales', bestEmp ? fmt(bestEmp[1]) : '—');

  // Alert
  renderDashboardAlerts(todayTotal, yesterdayTotal, todayProfit, todayModal);

  // Transaksi terkini
  renderRecentTransactions();
}

function renderDashboardAlerts(todayTotal, yesterdayTotal, todayProfit, todayModal) {
  const el = document.getElementById('dashboardAlerts');
  if (!el) return;
  const alerts = [];

  if (todayTotal === 0) {
    alerts.push({ type: 'warning', icon: '⚠️', msg: 'Belum ada jualan hari ini. Jom mulakan!' });
  } else if (yesterdayTotal > 0 && todayTotal < yesterdayTotal * 0.5) {
    alerts.push({ type: 'danger', icon: '📉', msg: `Jualan hari ini (${fmt(todayTotal)}) jauh lebih rendah dari semalam (${fmt(yesterdayTotal)}).` });
  } else if (yesterdayTotal > 0 && todayTotal > yesterdayTotal * 1.2) {
    alerts.push({ type: 'success', icon: '🚀', msg: `Hebat! Jualan hari ini ${fmt(todayTotal)} — lebih tinggi dari semalam.` });
  }

  if (todayModal === 0 && todayTotal > 0) {
    alerts.push({ type: 'warning', icon: '💰', msg: 'Modal hari ini belum direkod. Rekod sekarang untuk kira untung tepat.' });
  }

  if (todayProfit < 0 && todayModal > 0) {
    alerts.push({ type: 'danger', icon: '🔴', msg: `Rugi hari ini: ${fmt(Math.abs(todayProfit))}. Modal melebihi jualan.` });
  }

  el.innerHTML = alerts.length === 0
    ? `<div class="alert-item success"><span>✅</span><span>Semua OK — tiada amaran hari ini.</span></div>`
    : alerts.map(a => `<div class="alert-item ${a.type}"><span>${a.icon}</span><span>${a.msg}</span></div>`).join('');
}

function renderRecentTransactions() {
  const el = document.getElementById('recentTransactions');
  if (!el) return;
  const recent = [...state.sales].sort((a,b) => new Date(b.date) - new Date(a.date)).slice(0, 8);
  const payLabels = { cash: 'Tunai', duitnow: 'DuitNow', tng: 'TNG', card: 'Kad' };
  if (recent.length === 0) {
    el.innerHTML = `<tr><td colspan="5" style="text-align:center;padding:1.5rem;color:var(--text-muted)">Tiada transaksi lagi</td></tr>`;
    return;
  }
  el.innerHTML = recent.map(s => `
    <tr>
      <td><strong style="color:var(--gold-dark);font-size:0.8rem">${s.receipt}</strong></td>
      <td style="font-size:0.8rem">${new Date(s.date).toLocaleString('ms-MY',{hour:'2-digit',minute:'2-digit',day:'2-digit',month:'short'})}</td>
      <td style="font-size:0.8rem">${s.employeeName || '—'}</td>
      <td><strong>${fmt(s.total)}</strong></td>
      <td><span class="badge badge-gold" style="font-size:0.7rem">${payLabels[s.payment]||s.payment}</span></td>
    </tr>`).join('');
}

function renderEmployeeChartDashboard() {
  const ctx = document.getElementById('empBarChart');
  if (!ctx) return;
  if (state.charts.empBar) state.charts.empBar.destroy();

  const weekStart = new Date(); weekStart.setDate(weekStart.getDate() - weekStart.getDay()); weekStart.setHours(0,0,0,0);
  const empData = state.employees.map(emp => {
    const sales = state.sales.filter(s => s.employeeId === emp.id && new Date(s.date) >= weekStart);
    return { name: emp.name, total: sales.reduce((a,s) => a+s.total, 0) };
  }).sort((a,b) => b.total - a.total);

  state.charts.empBar = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: empData.map(e => e.name),
      datasets: [{ label: 'Jualan Minggu Ini (RM)', data: empData.map(e => e.total), backgroundColor: ['#D4AF37','#4B2E2B','#2E8B57','#C0392B','#8B5E3C'], borderRadius: 6 }]
    },
    options: {
      responsive: true, maintainAspectRatio: false, indexAxis: 'y',
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => fmt(c.parsed.x) } } },
      scales: { x: { ticks: { callback: v => 'RM'+v, font: { size: 10 } }, grid: { color: 'rgba(0,0,0,0.04)' } }, y: { ticks: { font: { size: 11 } }, grid: { display: false } } }
    }
  });
}

function renderSalesChart(type) {
  const ctx = document.getElementById('salesChart');
  if (!ctx) return;
  
  if (state.charts.sales) state.charts.sales.destroy();
  
  let labels = [], data = [];
  const now = new Date();
  
  if (type === 'daily') {
    for (let i = 29; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      const dateStr = d.toDateString();
      labels.push(d.getDate() + '/' + (d.getMonth()+1));
      data.push(state.sales.filter(s => new Date(s.date).toDateString() === dateStr).reduce((a,s) => a + s.total, 0));
    }
  } else if (type === 'weekly') {
    for (let w = 7; w >= 0; w--) {
      const wStart = new Date(now);
      wStart.setDate(wStart.getDate() - w * 7 - now.getDay());
      const wEnd = new Date(wStart);
      wEnd.setDate(wStart.getDate() + 6);
      labels.push('M' + (8 - w));
      data.push(state.sales.filter(s => { const d = new Date(s.date); return d >= wStart && d <= wEnd; }).reduce((a,s) => a + s.total, 0));
    }
  } else {
    for (let m = 5; m >= 0; m--) {
      const d = new Date(now);
      d.setMonth(d.getMonth() - m);
      const months = ['Jan','Feb','Mac','Apr','Mei','Jun','Jul','Ogs','Sep','Okt','Nov','Dis'];
      labels.push(months[d.getMonth()]);
      data.push(state.sales.filter(s => { const sd = new Date(s.date); return sd.getMonth() === d.getMonth() && sd.getFullYear() === d.getFullYear(); }).reduce((a,s) => a + s.total, 0));
    }
  }
  
  state.charts.sales = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [{
        label: 'Jualan (RM)',
        data,
        borderColor: '#D4AF37',
        backgroundColor: 'rgba(212,175,55,0.1)',
        borderWidth: 2.5,
        pointBackgroundColor: '#D4AF37',
        pointRadius: 3,
        tension: 0.4,
        fill: true,
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: ctx => 'RM ' + ctx.parsed.y.toFixed(2) } } },
      scales: {
        x: { grid: { display: false }, ticks: { font: { size: 11 }, maxTicksLimit: 12 } },
        y: { grid: { color: 'rgba(0,0,0,0.04)' }, ticks: { callback: v => 'RM' + v, font: { size: 11 } } }
      }
    }
  });
}

function switchSalesChart(type, el) {
  document.querySelectorAll('.chart-tab').forEach(t => t.classList.remove('active'));
  el.classList.add('active');
  const titles = { daily: 'Jualan Harian — 30 Hari', weekly: 'Jualan Mingguan — 8 Minggu', monthly: 'Jualan Bulanan — 6 Bulan' };
  el.closest('.chart-card').querySelector('h3').textContent = titles[type];
  renderSalesChart(type);
}

function renderProductChart() {
  const ctx = document.getElementById('productChart');
  if (!ctx) return;
  if (state.charts.product) state.charts.product.destroy();
  
  const cats = { 'Biasa': 0, 'Ikan': 0, 'Pandan': 0, 'Coklat': 0, 'Coklat Peanut': 0 };
  state.sales.forEach(s => s.items.forEach(item => {
    if (item.name.includes('Biasa')) cats['Biasa'] += item.qty;
    else if (item.name.includes('Ikan')) cats['Ikan'] += item.qty;
    else if (item.name.includes('Pandan')) cats['Pandan'] += item.qty;
    else if (item.name.includes('Peanut')) cats['Coklat Peanut'] += item.qty;
    else if (item.name.includes('Coklat')) cats['Coklat'] += item.qty;
  }));
  
  state.charts.product = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: Object.keys(cats),
      datasets: [{ data: Object.values(cats), backgroundColor: ['#D4AF37','#4B2E2B','#2E8B57','#8B5E3C','#C0392B'], borderWidth: 3, borderColor: '#fff' }]
    },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom', labels: { font: { size: 11 }, padding: 12 } } } }
  });
}

function renderPaymentChart() {
  const ctx = document.getElementById('paymentChart');
  if (!ctx) return;
  if (state.charts.payment) state.charts.payment.destroy();
  
  const methods = { 'Tunai': 0, 'DuitNow': 0, 'TNG': 0, 'Kad': 0 };
  state.sales.forEach(s => {
    if (s.payment === 'cash') methods['Tunai'] += s.total;
    else if (s.payment === 'duitnow') methods['DuitNow'] += s.total;
    else if (s.payment === 'tng') methods['TNG'] += s.total;
    else if (s.payment === 'card') methods['Kad'] += s.total;
  });
  
  state.charts.payment = new Chart(ctx, {
    type: 'pie',
    data: {
      labels: Object.keys(methods),
      datasets: [{ data: Object.values(methods), backgroundColor: ['#D4AF37','#4B2E2B','#2E8B57','#8B5E3C'], borderWidth: 3, borderColor: '#fff' }]
    },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom', labels: { font: { size: 11 }, padding: 10 } }, tooltip: { callbacks: { label: ctx => 'RM ' + ctx.parsed.toFixed(2) } } } }
  });
}

function renderMarginChart() {
  const ctx = document.getElementById('marginChart');
  if (!ctx) return;
  if (state.charts.margin) state.charts.margin.destroy();
  
  const labels = [], margins = [], profits = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const ds = d.toDateString();
    const daySales = state.sales.filter(s => new Date(s.date).toDateString() === ds);
    const total = daySales.reduce((a, s) => a + s.total, 0);
    const profit = daySales.reduce((a, s) => a + s.profit, 0);
    labels.push(d.getDate() + '/' + (d.getMonth() + 1));
    margins.push(total ? +(profit / total * 100).toFixed(1) : 0);
    profits.push(+profit.toFixed(2));
  }
  
  state.charts.margin = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        { label: 'Margin (%)', data: margins, backgroundColor: 'rgba(212,175,55,0.7)', borderRadius: 5, yAxisID: 'y1' },
        { label: 'Untung (RM)', data: profits, type: 'line', borderColor: '#4B2E2B', pointRadius: 3, tension: 0.4, yAxisID: 'y' },
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { labels: { font: { size: 11 } } } },
      scales: {
        x: { grid: { display: false }, ticks: { font: { size: 10 } } },
        y: { grid: { color: 'rgba(0,0,0,0.04)' }, ticks: { callback: v => 'RM' + v } },
        y1: { position: 'right', grid: { display: false }, ticks: { callback: v => v + '%' } },
      }
    }
  });
}

// ========== POS ==========

function renderPOS() {
  renderProductGrid();
  renderEmployeeSelect();
  updateCartUI();
}

function renderProductGrid() {
  const grid = document.getElementById('productGrid');
  if (!grid) return;
  const search = (document.getElementById('productSearch')?.value || '').toLowerCase();
  const filtered = state.products.filter(p => p.name.toLowerCase().includes(search) || String(p.pcs).includes(search));
  
  grid.innerHTML = filtered.map(prod => {
    const cartItem = state.cart.find(c => c.productId === prod.id);
    const qty = cartItem ? cartItem.qty : 0;
    const mediaHtml = prod.imageData
      ? `<img src="${prod.imageData}" alt="${prod.name}" style="width:52px;height:52px;object-fit:cover;border-radius:8px;margin-bottom:4px;">`
      : `<span class="product-emoji">${prod.emoji}</span>`;
    return `
      <div class="product-card ${qty > 0 ? 'in-cart' : ''}" onclick="addToCart('${prod.id}')">
        ${qty > 0 ? `<div class="product-cart-qty">${qty}</div>` : ''}
        ${mediaHtml}
        <div class="product-name">${prod.name}</div>
        <div class="product-pcs">${prod.pcs} pcs / bekas</div>
        <div class="product-price">${fmt(prod.price)}</div>
        <button class="product-add-btn" onclick="event.stopPropagation();addToCart('${prod.id}')">
          <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
          TAMBAH
        </button>
      </div>`;
  }).join('');
}

function filterProducts() { renderProductGrid(); }

function addToCart(productId) {
  const prod = state.products.find(p => p.id === productId);
  if (!prod) return;
  
  const existing = state.cart.find(c => c.productId === productId);
  if (existing) {
    existing.qty++;
  } else {
    state.cart.push({ productId, name: prod.name, pcs: prod.pcs, price: prod.price, emoji: prod.emoji, qty: 1 });
  }
  
  updateCartUI();
  renderProductGrid();
  updateCartBadge();
  
  // Haptic feedback via class toggle
  showToast(`${prod.name} ${prod.pcs}pcs ditambah ke cart`, 'success');
}

function removeFromCart(productId) {
  state.cart = state.cart.filter(c => c.productId !== productId);
  updateCartUI();
  renderProductGrid();
  updateCartBadge();
}

function changeCartQty(productId, delta) {
  const item = state.cart.find(c => c.productId === productId);
  if (!item) return;
  item.qty += delta;
  if (item.qty <= 0) removeFromCart(productId);
  else { updateCartUI(); renderProductGrid(); updateCartBadge(); }
}

function clearCart() {
  state.cart = [];
  document.getElementById('discountInput').value = '';
  document.getElementById('cashReceived').value = '';
  document.getElementById('changeAmount').textContent = fmt(0);
  updateCartUI();
  renderProductGrid();
  updateCartBadge();
}

function updateCartBadge() {
  const total = state.cart.reduce((s, c) => s + c.qty, 0);
  const badge = document.getElementById('cartBadge');
  if (badge) { badge.textContent = total; badge.style.display = total > 0 ? 'inline' : 'none'; }
}

function updateCartUI() {
  const container = document.getElementById('cartItems');
  if (!container) return;
  
  if (state.cart.length === 0) {
    container.innerHTML = `<div class="cart-empty"><svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="9" cy="21" r="1"></circle><circle cx="20" cy="21" r="1"></circle><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"></path></svg><p>Cart kosong</p><span>Pilih produk untuk memulakan jualan</span></div>`;
  } else {
    container.innerHTML = state.cart.map(item => `
      <div class="cart-item">
        <span style="font-size:1.3rem">${item.emoji}</span>
        <div class="cart-item-info">
          <div class="cart-item-name">${item.name} ${item.pcs}pcs</div>
          <div class="cart-item-price">${fmt(item.price)} × ${item.qty} = ${fmt(item.price * item.qty)}</div>
        </div>
        <div class="qty-control">
          <button class="qty-btn" onclick="changeCartQty('${item.productId}',-1)">−</button>
          <span class="qty-display">${item.qty}</span>
          <button class="qty-btn" onclick="changeCartQty('${item.productId}',1)">+</button>
        </div>
        <button class="cart-item-remove" onclick="removeFromCart('${item.productId}')">
          <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>
        </button>
      </div>`).join('');
  }
  
  updateCart();
}

function updateCart() {
  const subtotal = state.cart.reduce((s, c) => s + c.price * c.qty, 0);
  const discountMode = document.getElementById('discountMode')?.value || 'pct';
  const discountVal = parseFloat(document.getElementById('discountInput')?.value) || 0;
  
  let discountAmt = 0;
  if (discountMode === 'pct') {
    discountAmt = subtotal * (discountVal / 100);
  } else {
    discountAmt = Math.min(discountVal, subtotal);
  }
  const afterDiscount = subtotal - discountAmt;
  
  const settings = state.settings;
  const taxRate = settings.taxEnabled ? (settings.taxRate || 6) / 100 : 0;
  const tax = afterDiscount * taxRate;
  const total = afterDiscount + tax;
  
  setText('cartSubtotal', fmt(subtotal));
  setText('cartTax', fmt(tax));
  setText('cartTotal', fmt(total));
  
  // Show discount label
  const discEl = document.getElementById('cartDiscountRow');
  if (discEl) discEl.style.display = discountAmt > 0 ? 'flex' : 'none';
  setText('cartDiscountAmt', '-' + fmt(discountAmt));
  
  const taxRow = document.getElementById('taxRow');
  if (taxRow) taxRow.style.display = settings.taxEnabled ? 'flex' : 'none';
  
  calcChange();
}

function calcChange() {
  const totalEl = document.getElementById('cartTotal');
  if (!totalEl) return;
  const total = parseFloat(totalEl.textContent.replace('RM ', '').replace(/,/g,'')) || 0;
  const received = parseFloat(document.getElementById('cashReceived')?.value) || 0;
  const change = received - total;
  const el = document.getElementById('changeAmount');
  if (el) {
    el.textContent = fmt(Math.max(0, change));
    el.style.color = change >= 0 ? 'var(--success)' : 'var(--danger)';
  }
}

function selectPayment(method, el) {
  state.selectedPayment = method;
  document.querySelectorAll('.payment-btn').forEach(b => b.classList.remove('active'));
  el.classList.add('active');
  const cashArea = document.getElementById('cashInputArea');
  if (cashArea) cashArea.style.display = method === 'cash' ? 'block' : 'none';
}

function setActiveEmployee(empId) { state.selectedEmployee = empId; }

function renderEmployeeSelect() {
  const sel = document.getElementById('posEmployee');
  if (!sel) return;
  sel.innerHTML = '<option value="">Pilih Pekerja</option>' + state.employees.map(e => `<option value="${e.id}">${e.name} (${e.role})</option>`).join('');
}

function processCheckout() {
  if (state.cart.length === 0) { showToast('Cart kosong!', 'error'); return; }
  
  const totalEl = document.getElementById('cartTotal');
  const total = parseFloat(totalEl.textContent.replace('RM ', '').replace(/,/g,''));
  const subtotal = state.cart.reduce((s, c) => s + c.price * c.qty, 0);
  
  const discountMode = document.getElementById('discountMode')?.value || 'pct';
  const discountVal = parseFloat(document.getElementById('discountInput')?.value) || 0;
  let discountAmt = 0;
  if (discountMode === 'pct') {
    discountAmt = subtotal * (discountVal / 100);
  } else {
    discountAmt = Math.min(discountVal, subtotal);
  }
  
  const profit = 0; // Untung dikira dari modal harian, bukan per produk
  
  if (state.selectedPayment === 'cash') {
    const received = parseFloat(document.getElementById('cashReceived')?.value) || 0;
    if (received < total) { showToast('Tunai tidak mencukupi!', 'error'); return; }
  }
  
  // Generate receipt number
  const receiptNo = 'BAY-' + new Date().getFullYear() + '-' + String(state.receiptCounter).padStart(6, '0');
  state.receiptCounter++;
  
  const now = new Date();
  const emp = state.employees.find(e => e.id === state.selectedEmployee);
  
  const sale = {
    id: 'sale-' + Date.now(),
    receipt: receiptNo,
    date: now.toISOString(),
    items: state.cart.map(c => ({ productId: c.productId, name: c.name, pcs: c.pcs, price: c.price, qty: c.qty })),
    subtotal,
    discount: discountAmt,
    discountMode,
    discountVal,
    tax: state.settings.taxEnabled ? (subtotal - discountAmt) * (state.settings.taxRate || 6) / 100 : 0,
    total,
    profit,
    payment: state.selectedPayment,
    employeeId: state.selectedEmployee,
    employeeName: emp ? emp.name : 'Tiada Pekerja',
  };
  
  state.sales.push(sale);
  
  if (emp) {
    emp.transactions = (emp.transactions || 0) + 1;
    emp.sales = (emp.sales || 0) + total;
  }
  
  saveAll();
  showReceipt(sale);
  updateCartBadge();
}

// ========== RECEIPT ==========

function showReceipt(sale) {
  const settings = state.settings;
  setText('receiptStoreName', settings.storeName);
  setText('receiptAddress', settings.address);
  setText('receiptPhone', settings.phone);
  setText('receiptNumber', 'No: ' + sale.receipt);
  setText('receiptDate', new Date(sale.date).toLocaleString('ms-MY'));
  setText('receiptCashier', 'Pekerja: ' + sale.employeeName);
  
  document.getElementById('receiptItems').innerHTML = sale.items.map(i => `
    <div class="receipt-item">
      <span>${i.name} ${i.pcs}pcs × ${i.qty}</span>
      <span>${fmt(i.price * i.qty)}</span>
    </div>`).join('');
  
  const payLabels = { cash: 'Tunai', duitnow: 'DuitNow QR', tng: 'TNG eWallet', card: 'Kad Debit' };
  const cashEl = state.selectedPayment === 'cash' ? `<div class="receipt-total-row"><span>Tunai Diterima</span><span>${fmt(parseFloat(document.getElementById('cashReceived')?.value)||0)}</span></div><div class="receipt-total-row"><span>Baki</span><span>${fmt(Math.max(0,(parseFloat(document.getElementById('cashReceived')?.value)||0)-sale.total))}</span></div>` : '';
  
  document.getElementById('receiptTotals').innerHTML = `
    <div class="receipt-total-row"><span>Subtotal</span><span>${fmt(sale.subtotal)}</span></div>
    ${sale.discount > 0 ? `<div class="receipt-total-row"><span>Diskaun</span><span>-${fmt(sale.discount)}</span></div>` : ''}
    ${sale.tax > 0 ? `<div class="receipt-total-row"><span>SST</span><span>${fmt(sale.tax)}</span></div>` : ''}
    <div class="receipt-grand-total"><span>JUMLAH</span><span>${fmt(sale.total)}</span></div>`;
  
  document.getElementById('receiptPayment').innerHTML = `
    <div class="receipt-total-row"><span>Pembayaran</span><span>${payLabels[sale.payment]||sale.payment}</span></div>${cashEl}`;
  
  showModal('receiptModal');
}

function printReceipt() { window.print(); }

function downloadReceiptPDF() {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: [80, 200] });
  const settings = state.settings;
  
  let y = 10;
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text(settings.storeName, 40, y, { align: 'center' }); y += 5;
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.text(settings.address || '', 40, y, { align: 'center' }); y += 4;
  doc.text(settings.phone || '', 40, y, { align: 'center' }); y += 6;
  doc.text('------------------------------------', 40, y, { align: 'center' }); y += 4;
  
  doc.text(document.getElementById('receiptNumber').textContent, 5, y); y += 4;
  doc.text(document.getElementById('receiptDate').textContent, 5, y); y += 4;
  doc.text(document.getElementById('receiptCashier').textContent, 5, y); y += 5;
  doc.text('------------------------------------', 40, y, { align: 'center' }); y += 4;
  
  const items = document.querySelectorAll('.receipt-item');
  items.forEach(item => {
    const spans = item.querySelectorAll('span');
    doc.text(spans[0].textContent, 5, y);
    doc.text(spans[1].textContent, 75, y, { align: 'right' }); y += 4;
  });
  
  y += 2; doc.text('------------------------------------', 40, y, { align: 'center' }); y += 4;
  const totals = document.querySelectorAll('.receipt-total-row, .receipt-grand-total');
  totals.forEach(row => {
    const spans = row.querySelectorAll('span');
    const isBold = row.classList.contains('receipt-grand-total');
    doc.setFont('helvetica', isBold ? 'bold' : 'normal');
    doc.text(spans[0].textContent, 5, y);
    doc.text(spans[1].textContent, 75, y, { align: 'right' }); y += 4;
  });
  
  doc.setFont('helvetica', 'normal');
  y += 4; doc.text('Terima kasih kerana membeli!', 40, y, { align: 'center' });
  
  doc.save('resit-' + Date.now() + '.pdf');
  showToast('PDF berjaya dimuat turun', 'success');
}

// ========== EMPLOYEES ==========

function renderEmployees() {
  renderEmployeeLeaderboard('daily');
  renderEmployeeTable();
}

function renderEmployeeLeaderboard(period) {
  const lb = document.getElementById('employeeLeaderboard');
  if (!lb) return;
  
  const now = new Date();
  let cutoff = new Date();
  if (period === 'daily') cutoff.setHours(0,0,0,0);
  else if (period === 'weekly') cutoff.setDate(now.getDate() - now.getDay());
  else cutoff.setDate(1);
  
  const empStats = state.employees.map(emp => {
    const sales = state.sales.filter(s => s.employeeId === emp.id && new Date(s.date) >= cutoff);
    return { ...emp, periodSales: sales.reduce((a,s) => a+s.total, 0), periodTxn: sales.length };
  }).sort((a,b) => b.periodSales - a.periodSales);
  
  lb.innerHTML = empStats.map((emp, i) => `
    <div class="leaderboard-card rank-${i+1}">
      <div class="lb-rank">${i+1}</div>
      <div class="lb-avatar">${emp.name[0]}</div>
      <div class="lb-name">${emp.name}</div>
      <div class="lb-role">${emp.role}</div>
      <div class="lb-sales">${fmt(emp.periodSales)}</div>
      <div class="lb-txn">${emp.periodTxn} transaksi</div>
    </div>`).join('');
}

function switchLeaderboard(period, el) {
  document.querySelectorAll('.chart-tab').forEach(t => t.classList.remove('active'));
  el.classList.add('active');
  renderEmployeeLeaderboard(period);
}

function renderEmployeeTable() {
  const body = document.getElementById('employeeBody');
  if (!body) return;
  
  body.innerHTML = state.employees.map((emp, i) => {
    const empSales = state.sales.filter(s => s.employeeId === emp.id);
    const totalSales = empSales.reduce((a,s) => a+s.total, 0);
    const avgOrder = empSales.length ? totalSales / empSales.length : 0;
    return `
      <tr>
        <td>${i+1}</td>
        <td><strong>${emp.name}</strong></td>
        <td><span class="badge badge-gold" style="text-transform:capitalize">${emp.role}</span></td>
        <td>${empSales.length}</td>
        <td><strong>${fmt(totalSales)}</strong></td>
        <td>${fmt(avgOrder)}</td>
        <td>
          <button class="btn-ghost btn-xs" onclick="editEmployee('${emp.id}')">Edit</button>
          <button class="btn-danger btn-xs" onclick="deleteEmployee('${emp.id}')">Padam</button>
        </td>
      </tr>`;
  }).join('');
}

function showAddEmployeeModal() {
  document.getElementById('empModalTitle').textContent = 'Tambah Pekerja';
  document.getElementById('empName').value = '';
  document.getElementById('empRole').value = 'cashier';
  document.getElementById('empEditId').value = '';
  showModal('employeeModal');
}

function editEmployee(id) {
  const emp = state.employees.find(e => e.id === id);
  if (!emp) return;
  document.getElementById('empModalTitle').textContent = 'Edit Pekerja';
  document.getElementById('empName').value = emp.name;
  document.getElementById('empRole').value = emp.role;
  document.getElementById('empEditId').value = id;
  showModal('employeeModal');
}

function deleteEmployee(id) {
  const emp = state.employees.find(e => e.id === id);
  if (!emp) return;
  if (!confirm(`Padam pekerja "${emp.name}"? Rekod jualan akan kekal tetapi nama pekerja tidak berubah.`)) return;
  state.employees = state.employees.filter(e => e.id !== id);
  saveAll();
  renderEmployees();
  renderEmployeeSelect();
  showToast('Pekerja berjaya dipadam', 'success');
}

function saveEmployee() {
  const name = document.getElementById('empName').value.trim();
  const role = document.getElementById('empRole').value;
  const editId = document.getElementById('empEditId').value;
  if (!name) { showToast('Nama pekerja diperlukan', 'error'); return; }
  
  if (editId) {
    // Edit mode
    const emp = state.employees.find(e => e.id === editId);
    if (emp) {
      const oldName = emp.name;
      emp.name = name;
      emp.role = role;
      // Update existing sales records with new name
      state.sales.forEach(s => { if (s.employeeId === editId) s.employeeName = name; });
      showToast('Pekerja berjaya dikemaskini', 'success');
    }
  } else {
    // Add mode
    state.employees.push({ id: 'emp-' + Date.now(), name, role, transactions: 0, sales: 0, dateAdded: new Date().toISOString() });
    showToast('Pekerja berjaya ditambah', 'success');
  }
  
  saveAll();
  closeModal('employeeModal');
  renderEmployees();
  renderEmployeeSelect();
}

// ========== REPORTS ==========

function renderReports() {
  const fromEl = document.getElementById('reportFrom');
  const toEl = document.getElementById('reportTo');
  const now = new Date();
  if (fromEl && !fromEl.value) fromEl.value = toLocalDateInput(new Date(now.getFullYear(), now.getMonth(), 1));
  if (toEl && !toEl.value) toEl.value = toLocalDateInput(now);
  loadReports();
}

// ---- Date Navigation ----
function setReportRange(type) {
  const now = new Date();
  let from, to;
  if (type === 'today') {
    from = to = toLocalDateInput(now);
  } else if (type === 'yesterday') {
    const y = new Date(now); y.setDate(y.getDate() - 1);
    from = to = toLocalDateInput(y);
  } else if (type === 'thisweek') {
    const ws = new Date(now); ws.setDate(now.getDate() - now.getDay()); 
    from = toLocalDateInput(ws); to = toLocalDateInput(now);
  } else if (type === 'thismonth') {
    from = toLocalDateInput(new Date(now.getFullYear(), now.getMonth(), 1));
    to = toLocalDateInput(now);
  } else if (type === 'lastmonth') {
    const lm = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const lme = new Date(now.getFullYear(), now.getMonth(), 0);
    from = toLocalDateInput(lm); to = toLocalDateInput(lme);
  }
  document.getElementById('reportFrom').value = from;
  document.getElementById('reportTo').value = to;
  // highlight active button
  document.querySelectorAll('.date-shortcut').forEach(b => b.classList.remove('active'));
  document.querySelector(`.date-shortcut[data-range="${type}"]`)?.classList.add('active');
  loadReports();
}

function shiftReportDate(dir) {
  const fromEl = document.getElementById('reportFrom');
  const toEl = document.getElementById('reportTo');
  if (!fromEl || !toEl) return;
  const from = parseDateInputStart(fromEl.value);
  const to = parseDateInputEnd(toEl.value);
  const diffDays = Math.round((to - from) / 86400000) + 1;
  const shift = dir * diffDays;
  const newFrom = new Date(from); newFrom.setDate(newFrom.getDate() + shift);
  const newTo = new Date(to); newTo.setDate(newTo.getDate() + shift);
  fromEl.value = toLocalDateInput(newFrom);
  toEl.value = toLocalDateInput(newTo);
  loadReports();
}

function loadReports() {
  const { from, to } = getReportDateRange();
  const filtered = filterSalesByDateRange(state.sales, from, to);
  
  const total = filtered.reduce((a,s) => a+s.total, 0);
  const modalTotal = getTotalModalForRange(from, to);
  const profit = total - modalTotal;
  const margin = total ? (profit / total * 100) : 0;
  
  // Modal sudah dikira sebagai kos, untung bersih = untung kasar
  
  const isCashier = state.settings.userRole === 'cashier';

  // Sembunyikan/tunjuk elemen sensitif berdasarkan role
  const sensitiveIds = ['rptProfit', 'rptMargin', 'rptModal', 'rptNet', 'rptNetLabel'];
  sensitiveIds.forEach(id => {
    const card = document.getElementById(id)?.closest('.kpi-card');
    if (card) card.style.display = isCashier ? 'none' : '';
  });
  // KPI Jumlah Jualan & Jumlah Transaksi — cashier boleh tengok
  // Sembunyikan payment breakdown untuk cashier
  const payGrid = document.querySelector('.report-payment-grid');
  if (payGrid) payGrid.style.display = isCashier ? 'none' : '';
  // Sembunyikan butang Modal Hari Ini untuk cashier
  const modalBtn = document.querySelector('[onclick="showModalHarian()"]');
  if (modalBtn) modalBtn.style.display = isCashier ? 'none' : '';

  setText('rptTotal', fmt(total));
  setText('rptTrans', filtered.length);
  setText('rptProfit', fmt(profit));
  setText('rptMargin', margin.toFixed(1) + '%');
  setText('rptModal', fmt(modalTotal));
  const netEl = document.getElementById('rptNet');
  if (netEl) {
    netEl.textContent = fmt(Math.abs(profit));
    netEl.style.color = profit >= 0 ? 'var(--success)' : 'var(--danger)';
  }
  const netLabelEl = document.getElementById('rptNetLabel');
  if (netLabelEl) netLabelEl.textContent = profit >= 0 ? 'Untung Bersih' : 'Rugi Bersih';
  
  const byMethod = (m) => filtered.filter(s => s.payment === m).reduce((a,s) => a+s.total, 0);
  setText('rptCash', fmt(byMethod('cash')));
  setText('rptQR', fmt(byMethod('duitnow')));
  setText('rptTNG', fmt(byMethod('tng')));
  setText('rptCard', fmt(byMethod('card')));
  
  const body = document.getElementById('transactionBody');
  if (body) {
    const sorted = [...filtered].sort((a,b) => new Date(b.date) - new Date(a.date));
    const payLabels = { cash: 'Tunai', duitnow: 'DuitNow', tng: 'TNG', card: 'Kad' };
    
    // Update table header ikut role
    const thead = document.querySelector('#transactionTable thead tr');
    if (thead) {
      thead.innerHTML = isCashier
        ? `<th>No Resit</th><th>Tarikh</th><th>Pekerja</th><th>Item</th><th>Jumlah</th><th>Pembayaran</th>`
        : `<th>No Resit</th><th>Tarikh</th><th>Pekerja</th><th>Item</th><th>Jumlah</th><th>Pembayaran</th><th>Tindakan</th>`;
    }

    if (sorted.length === 0) {
      const cols = isCashier ? 6 : 7;
      body.innerHTML = `<tr><td colspan="${cols}" style="text-align:center;padding:2rem;color:var(--text-muted)">Tiada transaksi dalam tempoh ${toLocalDateInput(from)} — ${toLocalDateInput(to)}.<br><small>Cuba laraskan tarikh atau buat jualan di POS.</small></td></tr>`;
    } else {
      body.innerHTML = sorted.map(s => isCashier ? `
      <tr>
        <td><strong style="color:var(--gold-dark)">${s.receipt}</strong></td>
        <td><small>${new Date(s.date).toLocaleString('ms-MY')}</small></td>
        <td>${s.employeeName || '—'}</td>
        <td>${s.items.length} item</td>
        <td><strong>${fmt(s.total)}</strong></td>
        <td><span class="badge badge-gold">${payLabels[s.payment]||s.payment}</span></td>
      </tr>` : `
      <tr>
        <td><strong style="color:var(--gold-dark)">${s.receipt}</strong></td>
        <td><small>${new Date(s.date).toLocaleString('ms-MY')}</small></td>
        <td>
          <span class="editable-emp" onclick="editSaleEmployee('${s.id}')" title="Klik untuk edit nama pekerja">
            ${s.employeeName || '—'} <small style="color:var(--text-muted)">✏️</small>
          </span>
        </td>
        <td>${s.items.length} item</td>
        <td><strong>${fmt(s.total)}</strong></td>
        <td><span class="badge badge-gold">${payLabels[s.payment]||s.payment}</span></td>
        <td>
          <button class="btn-danger btn-xs" onclick="deleteSale('${s.id}')">Padam</button>
        </td>
      </tr>`).join('');
    }
  }

  // Daily breakdown table
  renderDailyBreakdown(filtered, from, to);
}

function renderDailyBreakdown(filtered, from, to) {
  const el = document.getElementById('dailyBreakdownBody');
  const section = document.getElementById('dailyBreakdownSection');
  if (!el || !section) return;

  // Build day-by-day map
  const dayMap = {};
  filtered.forEach(s => {
    const key = toLocalDateInput(new Date(s.date));
    if (!dayMap[key]) dayMap[key] = { jualan: 0, txn: 0 };
    dayMap[key].jualan += s.total;
    dayMap[key].txn++;
  });

  const days = [];
  const cur = new Date(from);
  while (cur <= to) {
    days.push(toLocalDateInput(new Date(cur)));
    cur.setDate(cur.getDate() + 1);
  }

  const modal = state.settings.dailyModal || {};
  const isCashier = state.settings.userRole === 'cashier';
  section.style.display = '';

  // Header
  const thead = document.querySelector('#dailyBreakdownTable thead tr');
  if (thead) {
    thead.innerHTML = isCashier
      ? `<th>Tarikh</th><th>Transaksi</th><th>Jualan</th>`
      : `<th>Tarikh</th><th>Transaksi</th><th>Jualan</th><th>Modal</th><th>Untung/Rugi</th>`;
  }

  let totalJualan = 0, totalModal = 0, totalUntung = 0;
  el.innerHTML = days.map(dk => {
    const d = dayMap[dk] || { jualan: 0, txn: 0 };
    const m = modal[dk] || 0;
    const u = d.jualan - m;
    totalJualan += d.jualan; totalModal += m; totalUntung += u;
    const untungColor = u >= 0 ? 'var(--success)' : 'var(--danger)';
    const dayLabel = new Date(dk).toLocaleDateString('ms-MY',{weekday:'short',day:'2-digit',month:'short'});
    if (isCashier) return `<tr>
      <td>${dayLabel}</td>
      <td>${d.txn}</td>
      <td><strong>${fmt(d.jualan)}</strong></td>
    </tr>`;
    return `<tr>
      <td>${dayLabel}</td>
      <td>${d.txn}</td>
      <td><strong>${fmt(d.jualan)}</strong></td>
      <td style="color:var(--danger)">${m > 0 ? fmt(m) : '<span style="color:var(--text-muted)">—</span>'}</td>
      <td style="color:${untungColor};font-weight:600">${fmt(u)}</td>
    </tr>`;
  }).join('');

  // Total row
  const untungTotalColor = totalUntung >= 0 ? 'var(--success)' : 'var(--danger)';
  el.innerHTML += isCashier
    ? `<tr style="border-top:2px solid var(--border);font-weight:700;background:var(--surface-2)">
        <td>JUMLAH</td><td></td><td>${fmt(totalJualan)}</td>
      </tr>`
    : `<tr style="border-top:2px solid var(--border);font-weight:700;background:var(--surface-2)">
        <td>JUMLAH</td><td></td>
        <td>${fmt(totalJualan)}</td>
        <td style="color:var(--danger)">${fmt(totalModal)}</td>
        <td style="color:${untungTotalColor}">${fmt(totalUntung)}</td>
      </tr>`;
}

function editSaleEmployee(saleId) {
  const sale = state.sales.find(s => s.id === saleId);
  if (!sale) return;
  
  // Build employee options
  const empOptions = state.employees.map(e => `<option value="${e.id}" ${e.id === sale.employeeId ? 'selected' : ''}>${e.name} (${e.role})</option>`).join('');
  
  document.getElementById('editSaleId').value = saleId;
  const sel = document.getElementById('editEmpSelect');
  sel.innerHTML = '<option value="">-- Pilih Pekerja --</option>' + empOptions + '<option value="__manual__">Taip nama manual...</option>';
  sel.value = sale.employeeId || '';
  document.getElementById('editEmpManual').value = '';
  document.getElementById('editEmpManualRow').style.display = 'none';
  showModal('editSaleEmpModal');
}

function onEditEmpSelectChange() {
  const val = document.getElementById('editEmpSelect').value;
  document.getElementById('editEmpManualRow').style.display = val === '__manual__' ? 'block' : 'none';
}

function saveEditSaleEmployee() {
  const saleId = document.getElementById('editSaleId').value;
  const sel = document.getElementById('editEmpSelect').value;
  const manual = document.getElementById('editEmpManual').value.trim();
  
  const sale = state.sales.find(s => s.id === saleId);
  if (!sale) return;
  
  if (sel === '__manual__') {
    if (!manual) { showToast('Sila taip nama pekerja', 'error'); return; }
    sale.employeeName = manual;
    sale.employeeId = '';
  } else if (sel) {
    const emp = state.employees.find(e => e.id === sel);
    if (emp) { sale.employeeName = emp.name; sale.employeeId = emp.id; }
  } else {
    sale.employeeName = 'Tiada Pekerja';
    sale.employeeId = '';
  }
  
  saveAll();
  closeModal('editSaleEmpModal');
  loadReports();
  showToast('Nama pekerja berjaya dikemaskini', 'success');
}

function deleteSale(saleId) {
  if (!confirm('Padam transaksi ini? Tindakan ini tidak boleh dibatalkan.')) return;
  state.sales = state.sales.filter(s => s.id !== saleId);
  saveAll();
  loadReports();
  showToast('Transaksi berjaya dipadam', 'success');
}

// ========== MODAL HARIAN ==========

function getTodayKey() {
  return toLocalDateInput(new Date());
}

function getModalForDate(dateKey) {
  return (state.settings.dailyModal || {})[dateKey] || 0;
}

function getTotalModalForRange(from, to) {
  const modal = state.settings.dailyModal || {};
  let total = 0;
  const cur = new Date(from);
  while (cur <= to) {
    const key = toLocalDateInput(cur);
    total += modal[key] || 0;
    cur.setDate(cur.getDate() + 1);
  }
  return total;
}

function showModalHarian() {
  const today = getTodayKey();
  const current = getModalForDate(today);
  document.getElementById('modalHarianDate').textContent = today;
  document.getElementById('modalHarianInput').value = current || '';
  showModal('modalHarianModal');
}

function saveModalHarian() {
  const today = getTodayKey();
  const val = parseFloat(document.getElementById('modalHarianInput').value) || 0;
  if (!state.settings.dailyModal) state.settings.dailyModal = {};
  state.settings.dailyModal[today] = val;
  saveAll();
  closeModal('modalHarianModal');
  showToast(`Modal hari ini disimpan: ${fmt(val)}`, 'success');
  if (state.activePage === 'reports') loadReports();
}

function exportPDF() {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'landscape' });
  const settings = state.settings;
  
  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  doc.text(settings.storeName + ' — Laporan Jualan', 14, 20);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text('Dijana: ' + new Date().toLocaleString('ms-MY'), 14, 28);
  
  const fromLabel = document.getElementById('reportFrom')?.value;
  const toLabel = document.getElementById('reportTo')?.value;
  doc.text(`Tempoh: ${fromLabel} hingga ${toLabel}`, 14, 34);
  
  const totals = [
    ['Jumlah Jualan', document.getElementById('rptTotal')?.textContent],
    ['Jumlah Transaksi', document.getElementById('rptTrans')?.textContent],
    ['Jumlah Untung', document.getElementById('rptProfit')?.textContent],
    ['Margin Purata', document.getElementById('rptMargin')?.textContent],
  ];
  
  let y = 44;
  totals.forEach(([label, val]) => {
    doc.setFont('helvetica', 'bold');
    doc.text(label + ':', 14, y);
    doc.setFont('helvetica', 'normal');
    doc.text(val || '', 70, y);
    y += 7;
  });
  
  y += 5;
  doc.setFont('helvetica', 'bold');
  doc.text('No Resit', 14, y); doc.text('Tarikh', 60, y); doc.text('Pekerja', 110, y); doc.text('Jumlah', 160, y); doc.text('Kaedah', 195, y); doc.text('Untung', 225, y);
  y += 5;
  doc.setFont('helvetica', 'normal');
  
  const { from, to } = getReportDateRange();
  const filtered = filterSalesByDateRange(state.sales, from, to)
    .sort((a,b) => new Date(b.date)-new Date(a.date)).slice(0, 40);
  
  const payLabels = { cash: 'Tunai', duitnow: 'DuitNow', tng: 'TNG', card: 'Kad' };
  filtered.forEach(s => {
    doc.text(s.receipt, 14, y);
    doc.text(new Date(s.date).toLocaleDateString('ms-MY'), 60, y);
    doc.text(s.employeeName || '—', 110, y);
    doc.text(fmt(s.total), 160, y);
    doc.text(payLabels[s.payment]||s.payment, 195, y);
    doc.text(fmt(s.profit), 225, y);
    y += 6;
    if (y > 185) { doc.addPage(); y = 14; }
  });
  
  doc.save('laporan-jualan-' + Date.now() + '.pdf');
  showToast('PDF berjaya dimuat turun', 'success');
}

function exportExcel() {
  const { from, to } = getReportDateRange();
  const filtered = filterSalesByDateRange(state.sales, from, to);
  const modal = state.settings.dailyModal || {};

  // Sheet 1: Transaksi
  const txData = filtered.map(s => ({
    'No Resit': s.receipt,
    'Tarikh': new Date(s.date).toLocaleString('ms-MY'),
    'Pekerja': s.employeeName,
    'Jumlah Item': s.items.length,
    'Subtotal': s.subtotal,
    'Diskaun': s.discount,
    'SST': s.tax,
    'Jumlah': s.total,
    'Kaedah': s.payment,
  }));

  // Sheet 2: Ringkasan Harian
  const dayMap = {};
  filtered.forEach(s => {
    const key = toLocalDateInput(new Date(s.date));
    if (!dayMap[key]) dayMap[key] = { jualan: 0, txn: 0 };
    dayMap[key].jualan += s.total;
    dayMap[key].txn++;
  });
  const days = [];
  const cur = new Date(from);
  while (cur <= to) { days.push(toLocalDateInput(new Date(cur))); cur.setDate(cur.getDate()+1); }
  const dailyData = days.map(dk => {
    const d = dayMap[dk] || { jualan: 0, txn: 0 };
    const m = modal[dk] || 0;
    return { 'Tarikh': dk, 'Transaksi': d.txn, 'Jualan (RM)': d.jualan, 'Modal (RM)': m, 'Untung/Rugi (RM)': d.jualan - m };
  });
  // Total row
  dailyData.push({
    'Tarikh': 'JUMLAH',
    'Transaksi': dailyData.reduce((a,r) => a + r['Transaksi'], 0),
    'Jualan (RM)': dailyData.reduce((a,r) => a + r['Jualan (RM)'], 0),
    'Modal (RM)': dailyData.reduce((a,r) => a + r['Modal (RM)'], 0),
    'Untung/Rugi (RM)': dailyData.reduce((a,r) => a + r['Untung/Rugi (RM)'], 0),
  });

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(dailyData), 'Ringkasan Harian');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(txData), 'Transaksi');
  XLSX.writeFile(wb, 'laporan-jualan-' + Date.now() + '.xlsx');
  showToast('Excel berjaya dimuat turun', 'success');
}

function exportCSV() {
  const { from, to } = getReportDateRange();
  const filtered = filterSalesByDateRange(state.sales, from, to);
  
  const headers = ['No Resit', 'Tarikh', 'Pekerja', 'Jumlah', 'Kaedah', 'Untung'];
  const rows = filtered.map(s => [s.receipt, new Date(s.date).toLocaleString('ms-MY'), s.employeeName, s.total, s.payment, s.profit]);
  
  const csv = [headers, ...rows].map(r => r.map(v => `"${v}"`).join(',')).join('\n');
  downloadFile('laporan-' + Date.now() + '.csv', csv, 'text/csv');
  showToast('CSV berjaya dimuat turun', 'success');
}

function exportToExcelData(data, filename) {
  const ws = XLSX.utils.json_to_sheet(data);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Data');
  XLSX.writeFile(wb, filename + '-' + Date.now() + '.xlsx');
  showToast('Excel berjaya dimuat turun', 'success');
}

function exportAllData() {
  const data = JSON.stringify({ products: state.products, sales: state.sales, employees: state.employees, settings: state.settings, receiptCounter: state.receiptCounter }, null, 2);
  downloadFile('bahulu-asli-yong-backup-' + Date.now() + '.json', data, 'application/json');
  showToast('Backup berjaya dimuat turun', 'success');
}

function importData() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json';
  input.onchange = e => {
    const file = e.target.files[0];
    const reader = new FileReader();
    reader.onload = ev => {
      try {
        const data = JSON.parse(ev.target.result);
        if (data.products) state.products = data.products;
        if (data.sales) state.sales = data.sales;
        if (data.employees) state.employees = data.employees;
        if (data.receiptCounter) state.receiptCounter = data.receiptCounter;
        if (data.settings) state.settings = { ...state.settings, ...data.settings };
        saveAll();
        showToast('Data berjaya diimport', 'success');
        navigateTo(state.activePage);
      } catch(e) { showToast('Fail tidak sah', 'error'); }
    };
    reader.readAsText(file);
  };
  input.click();
}

function resetData() {
  if (!confirm('AMARAN: Semua rekod jualan akan dipadam.\nSenarai produk & pekerja kekal.\nTeruskan?')) return;
  const settings = { ...state.settings };
  clearTransactionalData();
  state.settings = settings;
  state.settings.useDemoData = false;
  saveAll();
  if (typeof CloudSync !== 'undefined' && CloudSync.connected) {
    CloudSync.push().then(() => showToast('Data dikosongkan & disegerakkan ke cloud', 'success'));
  } else {
    showToast('Data dikosongkan', 'success');
  }
  navigateTo('dashboard');
}

function downloadFile(filename, content, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = filename;
  a.click();
}

// ========== SETTINGS ==========

function renderSettings() {
  const s = state.settings;
  setValue('settingStoreName', s.storeName);
  setValue('settingAddress', s.address);
  setValue('settingPhone', s.phone);
  setValue('settingCurrency', s.currency || 'RM');
  setValue('settingTaxRate', s.taxRate || 6);
  // Jangan paparkan hash password — biarkan kosong
  setValue('settingManagerPassword', '');
  setValue('settingCashierPassword', '');
  setValue('settingPin', '');
  setValue('settingCashierPin', '');

  const taxEl = document.getElementById('settingTax');
  if (taxEl) taxEl.checked = s.taxEnabled || false;

  const cloudToggle = document.getElementById('cloudToggle');
  const cloudConfig = document.getElementById('cloudConfig');
  if (cloudToggle) cloudToggle.checked = s.cloudEnabled || false;
  if (cloudConfig) cloudConfig.style.display = s.cloudEnabled ? 'block' : 'none';
  setValue('supabaseUrl', s.supabaseUrl || '');
  setValue('supabaseKey', s.supabaseKey || '');
  setValue('supabaseStoreId', s.supabaseStoreId || 'bahulu-asli-yong');

  const demoToggle = document.getElementById('demoDataToggle');
  if (demoToggle) demoToggle.checked = s.useDemoData !== false;

  if (typeof CloudSync !== 'undefined') CloudSync.updateStatusUI();
}

async function saveSettings() {
  state.settings.storeName = getValue('settingStoreName') || state.settings.storeName;
  state.settings.address = getValue('settingAddress') || state.settings.address;
  state.settings.phone = getValue('settingPhone') || state.settings.phone;
  state.settings.currency = getValue('settingCurrency') || 'RM';
  state.settings.taxRate = parseFloat(getValue('settingTaxRate')) || 6;
  state.settings.taxEnabled = document.getElementById('settingTax')?.checked || false;

  const newManagerPass = getValue('settingManagerPassword');
  const newCashierPass = getValue('settingCashierPassword');

  // Hash password baru jika diisi, kekal yang lama jika kosong
  if (newManagerPass) {
    state.settings.managerPassword = await hashPassword(newManagerPass);
    state.settings.pin = state.settings.managerPassword;
  }
  if (newCashierPass) {
    state.settings.cashierPassword = await hashPassword(newCashierPass);
    state.settings.cashierPin = state.settings.cashierPassword;
  }

  saveAll();
  showToast('Tetapan berjaya disimpan', 'success');
  // Kosongkan field password selepas simpan
  setValue('settingManagerPassword', '');
  setValue('settingCashierPassword', '');
  updateUserDisplay();
  updateNavForRole();
}

function toggleDemoData() {
  state.settings.useDemoData = document.getElementById('demoDataToggle')?.checked === true;
  saveAll();
  showToast(state.settings.useDemoData ? 'Data demo jualan boleh diisi via reset' : 'Data demo dimatikan', 'success');
}

function showFirstTimeSetup() {
  const overlay = document.getElementById('firstSetupOverlay');
  if (overlay) overlay.style.display = 'flex';
}

async function submitFirstTimeSetup() {
  const managerPass = document.getElementById('setupManagerPass').value;
  const managerPass2 = document.getElementById('setupManagerPass2').value;
  const cashierPass = document.getElementById('setupCashierPass').value;
  const errEl = document.getElementById('setupError');

  if (!managerPass || managerPass.length < 4) {
    errEl.textContent = 'Password Manager sekurang-kurangnya 4 aksara.'; return;
  }
  if (managerPass !== managerPass2) {
    errEl.textContent = 'Password Manager tidak sepadan.'; return;
  }

  state.settings.managerPassword = await hashPassword(managerPass);
  state.settings.pin = state.settings.managerPassword;

  if (cashierPass && cashierPass.length >= 4) {
    state.settings.cashierPassword = await hashPassword(cashierPass);
    state.settings.cashierPin = state.settings.cashierPassword;
  } else if (cashierPass) {
    errEl.textContent = 'Password Cashier sekurang-kurangnya 4 aksara (atau kosongkan).'; return;
  }

  state.settings.setupComplete = true;
  saveAll();

  document.getElementById('firstSetupOverlay').style.display = 'none';
  showToast('Setup berjaya! Sila log masuk.', 'success');
  showLoginScreen();
}

function showLoginScreen() {
  const overlay = document.getElementById('loginOverlay');
  if (!overlay) return;
  overlay.style.display = 'flex';
  const errEl = document.getElementById('loginError');
  const passEl = document.getElementById('loginPassword');
  const passGroup = document.getElementById('loginPasswordGroup');
  const submitBtn = document.getElementById('loginSubmitBtn');
  if (errEl) errEl.textContent = '';
  if (passEl) passEl.value = '';
  document.querySelectorAll('.login-role-btn').forEach(b => b.classList.remove('active'));
  if (passGroup) passGroup.style.display = 'none';
  if (submitBtn) submitBtn.style.display = 'none';
  delete window._selectedLoginRole;
}

function selectLoginRole(role) {
  window._selectedLoginRole = role;
  document.querySelectorAll('.login-role-btn').forEach(b => b.classList.remove('active'));
  document.querySelector(`.login-role-btn[data-role="${role}"]`)?.classList.add('active');
  document.getElementById('loginPasswordGroup').style.display = 'block';
  document.getElementById('loginSubmitBtn').style.display = 'block';
  document.getElementById('loginPassword').value = '';
  document.getElementById('loginError').textContent = '';
  setTimeout(() => document.getElementById('loginPassword').focus(), 100);
}

async function submitLogin() {
  const role = window._selectedLoginRole;
  const errEl = document.getElementById('loginError');
  if (!role) { errEl.textContent = 'Pilih peranan dahulu.'; return; }

  // Brute-force check
  if (isLoginLocked(role)) {
    const secsLeft = Math.ceil((_loginAttempts.lockedUntil[role] - Date.now()) / 1000);
    errEl.textContent = `Terlalu banyak cubaan. Cuba lagi dalam ${secsLeft} saat.`;
    return;
  }

  const password = document.getElementById('loginPassword').value;
  if (!password) { errEl.textContent = 'Sila masukkan password.'; return; }

  const s = state.settings;
  let storedHash = '';
  if (role === 'manager') storedHash = s.managerPassword || s.pin || '';
  if (role === 'cashier') storedHash = s.cashierPassword || s.cashierPin || '';

  // Jika tiada password ditetapkan — wajib pergi setup dulu
  if (!storedHash) {
    errEl.textContent = 'Password belum ditetapkan. Hubungi Manager untuk setup.';
    return;
  }

  // Hash input dan bandingkan
  const inputHash = await hashPassword(password);
  if (inputHash === storedHash) {
    resetLoginAttempts(role);
    state.settings.userRole = role;
    saveToStorage('settings', state.settings);
    document.getElementById('loginOverlay').style.display = 'none';
    document.getElementById('loginPassword').value = '';
    updateUserDisplay();
    resetIdleTimer();
    navigateTo('pos');
    showToast(`Selamat datang, ${role === 'manager' ? 'Manager' : 'Cashier'}!`, 'success');
  } else {
    recordFailedAttempt(role);
    const remaining = MAX_ATTEMPTS - (_loginAttempts[role] || 0);
    const msg = remaining <= 2 && remaining > 0
      ? `Password salah. ${remaining} cubaan lagi sebelum kunci sementara.`
      : 'Password salah. Cuba lagi.';
    errEl.textContent = msg;
    document.getElementById('loginPassword').value = '';
    document.getElementById('loginPassword').focus();
  }
}

function logoutUser() {
  clearTimeout(_idleTimer);
  state.settings.userRole = '';
  saveToStorage('settings', state.settings);
  showLoginScreen();
}

function checkPINLock() {
  // Guna login screen baru
  if (!state.settings.userRole) {
    showLoginScreen();
  }
}

function unlockPIN() {
  // Legacy — redirect ke submitLogin
  submitLogin();
}

function changeUser(role) {
  state.settings.userRole = role;
  updateUserDisplay();
}

function updateUserDisplay() {
  const roles = { manager: 'Manager', cashier: 'Cashier' };
  setText('currentUserRole', roles[state.settings.userRole] || state.settings.userRole);
  const avatarEl = document.querySelector('.user-avatar');
  if (avatarEl) {
    avatarEl.textContent = state.settings.userRole === 'cashier' ? 'C' : 'M';
  }
  updateNavForRole();
}

function toggleTax() {
  state.settings.taxEnabled = document.getElementById('settingTax')?.checked;
  updateCart();
}

function showSettingsTab(id, el) {
  document.querySelectorAll('.settings-tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.settings-panel').forEach(p => p.classList.remove('active'));
  el.classList.add('active');
  const panel = document.getElementById('settings-' + id);
  if (panel) panel.classList.add('active');
}

function setTheme(theme) {
  document.querySelectorAll('.color-swatch').forEach(s => s.classList.remove('active'));
  event.target.classList.add('active');
  state.settings.theme = theme;
  showToast('Tema diubah (simpan untuk kesan penuh)', 'success');
}

// ========== PRODUCT MANAGER ==========

function renderProductManager() {
  const grid = document.getElementById('productManagerGrid');
  if (!grid) return;

  const search = (document.getElementById('productMgrSearch')?.value || '').toLowerCase();
  const filtered = state.products.filter(p =>
    p.name.toLowerCase().includes(search) ||
    (p.category || '').toLowerCase().includes(search)
  );

  if (filtered.length === 0) {
    grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:3rem;color:var(--text-muted)">
      <div style="font-size:3rem;margin-bottom:0.5rem">📦</div>
      <p>Tiada produk dijumpai</p>
      <button class="btn-gold" style="margin-top:1rem" onclick="showAddProductModal()">+ Tambah Produk Pertama</button>
    </div>`;
    return;
  }

  grid.innerHTML = filtered.map(prod => {
    const imgHtml = prod.imageData
      ? `<img src="${prod.imageData}" alt="${prod.name}" style="width:100%;height:100%;object-fit:cover;border-radius:10px;">`
      : `<span style="font-size:2.5rem">${prod.emoji || '📦'}</span>`;
    return `
      <div class="prod-mgr-card">
        <div class="prod-mgr-img" onclick="editProduct('${prod.id}')">
          ${imgHtml}
        </div>
        <div class="prod-mgr-info">
          <div class="prod-mgr-name">${prod.name}</div>
          <div class="prod-mgr-meta">${prod.pcs} pcs / bekas &nbsp;·&nbsp; <span style="color:var(--text-muted);font-size:0.78rem">${prod.category || '—'}</span></div>
          <div class="prod-mgr-price">${fmt(prod.price)}</div>
        </div>
        <div class="prod-mgr-actions">
          <button class="btn-ghost btn-xs" onclick="editProduct('${prod.id}')"><i data-lucide="edit-3" style="width:13px;height:13px"></i> Edit</button>
          <button class="btn-danger btn-xs" onclick="deleteProduct('${prod.id}')"><i data-lucide="trash-2" style="width:13px;height:13px"></i></button>
        </div>
      </div>`;
  }).join('');
  lucide.createIcons({ nodes: grid.querySelectorAll('[data-lucide]') });
}

function filterProductManager() { renderProductManager(); }

function showAddProductModal() {
  document.getElementById('prodModalTitle').textContent = 'Tambah Produk Baru';
  document.getElementById('prodEditId').value = '';
  document.getElementById('prodName').value = '';
  document.getElementById('prodPcs').value = '';
  document.getElementById('prodPrice').value = '';
  document.getElementById('prodCategory').value = '';
  document.getElementById('prodEmoji').value = '🟡';
  document.getElementById('prodImagePreview').src = '';
  document.getElementById('prodImagePreview').style.display = 'none';
  document.getElementById('prodImageData').value = '';
  showModal('productModal');
}

function editProduct(id) {
  const prod = state.products.find(p => p.id === id);
  if (!prod) return;
  document.getElementById('prodModalTitle').textContent = 'Edit Produk';
  document.getElementById('prodEditId').value = id;
  document.getElementById('prodName').value = prod.name;
  document.getElementById('prodPcs').value = prod.pcs;
  document.getElementById('prodPrice').value = prod.price;
  document.getElementById('prodCategory').value = prod.category || '';
  document.getElementById('prodEmoji').value = prod.emoji || '🟡';
  const preview = document.getElementById('prodImagePreview');
  if (prod.imageData) {
    preview.src = prod.imageData;
    preview.style.display = 'block';
    document.getElementById('prodImageData').value = prod.imageData;
  } else {
    preview.src = '';
    preview.style.display = 'none';
    document.getElementById('prodImageData').value = '';
  }
  showModal('productModal');
}

function handleProductImageUpload(input) {
  const file = input.files[0];
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) {
    showToast('Saiz gambar terlalu besar (max 2MB)', 'error');
    return;
  }
  const reader = new FileReader();
  reader.onload = (e) => {
    const dataUrl = e.target.result;
    // Compress/resize image
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const MAX = 400;
      let w = img.width, h = img.height;
      if (w > h) { if (w > MAX) { h = h * MAX / w; w = MAX; } }
      else { if (h > MAX) { w = w * MAX / h; h = MAX; } }
      canvas.width = w; canvas.height = h;
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      const compressed = canvas.toDataURL('image/jpeg', 0.75);
      document.getElementById('prodImageData').value = compressed;
      const preview = document.getElementById('prodImagePreview');
      preview.src = compressed;
      preview.style.display = 'block';
    };
    img.src = dataUrl;
  };
  reader.readAsDataURL(file);
}

function clearProductImage() {
  document.getElementById('prodImageData').value = '';
  document.getElementById('prodImagePreview').src = '';
  document.getElementById('prodImagePreview').style.display = 'none';
  document.getElementById('prodImageInput').value = '';
}

function saveProduct() {
  const name = document.getElementById('prodName').value.trim();
  const pcs = parseInt(document.getElementById('prodPcs').value) || 0;
  const price = parseFloat(document.getElementById('prodPrice').value) || 0;
  const category = document.getElementById('prodCategory').value.trim();
  const emoji = document.getElementById('prodEmoji').value.trim() || '📦';
  const imageData = document.getElementById('prodImageData').value;
  const editId = document.getElementById('prodEditId').value;

  if (!name) { showToast('Nama produk diperlukan', 'error'); return; }
  if (pcs <= 0) { showToast('Bilangan pcs tidak sah', 'error'); return; }
  if (price <= 0) { showToast('Harga tidak sah', 'error'); return; }

  if (editId) {
    const prod = state.products.find(p => p.id === editId);
    if (prod) {
      prod.name = name; prod.pcs = pcs; prod.price = price;
      prod.category = category; prod.emoji = emoji;
      if (imageData) prod.imageData = imageData;
      else delete prod.imageData;
      showToast('Produk berjaya dikemaskini', 'success');
    }
  } else {
    const newId = name.toLowerCase().replace(/\s+/g,'-') + '-' + pcs + '-' + Date.now();
    state.products.push({ id: newId, name, pcs, price, emoji, category, ...(imageData ? { imageData } : {}) });
    showToast('Produk berjaya ditambah', 'success');
  }

  saveAll();
  closeModal('productModal');
  renderProductManager();
  if (state.activePage === 'pos') renderProductGrid();
}

function deleteProduct(id) {
  const prod = state.products.find(p => p.id === id);
  if (!prod) return;
  if (!confirm(`Padam produk "${prod.name} (${prod.pcs}pcs)"?\nProduk tidak akan muncul di POS.`)) return;
  state.products = state.products.filter(p => p.id !== id);
  saveAll();
  renderProductManager();
  showToast('Produk berjaya dipadam', 'success');
}

// ========== MODAL HELPERS ==========

function showModal(id) {
  const el = document.getElementById(id);
  if (el) el.style.display = 'flex';
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.style.display = 'none';
}

// Close on backdrop click
document.addEventListener('click', (e) => {
  if (e.target.classList.contains('modal-overlay')) {
    e.target.style.display = 'none';
  }
});

// ========== TOAST ==========

function showToast(msg, type = 'success') {
  const container = document.getElementById('toastContainer');
  if (!container) return;
  
  const icons = { success: '✅', error: '❌', warning: '⚠️' };
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.innerHTML = `<span>${icons[type]||'ℹ️'}</span> ${msg}`;
  container.appendChild(toast);
  
  setTimeout(() => {
    toast.style.animation = 'toastOut 0.3s ease forwards';
    setTimeout(() => toast.remove(), 300);
  }, 3000);
}

// ========== UTILITIES ==========

function fmt(num) {
  return 'RM ' + (parseFloat(num) || 0).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function setText(id, val) {
  const el = document.getElementById(id);
  if (el) el.textContent = val;
}

function getValue(id) {
  const el = document.getElementById(id);
  return el ? el.value : '';
}

function setValue(id, val) {
  const el = document.getElementById(id);
  if (el) el.value = val || '';
}

// ========== INIT ==========

document.addEventListener('DOMContentLoaded', async () => {
  initData();
  lucide.createIcons();
  
  updateClock();
  setInterval(updateClock, 1000);
  
  await initCloud();
  updateUserDisplay();

  // Idle activity listeners — reset timer on any interaction
  ['click', 'keydown', 'touchstart', 'mousemove'].forEach(ev => {
    document.addEventListener(ev, resetIdleTimer, { passive: true });
  });

  // Migrate plaintext passwords jika ada (existing users)
  await migratePasswordsIfNeeded();

  if (needsFirstTimeSetup()) {
    // Fresh install — paksa setup password dulu
    showFirstTimeSetup();
  } else if (!state.settings.userRole) {
    showLoginScreen();
  } else {
    resetIdleTimer();
    navigateTo(state.settings.userRole === 'cashier' ? 'pos' : (state.activePage || 'pos'));
  }
  
  // Set default dates for reports (tarikh local Malaysia)
  const now = new Date();
  const fromEl = document.getElementById('reportFrom');
  const toEl = document.getElementById('reportTo');
  if (fromEl) fromEl.value = toLocalDateInput(new Date(now.getFullYear(), now.getMonth(), 1));
  if (toEl) toEl.value = toLocalDateInput(now);
  
  // Auto-refresh insights & alerts every 30 seconds
  setInterval(() => {
    if (state.activePage === 'dashboard') updateKPIs();
    if (typeof CloudSync !== 'undefined') CloudSync.updateStatusUI();
  }, 30000);
  
  console.log('🟡 Bahulu Asli Yong POS Lite — Siap!');
});