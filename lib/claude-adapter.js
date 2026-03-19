/**
 * Claude Adapter
 * Intercepts: POST /api/organizations/.../chat_conversations/.../completion on claude.ai
 * Body format: JSON { prompt: "text", ... }
 */

export function matchesClaude(url) {
  return /\/api\/organizations\/[^/]+\/chat_conversations\/[^/]+\/completion/.test(url)
    || /\/api\/append_message/.test(url)
    || /\/api\/organizations\/[^/]+\/chat/.test(url);
}

export function extractUserMessage(body) {
  try {
    const data = typeof body === "string" ? JSON.parse(body) : body;
    // Claude uses "prompt" field for user message
    if (data.prompt && typeof data.prompt === "string") {
      return data.prompt;
    }
    // Alternative: content field
    if (data.content && typeof data.content === "string") {
      return data.content;
    }
    // Alternative: nested message
    if (data.messages) {
      const userMsg = data.messages.find(
        (m) => m.role === "user" || m.role === "human"
      );
      return userMsg?.content || null;
    }
    return null;
  } catch {
    return null;
  }
}

export function injectProfile(body, profileText) {
  try {
    const data = typeof body === "string" ? JSON.parse(body) : body;

    // Try "prompt" field first (primary Claude.ai format)
    if (data.prompt && typeof data.prompt === "string") {
      if (data.prompt.includes("<user-knowledge-profile")) return body;
      data.prompt = profileText + "\n\n" + data.prompt;
      return JSON.stringify(data);
    }

    // Try "content" field
    if (data.content && typeof data.content === "string") {
      if (data.content.includes("<user-knowledge-profile")) return body;
      data.content = profileText + "\n\n" + data.content;
      return JSON.stringify(data);
    }

    // Try messages array
    if (data.messages) {
      const userMsg = data.messages.find(
        (m) => m.role === "user" || m.role === "human"
      );
      if (userMsg?.content && typeof userMsg.content === "string") {
        if (userMsg.content.includes("<user-knowledge-profile")) return body;
        userMsg.content = profileText + "\n\n" + userMsg.content;
        return JSON.stringify(data);
      }
    }

    return body;
  } catch {
    return body;
  }
}
