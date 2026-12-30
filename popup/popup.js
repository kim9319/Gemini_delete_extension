(() => {
  'use strict';

  const STORAGE_KEYS = {
    enabled: 'gid_enabled',
    deletedCount: 'gid_deleted_count',
  };

  const toggle = document.getElementById('enabled-toggle');
  const statusBadge = document.getElementById('status-badge');
  const deletedCountEl = document.getElementById('deleted-count');
  const resetBtn = document.getElementById('reset-btn');

  function renderEnabled(enabled) {
    toggle.checked = enabled;
    statusBadge.textContent = enabled ? 'Active' : 'Paused';
    statusBadge.classList.toggle('paused', !enabled);
  }

  function renderCount(count) {
    deletedCountEl.textContent = String(Number(count) || 0);
  }

  async function init() {
    try {
      const data = await chrome.storage.local.get({
        [STORAGE_KEYS.enabled]: true,
        [STORAGE_KEYS.deletedCount]: 0,
      });
      renderEnabled(Boolean(data[STORAGE_KEYS.enabled]));
      renderCount(data[STORAGE_KEYS.deletedCount]);
    } catch (err) {
      console.error('Failed to read extension storage:', err);
    }

    toggle.addEventListener('change', async () => {
      const enabled = toggle.checked;
      renderEnabled(enabled);
      try {
        await chrome.storage.local.set({ [STORAGE_KEYS.enabled]: enabled });
      } catch (err) {
        console.error('Failed to save enabled state:', err);
      }
    });

    resetBtn.addEventListener('click', async () => {
      renderCount(0);
      try {
        await chrome.storage.local.set({ [STORAGE_KEYS.deletedCount]: 0 });
      } catch (err) {
        console.error('Failed to reset deleted counter:', err);
      }
    });

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      if (changes[STORAGE_KEYS.enabled]) {
        renderEnabled(Boolean(changes[STORAGE_KEYS.enabled].newValue));
      }
      if (changes[STORAGE_KEYS.deletedCount]) {
        renderCount(changes[STORAGE_KEYS.deletedCount].newValue);
      }
    });
  }

  void init();
})();
