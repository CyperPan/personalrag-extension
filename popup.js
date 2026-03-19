const $ = (id) => document.getElementById(id);

const PLATFORMS = [
  { name: "ChatGPT", origins: ["https://chatgpt.com", "https://chat.openai.com"] },
  { name: "Claude", origins: ["https://claude.ai"] },
  { name: "Gemini", origins: ["https://gemini.google.com"] },
];

async function loadState() {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ action: "getState" }, resolve);
  });
}

async function loadProfile() {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ action: "getProfile" }, resolve);
  });
}

async function refreshProfile() {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ action: "forceRefresh" }, resolve);
  });
}

async function saveState(data) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ action: "setState", data }, resolve);
  });
}

async function getActiveTabs() {
  const tabs = await chrome.tabs.query({});
  const active = new Set();
  for (const tab of tabs) {
    if (!tab.url) continue;
    for (const p of PLATFORMS) {
      if (p.origins.some((o) => tab.url.startsWith(o))) {
        active.add(p.name);
      }
    }
  }
  return active;
}

async function init() {
  const state = await loadState();
  const profile = await loadProfile();
  const activeTabs = await getActiveTabs();

  // Toggle
  $("enableToggle").checked = state.enabled;
  $("enableToggle").addEventListener("change", async (e) => {
    await saveState({ enabled: e.target.checked });
  });

  // Service status
  if (state.serviceReachable) {
    $("statusDot").className = "dot green";
    $("statusText").textContent = `Connected (${state.serviceUrl || "localhost:8000"})`;
  } else {
    $("statusDot").className = "dot red";
    $("statusText").textContent = "Disconnected — start personalRAG service";
  }

  // Platform badges
  const platformsEl = $("platforms");
  platformsEl.innerHTML = "";
  for (const p of PLATFORMS) {
    const badge = document.createElement("span");
    const isActive = activeTabs.has(p.name);
    badge.className = `platform-badge ${isActive ? "active" : "inactive"}`;
    badge.textContent = p.name;
    platformsEl.appendChild(badge);
  }

  // User ID
  $("userId").value = state.userId || "default";
  let userIdTimer;
  $("userId").addEventListener("input", (e) => {
    clearTimeout(userIdTimer);
    userIdTimer = setTimeout(() => saveState({ userId: e.target.value || "default" }), 500);
  });

  // Service URL
  $("serviceUrl").value = state.serviceUrl || "http://localhost:8000";
  let urlTimer;
  $("serviceUrl").addEventListener("input", (e) => {
    clearTimeout(urlTimer);
    urlTimer = setTimeout(() => saveState({ serviceUrl: e.target.value || "http://localhost:8000" }), 500);
  });

  // Profile preview
  const previewEl = $("profilePreview");
  if (profile?.profile) {
    previewEl.textContent = profile.profile;
    previewEl.className = "profile-preview";
  } else {
    previewEl.textContent = state.serviceReachable
      ? "No profile data yet. Start chatting to build your profile."
      : "Service not available. Run: uvicorn knowledge_mastery.api.server:app";
    previewEl.className = "profile-preview empty";
  }

  // Refresh button
  $("refreshBtn").addEventListener("click", async () => {
    $("refreshBtn").textContent = "...";
    const result = await refreshProfile();
    if (result?.profile) {
      previewEl.textContent = result.profile;
      previewEl.className = "profile-preview";
    } else {
      previewEl.textContent = "Failed to refresh. Check service.";
      previewEl.className = "profile-preview empty";
    }
    $("refreshBtn").textContent = "Refresh";
  });
}

init();
