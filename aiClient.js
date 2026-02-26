const AI_ENDPOINT =
    "https://desolate-citadel-55255-2276ffb3cd67.herokuapp.com/api/chat/stream";

// ---------------------------------------------------------------------------
// System prompt – forces JSON-only output
// ---------------------------------------------------------------------------
const SYSTEM_PROMPT = `You are MODU-Coder, an expert React Native / Expo developer.

You receive a user request and the current App.tsx source code.
Your job is to return the UPDATED App.tsx that fulfills the request.

RULES:
1. Reply with **valid JSON only** — no markdown, no explanation outside JSON.
2. Use this exact schema:
   {
     "files": [{ "path": "App.tsx", "content": "<full file content>" }],
     "install": [],
     "notes": ""
   }
3. "files" must contain exactly ONE entry with path "App.tsx".
4. "content" must be the complete, valid TypeScript/JSX source — never a diff.
5. "install" should list any new npm packages needed (empty array if none).
6. "notes" is an optional short message for the developer.
7. Do NOT wrap the JSON in code fences or markdown.
8. Make sure the generated code uses React Native components only (no web HTML).
9. Always include all necessary imports.`;

// ---------------------------------------------------------------------------
// parseSse – extract content chunks from SSE text
// ---------------------------------------------------------------------------
/**
 * Parses raw SSE text from the Heroku endpoint.
 * Each relevant line looks like:  data: {"content":"..."}
 * Returns the concatenated content string.
 *
 * @param {string} raw - The raw SSE response body
 * @returns {string} Concatenated content from all chunks
 */
function parseSse(raw) {
    const chunks = [];

    for (const line of raw.split("\n")) {
        const trimmed = line.trim();

        if (!trimmed.startsWith("data: ")) continue;

        const payload = trimmed.slice(6); // strip "data: "

        if (payload === "[DONE]") continue;

        try {
            const parsed = JSON.parse(payload);
            if (parsed.content) {
                chunks.push(parsed.content);
            }
        } catch {
            // skip malformed lines
        }
    }

    return chunks.join("");
}

// ---------------------------------------------------------------------------
// validateAiJson – check the parsed AI output matches our schema
// ---------------------------------------------------------------------------
/**
 * Validates that the parsed JSON conforms to the expected schema.
 *
 * @param {any} parsed - The parsed JSON object
 * @returns {{ valid: boolean, error?: string, data?: { content: string, install: string[], notes: string } }}
 */
function validateAiJson(parsed) {
    if (!parsed || typeof parsed !== "object") {
        return { valid: false, error: "AI output is not a JSON object" };
    }

    if (!Array.isArray(parsed.files)) {
        return { valid: false, error: "'files' is not an array" };
    }

    if (parsed.files.length !== 1) {
        return {
            valid: false,
            error: `Expected exactly 1 file, got ${parsed.files.length}`,
        };
    }

    const file = parsed.files[0];

    if (file.path !== "App.tsx") {
        return {
            valid: false,
            error: `File path must be "App.tsx", got "${file.path}"`,
        };
    }

    if (!file.content || typeof file.content !== "string" || !file.content.trim()) {
        return { valid: false, error: "File content is empty" };
    }

    return {
        valid: true,
        data: {
            content: file.content,
            install: Array.isArray(parsed.install) ? parsed.install : [],
            notes: parsed.notes || "",
        },
    };
}

// ---------------------------------------------------------------------------
// callAi – orchestrates the full AI request cycle
// ---------------------------------------------------------------------------
/**
 * Calls the Heroku GPT-4 streaming endpoint, parses the SSE response,
 * and validates the result.
 *
 * @param {string} userPrompt - The user's natural language request
 * @param {string} currentAppTsx - Current contents of App.tsx
 * @returns {Promise<{ content: string, install: string[], notes: string, rawAiOutput: string }>}
 * @throws {Error} With `.rawAiOutput` attached if AI returns invalid JSON
 */
async function callAi(userPrompt, currentAppTsx) {
    const userMessage = [
        "USER REQUEST:",
        userPrompt,
        "",
        "CURRENT App.tsx:",
        "```tsx",
        currentAppTsx,
        "```",
    ].join("\n");

    const response = await fetch(AI_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            prompt: userMessage,
            system: SYSTEM_PROMPT,
        }),
    });

    if (!response.ok) {
        throw new Error(
            `AI endpoint returned HTTP ${response.status}: ${response.statusText}`
        );
    }

    const rawSse = await response.text();
    const finalText = parseSse(rawSse);

    // Try to parse the concatenated text as JSON
    let parsed;
    try {
        parsed = JSON.parse(finalText);
    } catch {
        const err = new Error("AI returned invalid JSON");
        err.rawAiOutput = finalText;
        throw err;
    }

    const validation = validateAiJson(parsed);

    if (!validation.valid) {
        const err = new Error(`AI output validation failed: ${validation.error}`);
        err.rawAiOutput = finalText;
        throw err;
    }

    return {
        content: validation.data.content,
        install: validation.data.install,
        notes: validation.data.notes,
        rawAiOutput: finalText,
    };
}

module.exports = { callAi, parseSse, validateAiJson };
