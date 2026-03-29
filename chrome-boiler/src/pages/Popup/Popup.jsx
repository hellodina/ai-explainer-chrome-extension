import React, { useCallback, useEffect, useState } from 'react';
import './Popup.css';

const STORAGE_ENABLED = 'pageExtractorEnabled';
const STORAGE_API_KEY = 'openaiApiKey';
const STORAGE_SUMMARIES = 'savedSummaries';

function formatSavedDate(ts) {
  try {
    return new Date(ts).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function buildShareText(item) {
  return `${item.title}\n${item.url}\n\n${item.summary}`;
}

const Popup = () => {
  const [enabled, setEnabled] = useState(true);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [hasSavedKey, setHasSavedKey] = useState(false);
  const [saveStatus, setSaveStatus] = useState('');
  const [summaries, setSummaries] = useState([]);
  const [shareFeedbackId, setShareFeedbackId] = useState(null);

  const loadSummaries = useCallback(() => {
    chrome.storage.local.get([STORAGE_SUMMARIES], (r) => {
      if (chrome.runtime.lastError) return;
      const list = r[STORAGE_SUMMARIES];
      setSummaries(Array.isArray(list) ? list : []);
    });
  }, []);

  useEffect(() => {
    try {
      chrome.storage.local.get([STORAGE_ENABLED, STORAGE_API_KEY], (r) => {
        if (chrome.runtime.lastError) return;
        setEnabled(r[STORAGE_ENABLED] !== false);
        setHasSavedKey(
          typeof r[STORAGE_API_KEY] === 'string' && r[STORAGE_API_KEY].trim().length > 0
        );
      });
      loadSummaries();
    } catch {
      /* keep defaults */
    }
  }, [loadSummaries]);

  useEffect(() => {
    const onStorage = (changes, area) => {
      if (area !== 'local' || !changes[STORAGE_SUMMARIES]) return;
      loadSummaries();
    };
    chrome.storage.onChanged.addListener(onStorage);
    return () => chrome.storage.onChanged.removeListener(onStorage);
  }, [loadSummaries]);

  const toggle = () => {
    const next = !enabled;
    setEnabled(next);
    try {
      chrome.storage.local.set({ [STORAGE_ENABLED]: next });
    } catch {
      /* ignore */
    }
  };

  const saveApiKey = () => {
    const trimmed = apiKeyInput.trim();
    if (!trimmed) {
      setSaveStatus('Enter a key or use Clear.');
      return;
    }
    setSaveStatus('');
    try {
      chrome.storage.local.set({ [STORAGE_API_KEY]: trimmed }, () => {
        if (chrome.runtime.lastError) {
          setSaveStatus(chrome.runtime.lastError.message);
          return;
        }
        setHasSavedKey(true);
        setApiKeyInput('');
        setSaveStatus('Saved.');
      });
    } catch (e) {
      setSaveStatus(e.message || 'Save failed');
    }
  };

  const clearApiKey = () => {
    setSaveStatus('');
    try {
      chrome.storage.local.remove(STORAGE_API_KEY, () => {
        if (chrome.runtime.lastError) {
          setSaveStatus(chrome.runtime.lastError.message);
          return;
        }
        setHasSavedKey(false);
        setApiKeyInput('');
        setSaveStatus('Key removed.');
      });
    } catch (e) {
      setSaveStatus(e.message || 'Clear failed');
    }
  };

  const deleteSummary = (id) => {
    chrome.storage.local.get([STORAGE_SUMMARIES], (r) => {
      if (chrome.runtime.lastError) return;
      const list = Array.isArray(r[STORAGE_SUMMARIES]) ? r[STORAGE_SUMMARIES] : [];
      chrome.storage.local.set({ [STORAGE_SUMMARIES]: list.filter((x) => x.id !== id) });
    });
  };

  const shareSummary = (item) => {
    const text = buildShareText(item);
    if (typeof navigator.share === 'function') {
      navigator
        .share({ title: item.title, text })
        .catch(() => copySummaryToClipboard(item.id, text));
      return;
    }
    copySummaryToClipboard(item.id, text);
  };

  const copySummaryToClipboard = (id, text) => {
    navigator.clipboard.writeText(text).then(
      () => {
        setShareFeedbackId(id);
        window.setTimeout(() => setShareFeedbackId(null), 2000);
      },
      () => {}
    );
  };

  return (
    <div className="popup-root">
      <section className="popup-section" aria-labelledby="saved-heading">
        <h2 id="saved-heading" className="popup-section-title">
          Saved summaries
        </h2>
        {summaries.length === 0 ? (
          <p className="popup-empty">None yet. Summarize a page and tap Save in the dialog.</p>
        ) : (
          <ul className="popup-summary-list">
            {summaries.map((item) => (
              <li key={item.id} className="popup-summary-card">
                <div className="popup-summary-head">
                  <span className="popup-summary-title">{item.title || 'Untitled'}</span>
                  <span className="popup-summary-meta">{formatSavedDate(item.createdAt)}</span>
                </div>
                <div className="popup-summary-url" title={item.url}>
                  {item.url}
                </div>
                <p className="popup-summary-preview">{item.summary}</p>
                <div className="popup-summary-actions">
                  <button
                    type="button"
                    className="popup-mini-btn popup-mini-share"
                    onClick={() => shareSummary(item)}
                  >
                    {shareFeedbackId === item.id ? 'Copied' : 'Share'}
                  </button>
                  <button
                    type="button"
                    className="popup-mini-btn popup-mini-delete"
                    onClick={() => deleteSummary(item.id)}
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <hr className="popup-divider" />

      <section className="popup-section" aria-labelledby="api-heading">
        <label id="api-heading" className="popup-field-label" htmlFor="openai-key">
          OpenAI API key
        </label>
        <input
          id="openai-key"
          className="popup-input"
          type="password"
          autoComplete="off"
          placeholder={hasSavedKey ? '•••••••• (saved)' : 'sk-…'}
          value={apiKeyInput}
          onChange={(e) => setApiKeyInput(e.target.value)}
        />
        <div className="popup-row">
          <button type="button" className="popup-btn popup-btn-primary" onClick={saveApiKey}>
            Save key
          </button>
          <button type="button" className="popup-btn popup-btn-secondary" onClick={clearApiKey}>
            Clear
          </button>
        </div>
        {saveStatus ? <p className="popup-status">{saveStatus}</p> : null}
      </section>

      <hr className="popup-divider" />

      <section className="popup-section" aria-labelledby="toggle-heading">
        <h2 id="toggle-heading" className="popup-section-title">
          Page button
        </h2>
        <button type="button" className="popup-toggle" onClick={toggle}>
          {enabled ? 'Disable page button' : 'Enable page button'}
        </button>
        <p className="popup-hint">
          The circle shows when your key is saved and this is enabled.
        </p>
      </section>
    </div>
  );
};

export default Popup;
