/* ============================================================
   BAHULU ASLI YONG — Supabase Cloud Sync
   ============================================================ */

'use strict';

const CloudSync = {
  client: null,
  connected: false,
  syncing: false,
  syncTimer: null,
  storeId: 'bahulu-asli-yong',

  async init(url, key, storeId) {
    if (!url || !key) return false;
    url = normalizeSupabaseUrl(url);
    if (typeof supabase === 'undefined') {
      console.warn('Supabase SDK tidak dimuatkan');
      return false;
    }
    try {
      this.client = supabase.createClient(url.trim(), key.trim());
      this.storeId = storeId || 'bahulu-asli-yong';
      const ok = await this.testConnection();
      this.connected = ok;
      this.updateStatusUI();
      return ok;
    } catch (e) {
      console.error('CloudSync init error:', e);
      this.connected = false;
      this.updateStatusUI();
      return false;
    }
  },

  async testConnection() {
    if (!this.client) return false;
    try {
      const { error } = await this.client.from('bay_store').select('store_id').limit(1);
      if (error) throw error;
      return true;
    } catch (e) {
      console.error('Supabase connection test failed:', e);
      return false;
    }
  },

  getPayload() {
    return {
      store_id: this.storeId,
      products: state.products,
      sales: state.sales,
      employees: state.employees,
      settings: state.settings,
      receipt_counter: state.receiptCounter,
      updated_at: new Date().toISOString(),
    };
  },

  applyPayload(data) {
    if (!data) return false;
    if (data.products) state.products = data.products;
    if (data.sales) state.sales = data.sales;
    if (data.employees) state.employees = data.employees;
    if (data.settings) {
      state.settings = { ...state.settings, ...data.settings };
    }
    if (data.receipt_counter) state.receiptCounter = data.receipt_counter;
    state.settings.lastSync = data.updated_at || new Date().toISOString();
    return true;
  },

  async pull() {
    if (!this.client || !this.connected) return { ok: false, reason: 'not_connected' };
    this.syncing = true;
    this.updateStatusUI();
    try {
      const { data, error } = await this.client
        .from('bay_store')
        .select('*')
        .eq('store_id', this.storeId)
        .maybeSingle();

      if (error) throw error;
      if (!data) return { ok: true, empty: true };

      const localSync = state.settings.lastSync;
      const localModified = state.settings.localModifiedAt;
      const cloudSync = data.updated_at;

      // Jangan timpa data local yang lebih baru (contoh: jualan baru belum sync)
      if (localModified && new Date(localModified) > new Date(cloudSync || 0)) {
        return { ok: true, skipped: true };
      }

      if (!localSync || new Date(cloudSync) >= new Date(localSync)) {
        this.applyPayload(data);
        saveToStorage('products', state.products);
        saveToStorage('sales', state.sales);
        saveToStorage('employees', state.employees);
        saveToStorage('settings', state.settings);
        saveToStorage('receiptCounter', state.receiptCounter);
      }
      return { ok: true, updated: true };
    } catch (e) {
      console.error('Cloud pull error:', e);
      return { ok: false, error: e.message };
    } finally {
      this.syncing = false;
      this.updateStatusUI();
    }
  },

  async push() {
    if (!this.client || !this.connected) return { ok: false, reason: 'not_connected' };
    this.syncing = true;
    this.updateStatusUI();
    try {
      const payload = this.getPayload();
      const { error } = await this.client.from('bay_store').upsert(payload, { onConflict: 'store_id' });
      if (error) throw error;
      state.settings.lastSync = payload.updated_at;
      saveToStorage('settings', state.settings);
      return { ok: true };
    } catch (e) {
      console.error('Cloud push error:', e);
      return { ok: false, error: e.message };
    } finally {
      this.syncing = false;
      this.updateStatusUI();
    }
  },

  async syncNow() {
    const localModified = state.settings.localModifiedAt;
    const lastSync = state.settings.lastSync;
    if (localModified && lastSync && new Date(localModified) > new Date(lastSync)) {
      const pushResult = await this.push();
      return pushResult.ok;
    }
    const pullResult = await this.pull();
    const pushResult = await this.push();
    return pullResult.ok && pushResult.ok;
  },

  schedulePush() {
    if (!state.settings.cloudEnabled || !this.connected) return;
    clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => this.push(), 2000);
  },

  updateStatusUI() {
    const el = document.getElementById('connectionStatus');
    if (!el) return;
    const dot = el.querySelector('.status-dot');
    const text = el.querySelector('.status-text');
    if (!dot || !text) return;

    if (this.syncing) {
      dot.className = 'status-dot syncing';
      text.textContent = 'Menyegerakkan...';
    } else if (this.connected && state.settings.cloudEnabled) {
      dot.className = 'status-dot online';
      const syncTime = state.settings.lastSync
        ? new Date(state.settings.lastSync).toLocaleString('ms-MY', { hour: '2-digit', minute: '2-digit' })
        : '';
      text.textContent = syncTime ? `Cloud Sync · ${syncTime}` : 'Cloud Sync Aktif';
    } else if (state.settings.cloudEnabled) {
      dot.className = 'status-dot offline';
      text.textContent = 'Cloud — Tidak Bersambung';
    } else {
      dot.className = 'status-dot offline';
      text.textContent = 'Offline Mode';
    }

    const syncEl = document.getElementById('lastSyncTime');
    if (syncEl) {
      syncEl.textContent = state.settings.lastSync
        ? new Date(state.settings.lastSync).toLocaleString('ms-MY')
        : 'Belum disegerakkan';
    }
  },

  disconnect() {
    this.client = null;
    this.connected = false;
    clearTimeout(this.syncTimer);
    this.updateStatusUI();
  },
};

function normalizeSupabaseUrl(url) {
  if (!url) return '';
  let u = url.trim().replace(/\/+$/, '');
  u = u.replace(/\/rest\/v1\/?$/i, '');
  return u;
}

async function connectSupabase() {
  const url = normalizeSupabaseUrl(getValue('supabaseUrl'));
  const key = getValue('supabaseKey')?.trim();
  const storeId = getValue('supabaseStoreId') || 'bahulu-asli-yong';

  if (!url || !key) {
    showToast('Sila isi Supabase URL dan Anon Key', 'error');
    return;
  }

  setValue('supabaseUrl', url);
  state.settings.supabaseUrl = url;
  state.settings.supabaseKey = key;
  state.settings.supabaseStoreId = storeId;
  state.settings.cloudEnabled = true;
  saveToStorage('settings', state.settings);

  showToast('Menyambung ke Supabase...', 'success');
  const ok = await CloudSync.init(url, key, storeId);
  if (!ok) {
    showToast('Gagal sambung. Semak URL/Key dan jalankan supabase-schema.sql', 'error');
    return;
  }

  const synced = await CloudSync.syncNow();
  if (synced) {
    showToast('Berjaya disambung & disegerakkan!', 'success');
    navigateTo(state.activePage);
  } else {
    showToast('Bersambung tapi sync gagal sebahagian', 'warning');
  }
  CloudSync.updateStatusUI();
}

async function manualSync() {
  if (!CloudSync.connected) {
    showToast('Cloud sync tidak aktif', 'error');
    return;
  }
  showToast('Menyegerakkan data...', 'success');
  const ok = await CloudSync.syncNow();
  showToast(ok ? 'Data berjaya disegerakkan' : 'Sync gagal — semak sambungan', ok ? 'success' : 'error');
  if (ok) navigateTo(state.activePage);
}

function toggleCloudSync() {
  const enabled = document.getElementById('cloudToggle')?.checked;
  const config = document.getElementById('cloudConfig');
  if (config) config.style.display = enabled ? 'block' : 'none';
  if (!enabled) {
    state.settings.cloudEnabled = false;
    CloudSync.disconnect();
    saveToStorage('settings', state.settings);
  }
}
