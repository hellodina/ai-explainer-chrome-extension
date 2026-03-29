const STORAGE_ENABLED = 'pageExtractorEnabled';
const STORAGE_API_KEY = 'openaiApiKey';
const STORAGE_SUMMARIES = 'savedSummaries';

let pendingSummaryRequestId = null;
let pendingSummaryDeliver = null;
let pendingSummaryTimeout = null;

function clearPendingSummaryDelivery() {
  if (pendingSummaryTimeout != null) {
    clearTimeout(pendingSummaryTimeout);
    pendingSummaryTimeout = null;
  }
  pendingSummaryRequestId = null;
  pendingSummaryDeliver = null;
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type !== 'SUMMARIZE_RESULT') return;
  if (!pendingSummaryRequestId || msg.requestId !== pendingSummaryRequestId) return;
  if (pendingSummaryTimeout != null) {
    clearTimeout(pendingSummaryTimeout);
    pendingSummaryTimeout = null;
  }
  const deliver = pendingSummaryDeliver;
  pendingSummaryRequestId = null;
  pendingSummaryDeliver = null;
  if (typeof deliver === 'function') deliver(msg);
});

function getPageText() {
  if (!document.body) return '';
  return document.body.innerText.replace(/\n{3,}/g, '\n\n').trim();
}

function makeSummaryId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function createUi() {
  const root = document.createElement('div');
  root.id = 'ws-ext-root';
  root.setAttribute('data-ws-ext', '');

  const fab = document.createElement('button');
  fab.type = 'button';
  fab.className = 'ws-ext-fab';
  fab.setAttribute('aria-label', 'Summarize page');
  fab.textContent = 'T';
  fab.title = 'Summarize page';

  const overlay = document.createElement('div');
  overlay.className = 'ws-ext-overlay';
  overlay.hidden = true;
  overlay.setAttribute('role', 'presentation');

  const dialog = document.createElement('div');
  dialog.className = 'ws-ext-dialog';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', 'Summary');

  const header = document.createElement('div');
  header.className = 'ws-ext-dialog-header';

  const title = document.createElement('span');
  title.className = 'ws-ext-dialog-title';
  title.textContent = 'Summary';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'ws-ext-close';
  closeBtn.setAttribute('aria-label', 'Close');
  closeBtn.textContent = '×';

  const main = document.createElement('div');
  main.className = 'ws-ext-dialog-main';

  const body = document.createElement('pre');
  body.className = 'ws-ext-dialog-body';

  const footer = document.createElement('div');
  footer.className = 'ws-ext-dialog-footer';
  footer.hidden = true;

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'ws-ext-action-btn ws-ext-action-save';
  saveBtn.textContent = 'Save';

  const shareBtn = document.createElement('button');
  shareBtn.type = 'button';
  shareBtn.className = 'ws-ext-action-btn ws-ext-action-share';
  shareBtn.textContent = 'Share';

  footer.append(saveBtn, shareBtn);
  main.append(body, footer);
  header.append(title, closeBtn);
  dialog.append(header, main);
  overlay.append(dialog);
  root.append(fab, overlay);

  let currentSummaryText = '';

  function resetSaveButton() {
    saveBtn.disabled = false;
    saveBtn.textContent = 'Save';
  }

  function setFooterVisible(show) {
    footer.hidden = !show;
  }

  function shareText(text) {
    const payload = {
      title: document.title,
      text,
    };
    if (typeof navigator.share === 'function') {
      navigator.share(payload).catch(() => copyShareFallback(text));
      return;
    }
    copyShareFallback(text);
  }

  function copyShareFallback(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        () => {
          shareBtn.textContent = 'Copied';
          window.setTimeout(() => {
            shareBtn.textContent = 'Share';
          }, 2000);
        },
        () => {
          shareBtn.textContent = 'Share';
        }
      );
      return;
    }
    shareBtn.textContent = 'Share';
  }

  saveBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!currentSummaryText) return;
    const entry = {
      id: makeSummaryId(),
      title: document.title || 'Untitled page',
      url: location.href,
      summary: currentSummaryText,
      createdAt: Date.now(),
    };
    chrome.storage.local.get([STORAGE_SUMMARIES], (r) => {
      if (chrome.runtime.lastError) return;
      const list = Array.isArray(r[STORAGE_SUMMARIES]) ? r[STORAGE_SUMMARIES] : [];
      list.unshift(entry);
      chrome.storage.local.set({ [STORAGE_SUMMARIES]: list }, () => {
        saveBtn.textContent = 'Saved';
        saveBtn.disabled = true;
      });
    });
  });

  shareBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!currentSummaryText) return;
    const text = `${document.title}\n${location.href}\n\n${currentSummaryText}`;
    shareText(text);
  });

  function onDocKeydown(e) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      closeModal();
    }
  }

  function openModal() {
    clearPendingSummaryDelivery();

    overlay.hidden = false;
    currentSummaryText = '';
    setFooterVisible(false);
    resetSaveButton();
    body.textContent = 'Summarizing…';
    closeBtn.focus();
    document.addEventListener('keydown', onDocKeydown, true);

    const text = getPageText();
    if (!text) {
      body.textContent = 'No text found on this page.';
      return;
    }

    const requestId =
      'rq_' + Date.now() + '_' + Math.random().toString(36).slice(2, 11);

    pendingSummaryRequestId = requestId;
    pendingSummaryDeliver = (msg) => {
      if (msg.error) {
        body.textContent = msg.error;
        return;
      }
      const summary = typeof msg.summary === 'string' ? msg.summary : '';
      if (!summary.trim()) {
        body.textContent = 'No summary returned.';
        return;
      }
      currentSummaryText = summary;
      body.textContent = summary;
      setFooterVisible(true);
      resetSaveButton();
    };

    pendingSummaryTimeout = setTimeout(() => {
      if (pendingSummaryRequestId !== requestId) return;
      clearPendingSummaryDelivery();
      body.textContent =
        'Request timed out. Reload the extension on chrome://extensions if this keeps happening.';
    }, 125000);

    try {
      chrome.runtime.sendMessage({ type: 'SUMMARIZE', text, requestId }, () => {
        void chrome.runtime.lastError;
      });
    } catch (e) {
      clearPendingSummaryDelivery();
      body.textContent = 'Error: ' + (e.message || 'Could not contact the extension.');
    }
  }

  function closeModal() {
    clearPendingSummaryDelivery();
    overlay.hidden = true;
    setFooterVisible(false);
    currentSummaryText = '';
    document.removeEventListener('keydown', onDocKeydown, true);
    fab.focus();
  }

  fab.addEventListener('click', (e) => {
    e.stopPropagation();
    openModal();
  });

  closeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    closeModal();
  });

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeModal();
  });

  footer.addEventListener('click', (e) => e.stopPropagation());

  document.documentElement.appendChild(root);
  root._wsExtCloseModal = closeModal;
  return root;
}

let rootEl = null;

function hasApiKey(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function shouldShowFab(r) {
  const enabled = r[STORAGE_ENABLED] !== false;
  return enabled && hasApiKey(r[STORAGE_API_KEY]);
}

function mount() {
  if (rootEl || document.getElementById('ws-ext-root')) return;
  rootEl = createUi();
}

function unmount() {
  if (rootEl) {
    if (typeof rootEl._wsExtCloseModal === 'function') {
      rootEl._wsExtCloseModal();
    }
    rootEl.remove();
    rootEl = null;
  }
}

function sync(show) {
  if (show) mount();
  else unmount();
}

function applyStorage(r) {
  if (chrome.runtime.lastError) return;
  sync(shouldShowFab(r));
}

chrome.storage.local.get([STORAGE_ENABLED, STORAGE_API_KEY], applyStorage);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (!changes[STORAGE_ENABLED] && !changes[STORAGE_API_KEY]) return;
  chrome.storage.local.get([STORAGE_ENABLED, STORAGE_API_KEY], applyStorage);
});
