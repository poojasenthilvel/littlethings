(() => {
  // In Electron, preload.js already exposes window.planner via IPC.
  if (window.planner) return;

  async function api(url, options = {}) {
    const res = await fetch(url, {
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      },
      ...options
    });
    if (res.status === 401) {
      window.location.href = '/login';
      throw new Error('Authentication required');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  window.planner = {
    list: type => api(`/api/entries?type=${encodeURIComponent(type)}`),
    all: () => api('/api/entries/all'),
    save: item => api('/api/entries', { method: 'POST', body: JSON.stringify(item) }),
    remove: async id => {
      const res = await api(`/api/entries/${Number(id)}`, { method: 'DELETE' });
      return Boolean(res.deleted);
    },
    getSetting: async key => {
      const res = await api(`/api/settings/${encodeURIComponent(key)}`);
      return res.value ?? null;
    },
    setSetting: async (key, value) => {
      await api(`/api/settings/${encodeURIComponent(key)}`, {
        method: 'PUT',
        body: JSON.stringify({ value })
      });
      return true;
    }
  };

  async function initUserMenu() {
    try {
      const { user } = await api('/api/auth/me');
      const menu = document.querySelector('#userMenu');
      const nameEl = document.querySelector('#userNamePill');
      const signoutBtn = document.querySelector('#signoutBtn');
      if (menu && nameEl && signoutBtn && user) {
        nameEl.textContent = user.name;
        nameEl.title = user.email;
        menu.classList.remove('hidden');
        signoutBtn.onclick = async () => {
          signoutBtn.disabled = true;
          await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
          window.location.href = '/login';
        };
      }
    } catch {
      // Redirect handled by api() on 401.
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initUserMenu);
  } else {
    initUserMenu();
  }
})();
