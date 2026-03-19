/**
 * Gemini Adapter
 * Intercepts: POST /_/BardChatUi/data/.../StreamGenerate or batchexecute
 * Body format: URL-encoded form data with f.req containing nested JSON
 */

export function matchesGemini(url) {
  return /\/_\/BardChatUi\/data\//.test(url) || /\/batchexecute/.test(url);
}

/**
 * Recursively search nested arrays for the first long string (likely user prompt).
 */
function findPromptString(obj, minLength = 10) {
  if (typeof obj === "string" && obj.length >= minLength) {
    return { value: obj, found: true };
  }
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      const result = findPromptString(obj[i], minLength);
      if (result.found) {
        return { ...result, path: [i, ...(result.path || [])] };
      }
    }
  }
  return { found: false };
}

/**
 * Set a value at a nested array path.
 */
function setAtPath(obj, path, value) {
  let current = obj;
  for (let i = 0; i < path.length - 1; i++) {
    current = current[path[i]];
  }
  current[path[path.length - 1]] = value;
}

function parseFormBody(body) {
  if (typeof body !== "string") return null;
  const params = new URLSearchParams(body);
  return params.get("f.req");
}

function rebuildFormBody(body, newFReq) {
  const params = new URLSearchParams(body);
  params.set("f.req", newFReq);
  return params.toString();
}

export function extractUserMessage(body) {
  try {
    const fReq = parseFormBody(body);
    if (!fReq) return null;
    const parsed = JSON.parse(fReq);
    const result = findPromptString(parsed);
    return result.found ? result.value : null;
  } catch {
    return null;
  }
}

export function injectProfile(body, profileText) {
  try {
    const fReq = parseFormBody(body);
    if (!fReq) return body;

    const parsed = JSON.parse(fReq);
    const result = findPromptString(parsed);
    if (!result.found || !result.path) return body;

    // Avoid double injection
    if (result.value.includes("<user-knowledge-profile")) return body;

    const newValue = profileText + "\n\n" + result.value;
    setAtPath(parsed, result.path, newValue);

    return rebuildFormBody(body, JSON.stringify(parsed));
  } catch {
    return body;
  }
}
