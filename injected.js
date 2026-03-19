/**
 * Injected Script (MAIN world)
 * Monkey-patches fetch and XMLHttpRequest to intercept outgoing API calls.
 * Runs in the page's JavaScript context.
 */

(function () {
  "use strict";

  const PREFIX = "[PersonalRAG]";

  // ---- Adapters (inlined since ES modules can't be used in MAIN world) ----

  // ChatGPT
  function matchesChatGPT(url) {
    return /\/backend-api\/conversation\/?$/.test(url);
  }
  function extractChatGPT(data) {
    if (data.action === "continue") return null;
    const m = data.messages;
    if (!m || !m.length) return null;
    const u = m.find((x) => x.author?.role === "user");
    return u?.content?.parts?.[0] || null;
  }
  function injectChatGPT(data, profile) {
    if (data.action === "continue") return data;
    const m = data.messages;
    if (!m || !m.length) return data;
    const u = m.find((x) => x.author?.role === "user");
    if (!u?.content?.parts?.[0]) return data;
    if (u.content.parts[0].includes("<user-knowledge-profile")) return data;
    u.content.parts[0] = profile + "\n\n" + u.content.parts[0];
    return data;
  }

  // Claude
  function matchesClaude(url) {
    return (
      /\/api\/organizations\/[^/]+\/chat_conversations\/[^/]+\/completion/.test(url) ||
      /\/api\/append_message/.test(url) ||
      /\/api\/organizations\/[^/]+\/chat/.test(url)
    );
  }
  function extractClaude(data) {
    if (data.prompt && typeof data.prompt === "string") return data.prompt;
    if (data.content && typeof data.content === "string") return data.content;
    if (data.messages) {
      const u = data.messages.find((m) => m.role === "user" || m.role === "human");
      return u?.content || null;
    }
    return null;
  }
  function injectClaude(data, profile) {
    if (data.prompt && typeof data.prompt === "string") {
      if (data.prompt.includes("<user-knowledge-profile")) return data;
      data.prompt = profile + "\n\n" + data.prompt;
      return data;
    }
    if (data.content && typeof data.content === "string") {
      if (data.content.includes("<user-knowledge-profile")) return data;
      data.content = profile + "\n\n" + data.content;
      return data;
    }
    if (data.messages) {
      const u = data.messages.find((m) => m.role === "user" || m.role === "human");
      if (u?.content && typeof u.content === "string") {
        if (u.content.includes("<user-knowledge-profile")) return data;
        u.content = profile + "\n\n" + u.content;
      }
    }
    return data;
  }

  // Gemini
  function matchesGemini(url) {
    return /\/_\/BardChatUi\/data\//.test(url) || /\/batchexecute/.test(url);
  }
  function findPrompt(obj, minLen = 10) {
    if (typeof obj === "string" && obj.length >= minLen) {
      return { value: obj, found: true, path: [] };
    }
    if (Array.isArray(obj)) {
      for (let i = 0; i < obj.length; i++) {
        const r = findPrompt(obj[i], minLen);
        if (r.found) return { ...r, path: [i, ...r.path] };
      }
    }
    return { found: false };
  }
  function setAtPath(obj, path, val) {
    let cur = obj;
    for (let i = 0; i < path.length - 1; i++) cur = cur[path[i]];
    cur[path[path.length - 1]] = val;
  }

  // ---- State ----

  let cachedProfile = null;
  let enabled = true;
  let pendingResolvers = [];
  let stats = { intercepted: 0, injected: 0, observed: 0 };

  // ---- Profile communication ----

  function requestProfile() {
    return new Promise((resolve) => {
      pendingResolvers.push(resolve);
      window.postMessage({ type: "PERSONALRAG_GET_PROFILE" }, "*");
      // Timeout after 2s
      setTimeout(() => resolve(cachedProfile), 2000);
    });
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;

    if (event.data?.type === "PERSONALRAG_PROFILE_RESPONSE") {
      cachedProfile = event.data.profile;
      enabled = event.data.enabled ?? true;
      const resolvers = pendingResolvers.splice(0);
      resolvers.forEach((r) => r(cachedProfile));
    }

    if (event.data?.type === "PERSONALRAG_PROFILE_PUSH") {
      cachedProfile = event.data.profile;
      console.log(PREFIX, "Profile updated from another tab");
    }
  });

  // Pre-fetch profile on load
  requestProfile();

  // ---- Observe helper ----

  function observeText(text) {
    if (!text || typeof text !== "string" || text.length < 3) return;
    // Strip any injected profile before observing
    const clean = text.replace(/<user-knowledge-profile[\s\S]*?<\/user-knowledge-profile>\s*/g, "");
    if (clean.length < 3) return;
    stats.observed++;
    window.postMessage({ type: "PERSONALRAG_OBSERVE", message: clean }, "*");
  }

  // ---- Detect platform and process ----

  function detectPlatform(url) {
    if (matchesChatGPT(url)) return "chatgpt";
    if (matchesClaude(url)) return "claude";
    if (matchesGemini(url)) return "gemini";
    return null;
  }

  function processJsonBody(platform, bodyStr, profile) {
    const data = JSON.parse(bodyStr);
    let userMsg = null;
    let modified = data;

    switch (platform) {
      case "chatgpt":
        userMsg = extractChatGPT(data);
        modified = injectChatGPT(data, profile);
        break;
      case "claude":
        userMsg = extractClaude(data);
        modified = injectClaude(data, profile);
        break;
    }

    if (userMsg) observeText(userMsg);
    return JSON.stringify(modified);
  }

  function processGeminiBody(bodyStr, profile) {
    const params = new URLSearchParams(bodyStr);
    const fReq = params.get("f.req");
    if (!fReq) return bodyStr;

    const parsed = JSON.parse(fReq);
    const result = findPrompt(parsed);
    if (!result.found) return bodyStr;

    if (result.value) observeText(result.value);

    if (result.value.includes("<user-knowledge-profile")) return bodyStr;
    setAtPath(parsed, result.path, profile + "\n\n" + result.value);
    params.set("f.req", JSON.stringify(parsed));
    return params.toString();
  }

  // ---- Fetch hook ----

  const _originalFetch = window.fetch;

  window.fetch = async function (input, init) {
    const url = typeof input === "string" ? input : input?.url || "";
    const method = (init?.method || input?.method || "GET").toUpperCase();

    if (method !== "POST" || !enabled) {
      return _originalFetch.call(window, input, init);
    }

    const platform = detectPlatform(url);
    if (!platform) {
      return _originalFetch.call(window, input, init);
    }

    stats.intercepted++;

    // Get fresh profile if cache is empty
    let profile = cachedProfile;
    if (!profile) {
      profile = await requestProfile();
    }

    if (!profile) {
      console.log(PREFIX, `[${platform}] No profile available, passing through`);
      return _originalFetch.call(window, input, init);
    }

    try {
      let body = init?.body || "";
      if (typeof body !== "string") {
        // Handle FormData, Blob, etc.
        if (body instanceof Blob) {
          body = await body.text();
        } else if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
          body = new TextDecoder().decode(body);
        } else {
          // Can't process this body type
          return _originalFetch.call(window, input, init);
        }
      }

      let newBody;
      if (platform === "gemini") {
        newBody = processGeminiBody(body, profile);
      } else {
        newBody = processJsonBody(platform, body, profile);
      }

      stats.injected++;
      console.log(PREFIX, `[${platform}] Profile injected (total: ${stats.injected})`);

      const newInit = { ...init, body: newBody };
      return _originalFetch.call(window, input, newInit);
    } catch (e) {
      console.warn(PREFIX, `[${platform}] Injection error:`, e.message);
      return _originalFetch.call(window, input, init);
    }
  };

  // ---- XMLHttpRequest hook (fallback) ----

  const _XHR_open = XMLHttpRequest.prototype.open;
  const _XHR_send = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this._pragMethod = method;
    this._pragUrl = url;
    return _XHR_open.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (body) {
    const method = (this._pragMethod || "GET").toUpperCase();
    const url = this._pragUrl || "";
    const platform = detectPlatform(url);

    if (method !== "POST" || !platform || !enabled || !cachedProfile) {
      return _XHR_send.call(this, body);
    }

    try {
      let bodyStr = typeof body === "string" ? body : null;
      if (!bodyStr) return _XHR_send.call(this, body);

      let newBody;
      if (platform === "gemini") {
        newBody = processGeminiBody(bodyStr, cachedProfile);
      } else {
        newBody = processJsonBody(platform, bodyStr, cachedProfile);
      }

      stats.intercepted++;
      stats.injected++;
      console.log(PREFIX, `[${platform}] XHR profile injected`);
      return _XHR_send.call(this, newBody);
    } catch (e) {
      console.warn(PREFIX, `[${platform}] XHR injection error:`, e.message);
      return _XHR_send.call(this, body);
    }
  };

  // ---- Expose stats for popup debug ----
  window.__personalRAGStats = stats;

  console.log(PREFIX, "Injected and active on", window.location.hostname);
})();
