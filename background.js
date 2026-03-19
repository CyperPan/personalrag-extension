/**
 * Background Service Worker
 * - Fetches profile from personalRAG service
 * - Caches profile in chrome.storage.session
 * - Broadcasts profile updates to all matched tabs
 * - Forwards observe calls
 */

const PRAG_URL = "http://localhost:8000";
const PROFILE_TTL_MS = 30_000; // 30 seconds cache
const MATCHED_ORIGINS = [
  "https://chatgpt.com",
  "https://chat.openai.com",
  "https://claude.ai",
  "https://gemini.google.com",
];

let profileCache = { text: null, timestamp: 0 };

// --------------- Profile fetching ---------------

async function getState() {
  const data = await chrome.storage.local.get({
    enabled: true,
    userId: "default",
    serviceUrl: PRAG_URL,
  });
  return data;
}

async function fetchProfile(forceRefresh = false) {
  const state = await getState();
  if (!state.enabled) return null;

  const now = Date.now();
  if (!forceRefresh && profileCache.text && now - profileCache.timestamp < PROFILE_TTL_MS) {
    return profileCache.text;
  }

  try {
    const url = `${state.serviceUrl}/v1/users/${encodeURIComponent(state.userId)}/export`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(3000) });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    profileCache = { text: data.profile_text, timestamp: now };

    // Persist to session storage for service worker restarts
    await chrome.storage.session.set({
      cachedProfile: profileCache.text,
      cachedProfileTime: profileCache.timestamp,
    });

    return profileCache.text;
  } catch (e) {
    console.warn("[PersonalRAG] Service unreachable:", e.message);
    // Try session cache on failure
    const session = await chrome.storage.session.get(["cachedProfile", "cachedProfileTime"]);
    if (session.cachedProfile) {
      profileCache = { text: session.cachedProfile, timestamp: session.cachedProfileTime };
      return profileCache.text;
    }
    return null;
  }
}

// --------------- Observe (fire-and-forget) ---------------

async function observeMessage(message) {
  const state = await getState();
  if (!state.enabled) return;

  try {
    await fetch(`${state.serviceUrl}/v1/observe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_id: state.userId, text: message }),
      signal: AbortSignal.timeout(3000),
    });

    // After observe, refresh profile and broadcast to all tabs
    const newProfile = await fetchProfile(true);
    if (newProfile) {
      broadcastProfile(newProfile);
    }
  } catch (e) {
    console.warn("[PersonalRAG] Observe failed:", e.message);
  }
}

// --------------- Cross-tab broadcast ---------------

async function broadcastProfile(profileText) {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (!tab.url) continue;
    const isMatched = MATCHED_ORIGINS.some((origin) => tab.url.startsWith(origin));
    if (isMatched) {
      chrome.tabs.sendMessage(tab.id, {
        type: "PERSONALRAG_PROFILE_PUSH",
        profile: profileText,
      }).catch(() => {}); // tab may not have content script
    }
  }
}

// --------------- Service health check ---------------

async function checkHealth() {
  const state = await getState();
  try {
    const resp = await fetch(`${state.serviceUrl}/docs`, {
      signal: AbortSignal.timeout(2000),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

// --------------- Message handler ---------------

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.action === "getProfile") {
    fetchProfile().then((profile) => {
      getState().then((state) => {
        sendResponse({ profile, enabled: state.enabled });
      });
    });
    return true; // async
  }

  if (msg.action === "observe") {
    observeMessage(msg.message);
    sendResponse({ ok: true });
    return false;
  }

  if (msg.action === "getState") {
    (async () => {
      const state = await getState();
      const healthy = await checkHealth();
      sendResponse({ ...state, serviceReachable: healthy });
    })();
    return true;
  }

  if (msg.action === "setState") {
    chrome.storage.local.set(msg.data).then(() => {
      // Invalidate cache on settings change
      profileCache = { text: null, timestamp: 0 };
      sendResponse({ ok: true });
    });
    return true;
  }

  if (msg.action === "forceRefresh") {
    fetchProfile(true).then((profile) => {
      if (profile) broadcastProfile(profile);
      sendResponse({ profile });
    });
    return true;
  }
});

// Restore cache from session on startup
chrome.storage.session.get(["cachedProfile", "cachedProfileTime"]).then((data) => {
  if (data.cachedProfile) {
    profileCache = { text: data.cachedProfile, timestamp: data.cachedProfileTime };
  }
});
