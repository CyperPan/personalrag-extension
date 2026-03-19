/**
 * Content Script (ISOLATED world)
 * Bridges injected.js (MAIN world) <-> background service worker
 * Also injects the MAIN world script.
 */

// --------------- Inject MAIN world script ---------------

const script = document.createElement("script");
script.src = chrome.runtime.getURL("injected.js");
script.onload = () => script.remove();
(document.head || document.documentElement).appendChild(script);

// --------------- Page -> Background ---------------

window.addEventListener("message", (event) => {
  if (event.source !== window) return;

  if (event.data?.type === "PERSONALRAG_GET_PROFILE") {
    chrome.runtime.sendMessage({ action: "getProfile" }, (resp) => {
      window.postMessage({
        type: "PERSONALRAG_PROFILE_RESPONSE",
        profile: resp?.profile || null,
        enabled: resp?.enabled ?? true,
      }, "*");
    });
  }

  if (event.data?.type === "PERSONALRAG_OBSERVE") {
    chrome.runtime.sendMessage({
      action: "observe",
      message: event.data.message,
    });
  }
});

// --------------- Background -> Page (cross-tab broadcast) ---------------

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === "PERSONALRAG_PROFILE_PUSH") {
    window.postMessage({
      type: "PERSONALRAG_PROFILE_PUSH",
      profile: msg.profile,
    }, "*");
  }
});
