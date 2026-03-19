/**
 * ChatGPT Adapter
 * Intercepts: POST /backend-api/conversation on chatgpt.com / chat.openai.com
 * Body format: JSON { messages: [{ content: { parts: ["text"] } }] }
 */

export function matchesChatGPT(url) {
  return /\/backend-api\/conversation\/?$/.test(url);
}

export function extractUserMessage(body) {
  try {
    const data = typeof body === "string" ? JSON.parse(body) : body;
    // Skip "continue" actions that have no new user message
    if (data.action === "continue") return null;
    const messages = data.messages;
    if (!messages || messages.length === 0) return null;
    const userMsg = messages.find((m) => m.author?.role === "user");
    if (!userMsg) return null;
    return userMsg.content?.parts?.[0] || null;
  } catch {
    return null;
  }
}

export function injectProfile(body, profileText) {
  try {
    const data = typeof body === "string" ? JSON.parse(body) : body;
    if (data.action === "continue") return body;
    const messages = data.messages;
    if (!messages || messages.length === 0) return body;

    const userMsg = messages.find((m) => m.author?.role === "user");
    if (!userMsg?.content?.parts?.[0]) return body;

    const original = userMsg.content.parts[0];
    // Avoid double injection
    if (original.includes("<user-knowledge-profile")) return body;
    userMsg.content.parts[0] = profileText + "\n\n" + original;

    return JSON.stringify(data);
  } catch {
    return body;
  }
}
