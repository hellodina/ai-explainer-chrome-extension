const OPENAI_CHAT_URL = 'https://api.openai.com/v1/chat/completions';
const MODEL = 'gpt-4o-mini';
const MAX_INPUT_CHARS = 60000;
const FETCH_TIMEOUT_MS = 120000;

function extractAssistantText(data) {
  const choice = data?.choices?.[0];
  if (!choice) {
    const err = data?.error?.message;
    if (err) throw new Error(err);
    throw new Error('No choices in API response');
  }

  const msg = choice.message;
  if (!msg) {
    throw new Error('Empty message in API response');
  }

  if (typeof msg.refusal === 'string' && msg.refusal.trim()) {
    return msg.refusal.trim();
  }

  const c = msg.content;
  if (typeof c === 'string') {
    return c;
  }
  if (Array.isArray(c)) {
    const parts = c
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part.text === 'string') return part.text;
        return '';
      })
      .join('');
    if (parts.trim()) return parts;
  }

  if (choice.finish_reason === 'content_filter') {
    throw new Error('Response was filtered.');
  }
  throw new Error('Could not read assistant text from API response.');
}

async function summarizeWithOpenAI(pageText, apiKey) {
  const clipped =
    pageText.length > MAX_INPUT_CHARS
      ? pageText.slice(0, MAX_INPUT_CHARS) + '\n\n[Truncated for length.]'
      : pageText;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(OPENAI_CHAT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + apiKey,
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          {
            role: 'system',
            content:
              'Summarize the following webpage text for the user. Be concise but cover the main ideas. Reply in plain text.',
          },
          { role: 'user', content: clipped },
        ],
      }),
      signal: controller.signal,
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data.error?.message || res.statusText || 'Request failed';
      throw new Error(msg);
    }
    return extractAssistantText(data);
  } catch (e) {
    if (e.name === 'AbortError') {
      throw new Error('Request timed out. Check your network and try again.');
    }
    throw e;
  } finally {
    clearTimeout(timeoutId);
  }
}

function sendResultToTab(tabId, payload) {
  return chrome.tabs.sendMessage(tabId, payload).catch(() => {});
}

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type !== 'SUMMARIZE') return;

  const tabId = sender.tab?.id;
  const requestId = message.requestId;
  if (tabId == null || typeof requestId !== 'string') {
    return;
  }

  (async () => {
    try {
      const { openaiApiKey } = await chrome.storage.local.get('openaiApiKey');
      const key = typeof openaiApiKey === 'string' ? openaiApiKey.trim() : '';
      if (!key) {
        await sendResultToTab(tabId, {
          type: 'SUMMARIZE_RESULT',
          requestId,
          error: 'Add your OpenAI API key in the extension popup.',
        });
        return;
      }
      const text = typeof message.text === 'string' ? message.text : '';
      if (!text.trim()) {
        await sendResultToTab(tabId, {
          type: 'SUMMARIZE_RESULT',
          requestId,
          error: 'No page text to summarize.',
        });
        return;
      }
      const summary = await summarizeWithOpenAI(text, key);
      await sendResultToTab(tabId, {
        type: 'SUMMARIZE_RESULT',
        requestId,
        summary,
      });
    } catch (e) {
      await sendResultToTab(tabId, {
        type: 'SUMMARIZE_RESULT',
        requestId,
        error: e.message || 'Summary failed',
      });
    }
  })();
});
