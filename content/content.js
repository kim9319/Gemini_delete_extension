(() => {
  'use strict';

  const STORAGE_KEYS = {
    enabled: 'gid_enabled',
    deletedCount: 'gid_deleted_count',
  };

  const TRASH_SVG = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"
         stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M3 6h18"/>
      <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/>
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
      <line x1="10" y1="11" x2="10" y2="17"/>
      <line x1="14" y1="11" x2="14" y2="17"/>
    </svg>
  `.trim();

  const SPINNER_SVG = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"
         stroke-linecap="round" aria-hidden="true">
      <path d="M21 12a9 9 0 1 1-6.219-8.56"/>
    </svg>
  `.trim();

  const CHECK_SVG = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2"
         stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <polyline points="20 6 9 17 4 12"/>
    </svg>
  `.trim();

  const DELETE_WORD_RE =
    /^(delete|remove|hapus|padam|删除|刪除|삭제|削除|supprimer|löschen|eliminar|excluir|elimina|usuń|sil|verwijder|видалити|удалить)\b/i;

  const CONFIRM_WORD_RE =
    /^(delete|confirm|yes|remove|hapus|padam|删除|刪除|확인|삭제|削除|supprimer|löschen|eliminar|excluir|elimina|ok)\b/i;

  let isEnabled = true;
  let isAutomating = false;
  let isBulkMode = false;
  let isBulkRunning = false;
  let cancelBulkRequested = false;
  let confirmPending = false;
  let confirmTimer = null;
  let scanScheduled = false;
  let toastTimer = null;

  // Stores selected rows by stable key (conversation href if available, otherwise element)
  const selectedKeys = new Set();
  const rowKeyMap = new WeakMap();
  let bulkBar = null;
  let barEls = null;

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function showToast(message) {
    let toast = document.querySelector('.gid-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.className = 'gid-toast';
      toast.setAttribute('role', 'status');
      toast.setAttribute('aria-live', 'polite');
      document.body.appendChild(toast);
    }

    toast.textContent = message;
    void toast.offsetWidth;
    toast.classList.add('gid-toast-visible');

    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.classList.remove('gid-toast-visible');
    }, 2800);
  }

  async function incrementDeletedCount(delta = 1) {
    try {
      const data = await chrome.storage.local.get({ [STORAGE_KEYS.deletedCount]: 0 });
      const next = (Number(data[STORAGE_KEYS.deletedCount]) || 0) + delta;
      await chrome.storage.local.set({ [STORAGE_KEYS.deletedCount]: next });
    } catch {
      // Ignore storage errors if extension context was invalidated on reload.
    }
  }

  function applyEnabledState(enabled) {
    isEnabled = enabled;
    document.body.classList.toggle('gid-disabled', !enabled);
    if (!enabled) {
      setBulkMode(false);
    }
  }

  function getSidebarRoot() {
    return (
      document.querySelector('bard-sidenav') ||
      document.querySelector('side-navigation-content') ||
      document.querySelector('conversations-list') ||
      document.querySelector('nav') ||
      document.body
    );
  }

  function findConversationRows() {
    const root = getSidebarRoot();
    const rows = new Set();

    const containers = root.querySelectorAll(
      'div.conversation-items-container, [data-test-id="conversation-item"]'
    );
    containers.forEach((el) => rows.add(el));

    const convLinks = root.querySelectorAll(
      '[data-test-id="conversation"], a[href*="/app/"]'
    );
    convLinks.forEach((el) => {
      const href = el.getAttribute('href') || '';
      if (el.tagName === 'A' && !/\/app\/[^/?#]+/.test(href)) {
        return;
      }
      const container =
        el.closest('div.conversation-items-container') ||
        el.closest('[data-test-id="conversation-item"]') ||
        el.closest('li') ||
        el.parentElement;

      if (container && container !== root && container !== document.body) {
        if (el.tagName === 'A' || el.getAttribute('data-test-id') === 'conversation') {
          rows.add(container);
        }
      }
    });

    // Deduplicate nested containers so one chat never gets two checkboxes/rows
    const list = Array.from(rows);
    return list.filter((el) => !list.some((other) => other !== el && other.contains(el)));
  }

  function getRowKey(row) {
    if (rowKeyMap.has(row)) return rowKeyMap.get(row);
    const link = row.querySelector('a[href*="/app/"]');
    const href = link?.getAttribute('href');
    const key = href && /\/app\/[^/?#]+/.test(href) ? href : row;
    rowKeyMap.set(row, key);
    return key;
  }

  function syncRowSelectionUI(row) {
    const key = getRowKey(row);
    const selected = selectedKeys.has(key);
    row.classList.toggle('gid-selected', selected);
    const checkbox = row.querySelector('.gid-select-checkbox');
    if (checkbox) {
      checkbox.setAttribute('aria-checked', String(selected));
    }
  }

  function syncAllSelectionUI() {
    const rows = findConversationRows();
    rows.forEach(syncRowSelectionUI);
    renderBulkBar();
  }

  function clearConfirmPending() {
    confirmPending = false;
    if (confirmTimer) {
      clearTimeout(confirmTimer);
      confirmTimer = null;
    }
  }

  function setBulkMode(enabled) {
    isBulkMode = enabled;
    document.body.classList.toggle('gid-bulk-mode', enabled);
    if (!enabled) {
      selectedKeys.clear();
      clearConfirmPending();
    }
    syncAllSelectionUI();
  }

  function toggleRowSelected(row) {
    if (isBulkRunning) return;
    const key = getRowKey(row);
    if (selectedKeys.has(key)) {
      selectedKeys.delete(key);
    } else {
      selectedKeys.add(key);
    }
    clearConfirmPending();
    syncAllSelectionUI();
  }

  function toggleSelectAll() {
    if (isBulkRunning) return;
    const rows = findConversationRows();
    if (rows.length === 0) return;

    if (!isBulkMode) {
      setBulkMode(true);
    }

    const allSelected = rows.every((row) => selectedKeys.has(getRowKey(row)));
    if (allSelected) {
      selectedKeys.clear();
    } else {
      rows.forEach((row) => selectedKeys.add(getRowKey(row)));
    }
    clearConfirmPending();
    syncAllSelectionUI();
  }

  function simulateHover(el) {
    if (!el) return;
    const opts = { bubbles: true, cancelable: true, view: window };
    el.dispatchEvent(new PointerEvent('pointerenter', opts));
    el.dispatchEvent(new PointerEvent('pointerover', opts));
    el.dispatchEvent(new MouseEvent('mouseenter', opts));
    el.dispatchEvent(new MouseEvent('mouseover', opts));
  }

  function findMenuButton(row) {
    if (!row) return null;

    const candidates = [
      row.querySelector('button[data-test-id="actions-menu-button"]'),
      row.querySelector('.conversation-actions-menu-button button'),
      row.querySelector('button[aria-label*="More options" i]'),
      row.querySelector('button[aria-label*="options" i]'),
      row.querySelector('button[aria-haspopup="menu"]'),
    ].filter(Boolean);

    if (candidates.length > 0) return candidates[0];

    const buttons = row.querySelectorAll('button:not(.gid-delete-btn):not(.gid-select-checkbox)');
    for (const btn of buttons) {
      const text = (btn.textContent || '').trim().toLowerCase();
      if (text === 'more_vert' || text === 'more_horiz') {
        return btn;
      }
      const matIcon = btn.querySelector('mat-icon, [fonticon]');
      const iconName = (matIcon?.getAttribute('fonticon') || matIcon?.textContent || '').trim().toLowerCase();
      if (iconName === 'more_vert' || iconName === 'more_horiz') {
        return btn;
      }
    }

    return null;
  }

  async function waitFor(fn, timeoutMs = 2500, intervalMs = 45) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const result = fn();
      if (result) return result;
      await sleep(intervalMs);
    }
    return null;
  }

  function findDeleteMenuItem() {
    const direct = document.querySelector(
      '[data-test-id="delete-button"], button[data-test-id="delete-conversation-button"]'
    );
    if (direct) return direct;

    const items = document.querySelectorAll(
      '[role="menuitem"], .mat-mdc-menu-item, .cdk-overlay-container button'
    );
    for (const item of items) {
      if (item.closest('mat-dialog-container, [role="dialog"], [role="alertdialog"]')) {
        continue;
      }
      const label = (item.getAttribute('aria-label') || '').trim();
      const text = (item.textContent || '').replace(/\s+/g, ' ').trim();
      const icon = item.querySelector('mat-icon, [fonticon]');
      const iconName = (icon?.getAttribute('fonticon') || icon?.textContent || '').trim().toLowerCase();

      if (
        iconName === 'delete' ||
        iconName === 'delete_outline' ||
        DELETE_WORD_RE.test(label) ||
        DELETE_WORD_RE.test(text)
      ) {
        return item;
      }
    }
    return null;
  }

  function findConfirmButton() {
    const direct = document.querySelector(
      'mat-dialog-container button[data-test-id="confirm-button"], [role="dialog"] button[data-test-id="confirm-button"], [role="alertdialog"] button[data-test-id="confirm-button"]'
    );
    if (direct) return direct;

    const dialogs = document.querySelectorAll(
      'mat-dialog-container, [role="dialog"], [role="alertdialog"]'
    );
    for (const dialog of dialogs) {
      const buttons = dialog.querySelectorAll('button');
      for (const btn of buttons) {
        const text = (btn.textContent || '').replace(/\s+/g, ' ').trim();
        const label = (btn.getAttribute('aria-label') || '').trim();
        if (/^(cancel|batal|取消|취소|キャンセル|annuler|abbrechen|cancelar|annulla)\b/i.test(text)) {
          continue;
        }
        if (CONFIRM_WORD_RE.test(text) || CONFIRM_WORD_RE.test(label)) {
          return btn;
        }
      }
    }
    return null;
  }

  function dismissOverlays() {
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true })
    );
  }

  async function automateDeleteRow(row) {
    const btn = row.querySelector('.gid-delete-btn');
    if (btn) {
      btn.classList.add('gid-deleting');
      btn.innerHTML = SPINNER_SVG;
      btn.setAttribute('aria-busy', 'true');
    }

    try {
      simulateHover(row);
      const innerConv = row.querySelector('[data-test-id="conversation"], a[href*="/app/"]');
      if (innerConv) simulateHover(innerConv);

      const menuBtn = await waitFor(() => findMenuButton(row), 1200, 40);
      if (!menuBtn) {
        throw new Error('Could not find the chat options (⋮) button.');
      }

      menuBtn.click();

      const deleteItem = await waitFor(findDeleteMenuItem, 2200, 40);
      if (!deleteItem) {
        throw new Error('Could not find the Delete option in the menu.');
      }
      deleteItem.click();

      const confirmBtn = await waitFor(findConfirmButton, 2200, 40);
      if (!confirmBtn) {
        throw new Error('Could not find the confirmation button.');
      }
      confirmBtn.click();

      await waitFor(() => !document.body.contains(row), 1800, 50);
      return true;
    } catch (err) {
      dismissOverlays();
      if (btn && document.body.contains(btn)) {
        btn.classList.remove('gid-deleting');
        btn.innerHTML = TRASH_SVG;
        btn.removeAttribute('aria-busy');
      }
      throw err;
    }
  }

  async function deleteSingleConversation(row) {
    if (isAutomating || isBulkRunning) return;
    isAutomating = true;
    document.body.classList.add('gid-stealth-menu');

    try {
      await automateDeleteRow(row);
      selectedKeys.delete(getRowKey(row));
      await incrementDeletedCount(1);
      renderBulkBar();
    } catch (err) {
      showToast(err?.message || 'Could not delete chat — try using the ⋮ menu.');
    } finally {
      await sleep(80);
      document.body.classList.remove('gid-stealth-menu');
      isAutomating = false;
    }
  }

  async function deleteSelectedConversations() {
    if (isAutomating || isBulkRunning) return;

    const targetRows = findConversationRows().filter((row) =>
      selectedKeys.has(getRowKey(row))
    );
    if (targetRows.length === 0) return;

    // One-click inline confirmation in the toolbar to avoid accidental bulk wipes
    if (!confirmPending) {
      confirmPending = true;
      renderBulkBar();
      confirmTimer = setTimeout(() => {
        confirmPending = false;
        renderBulkBar();
      }, 4000);
      return;
    }

    clearConfirmPending();
    isBulkRunning = true;
    isAutomating = true;
    cancelBulkRequested = false;
    document.body.classList.add('gid-stealth-menu');

    let deleted = 0;
    let failed = 0;
    const total = targetRows.length;

    renderBulkBar(`Deleting 0/${total}...`);

    try {
      for (let i = 0; i < targetRows.length; i += 1) {
        if (cancelBulkRequested) break;
        const row = targetRows[i];
        if (!document.body.contains(row)) {
          selectedKeys.delete(getRowKey(row));
          continue;
        }

        renderBulkBar(`Deleting ${i + 1}/${total}...`);
        try {
          await automateDeleteRow(row);
          selectedKeys.delete(getRowKey(row));
          deleted += 1;
          await incrementDeletedCount(1);
        } catch {
          failed += 1;
        }

        // Small gap so Angular finishes closing the previous overlay cleanly
        await sleep(160);
      }
    } finally {
      await sleep(100);
      document.body.classList.remove('gid-stealth-menu');
      isBulkRunning = false;
      isAutomating = false;
      const stopped = cancelBulkRequested;
      cancelBulkRequested = false;

      if (selectedKeys.size === 0) {
        setBulkMode(false);
      } else {
        syncAllSelectionUI();
      }

      if (stopped) {
        showToast(`Stopped. Deleted ${deleted} of ${total} chat${total === 1 ? '' : 's'}.`);
      } else if (failed > 0) {
        showToast(`Deleted ${deleted} chat${deleted === 1 ? '' : 's'} (${failed} failed).`);
      } else if (deleted > 0) {
        showToast(`Deleted ${deleted} chat${deleted === 1 ? '' : 's'}.`);
      }
    }
  }

  function renderBulkBar(progressText = '') {
    if (!barEls) return;

    const rows = findConversationRows();
    const validSelectedCount = rows.filter((row) =>
      selectedKeys.has(getRowKey(row))
    ).length;
    const allSelected = rows.length > 0 && validSelectedCount === rows.length;

    // Toggle between running view and idle view WITHOUT recreating DOM nodes
    // so clicks are never dropped by MutationObserver updates.
    barEls.status.hidden = !isBulkRunning;
    barEls.stopBtn.hidden = !isBulkRunning;
    barEls.modeBtn.hidden = isBulkRunning;
    barEls.divider.hidden = isBulkRunning;
    barEls.selectAllBtn.hidden = isBulkRunning;
    barEls.deleteBtn.hidden = isBulkRunning;

    if (isBulkRunning) {
      barEls.status.textContent = progressText || 'Deleting...';
      barEls.stopBtn.disabled = cancelBulkRequested;
      barEls.stopBtn.textContent = cancelBulkRequested ? 'Stopping...' : 'Stop';
      return;
    }

    barEls.modeBtn.classList.toggle('gid-bar-active', isBulkMode);
    barEls.modeBtn.textContent = isBulkMode ? 'Done' : 'Bulk Delete';
    barEls.modeBtn.title = isBulkMode
      ? 'Exit bulk selection mode'
      : 'Select multiple chats to delete';

    barEls.selectAllBtn.textContent = allSelected ? 'Clear All' : 'Select All';
    barEls.selectAllBtn.disabled = rows.length === 0;

    if (confirmPending) {
      barEls.deleteBtn.textContent = `Confirm (${validSelectedCount})`;
    } else if (validSelectedCount > 0) {
      barEls.deleteBtn.textContent = `Delete (${validSelectedCount})`;
    } else {
      barEls.deleteBtn.textContent = 'Delete Selected';
    }
    barEls.deleteBtn.disabled = validSelectedCount === 0;
  }

  function ensureBulkBar() {
    if (bulkBar && document.body.contains(bulkBar)) return;

    bulkBar = document.createElement('div');
    bulkBar.className = 'gid-bulk-bar';
    bulkBar.setAttribute('role', 'toolbar');
    bulkBar.setAttribute('aria-label', 'Gemini bulk delete controls');

    const dot = document.createElement('span');
    dot.className = 'gid-bulk-dot';

    const status = document.createElement('span');
    status.className = 'gid-bar-status';
    status.hidden = true;

    const stopBtn = document.createElement('button');
    stopBtn.type = 'button';
    stopBtn.className = 'gid-bar-btn gid-bar-stop';
    stopBtn.textContent = 'Stop';
    stopBtn.hidden = true;
    stopBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      cancelBulkRequested = true;
      renderBulkBar(status.textContent);
    });

    const modeBtn = document.createElement('button');
    modeBtn.type = 'button';
    modeBtn.className = 'gid-bar-btn';
    modeBtn.textContent = 'Bulk Delete';
    modeBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      setBulkMode(!isBulkMode);
    });

    const divider = document.createElement('span');
    divider.className = 'gid-bar-divider';

    const selectAllBtn = document.createElement('button');
    selectAllBtn.type = 'button';
    selectAllBtn.className = 'gid-bar-btn';
    selectAllBtn.textContent = 'Select All';
    selectAllBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      toggleSelectAll();
    });

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'gid-bar-btn gid-bar-danger';
    deleteBtn.textContent = 'Delete Selected';
    deleteBtn.disabled = true;
    deleteBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      void deleteSelectedConversations();
    });

    bulkBar.append(dot, status, stopBtn, modeBtn, divider, selectAllBtn, deleteBtn);
    document.body.appendChild(bulkBar);

    barEls = { status, stopBtn, modeBtn, divider, selectAllBtn, deleteBtn };
    renderBulkBar();
  }

  function attachControlsToRow(row) {
    if (!row) return;
    row.classList.add('gid-row');

    if (!row.querySelector('.gid-select-checkbox')) {
      const checkbox = document.createElement('button');
      checkbox.type = 'button';
      checkbox.className = 'gid-select-checkbox';
      checkbox.setAttribute('role', 'checkbox');
      checkbox.setAttribute('aria-checked', 'false');
      checkbox.setAttribute('aria-label', 'Select chat for bulk delete');
      checkbox.innerHTML = CHECK_SVG;

      checkbox.addEventListener(
        'click',
        (event) => {
          event.preventDefault();
          event.stopPropagation();
          event.stopImmediatePropagation();
          toggleRowSelected(row);
        },
        true
      );
      checkbox.addEventListener(
        'pointerdown',
        (event) => {
          event.stopPropagation();
        },
        true
      );

      row.appendChild(checkbox);
    }

    if (!row.querySelector('.gid-delete-btn')) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'gid-delete-btn';
      btn.title = 'Delete chat immediately';
      btn.setAttribute('aria-label', 'Delete chat immediately');
      btn.innerHTML = TRASH_SVG;

      btn.addEventListener(
        'click',
        (event) => {
          event.preventDefault();
          event.stopPropagation();
          event.stopImmediatePropagation();
          void deleteSingleConversation(row);
        },
        true
      );
      btn.addEventListener(
        'pointerdown',
        (event) => {
          event.stopPropagation();
        },
        true
      );

      row.appendChild(btn);
    }

    // In bulk mode, clicking anywhere on the row toggles selection instead of navigating
    if (!row.dataset.gidRowClickBound) {
      row.dataset.gidRowClickBound = '1';
      row.addEventListener(
        'click',
        (event) => {
          if (!isBulkMode || !isEnabled) return;
          if (event.target.closest('.gid-delete-btn') || event.target.closest('.gid-select-checkbox')) {
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          event.stopImmediatePropagation();
          toggleRowSelected(row);
        },
        true
      );
    }

    syncRowSelectionUI(row);
  }

  async function scanAndInject() {
    ensureBulkBar();
    const rows = findConversationRows();
    const pending = rows.filter(
      (row) => !row.querySelector('.gid-delete-btn') || !row.querySelector('.gid-select-checkbox')
    );

    if (pending.length > 0) {
      const BATCH = 20;
      for (let i = 0; i < pending.length; i += BATCH) {
        await new Promise((resolve) =>
          requestAnimationFrame(() => {
            pending.slice(i, i + BATCH).forEach(attachControlsToRow);
            resolve();
          })
        );
        if (globalThis.scheduler?.yield) {
          await scheduler.yield();
        }
      }
    }

    renderBulkBar();
  }

  function scheduleScan() {
    if (scanScheduled) return;
    scanScheduled = true;
    requestAnimationFrame(() => {
      scanScheduled = false;
      void scanAndInject();
    });
  }

  async function init() {
    try {
      const data = await chrome.storage.local.get({ [STORAGE_KEYS.enabled]: true });
      applyEnabledState(Boolean(data[STORAGE_KEYS.enabled]));
    } catch {
      applyEnabledState(true);
    }

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      if (changes[STORAGE_KEYS.enabled]) {
        applyEnabledState(Boolean(changes[STORAGE_KEYS.enabled].newValue));
      }
    });

    await scanAndInject();

    const observer = new MutationObserver((mutations) => {
      const relevant = mutations.some((m) => {
        const target = m.target;
        if (!(target instanceof Element)) return true;
        if (target.closest('.gid-bulk-bar, .gid-toast, .gid-delete-btn, .gid-select-checkbox')) {
          return false;
        }
        return true;
      });
      if (relevant) scheduleScan();
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
    });
  }

  void init();
})();
