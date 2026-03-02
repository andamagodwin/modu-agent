const express = require("express");
const cors = require("cors");
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const { callAi } = require("./aiClient");

const app = express();

// Enhanced CORS configuration to allow MODU mobile app to fetch bundles
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
  credentials: false
}));

app.use(express.json());

const MODU_ROOT = "/opt/modu";
const SESSIONS_DIR = path.join(MODU_ROOT, "sessions");
const LOGS_DIR = path.join(MODU_ROOT, "logs");
const SCRIPTS_DIR = path.join(MODU_ROOT, "scripts");
const START_SCRIPT = path.join(SCRIPTS_DIR, "start-expo-dev-client.sh");

fs.mkdirSync(SESSIONS_DIR, { recursive: true });
fs.mkdirSync(LOGS_DIR, { recursive: true });

function safeSessionId(input) {
  // allow letters, numbers, dash only
  return String(input || "")
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "")
    .slice(0, 40);
}

function generateSessionId() {
  return `modu-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function extractMetadataFromOutput(text) {
  // Extract bundle and websocket URLs from script output
  const bundleMatch = text.match(/MODU_BUNDLE_URL=(.+)/);
  const websocketMatch = text.match(/MODU_WEBSOCKET_URL=(.+)/);
  const readyMatch = text.match(/MODU_METRO_READY=true/);
  
  return {
    bundleUrl: bundleMatch ? bundleMatch[1].trim() : null,
    websocketUrl: websocketMatch ? websocketMatch[1].trim() : null,
    ready: !!readyMatch
  };
}

function getSessionMetadata(sessionId) {
  const metadataFile = path.join(SESSIONS_DIR, sessionId, "metadata.json");
  if (fs.existsSync(metadataFile)) {
    try {
      return JSON.parse(fs.readFileSync(metadataFile, "utf-8"));
    } catch (err) {
      console.error(`[metadata] Failed to parse ${metadataFile}:`, err.message);
    }
  }
  return null;
}

// POST /sessions -> starts expo dev-client + returns bundle/websocket URLs
app.post("/sessions", (req, res) => {
  const requested = safeSessionId(req.body?.name);
  const sessionId = requested || generateSessionId();

  const sessionLog = path.join(LOGS_DIR, `${sessionId}.log`);
  const out = fs.createWriteStream(sessionLog, { flags: "a" });

  const child = spawn("bash", [START_SCRIPT, sessionId], {
    cwd: MODU_ROOT,
    env: process.env,
  });

  let responded = false;
  let buffer = "";

  const maybeRespond = () => {
    if (responded) return;

    // Strip ANSI escape codes (color codes)
    const clean = buffer.replace(/\x1b\[[0-9;]*m/g, "");
    const metadata = extractMetadataFromOutput(clean);

    if (metadata.ready && metadata.bundleUrl && metadata.websocketUrl) {
      responded = true;
      res.json({
        status: "running",
        sessionId,
        preview: {
          bundleUrl: metadata.bundleUrl,
          websocketUrl: metadata.websocketUrl
        },
        logFile: sessionLog
      });
    }
  };

  child.stdout.on("data", (data) => {
    const s = data.toString();
    buffer += s;
    out.write(s);
    maybeRespond();
  });

  child.stderr.on("data", (data) => {
    const s = data.toString();
    buffer += s;
    out.write(s);
    maybeRespond();
  });

  child.on("close", (code) => {
    out.write(`\n[process exited with code ${code}]\n`);
    out.end();

    if (!responded) {
      responded = true;
      res.status(500).json({
        error: "Failed to start session (Metro bundler not ready). Check logs.",
        sessionId,
        logFile: sessionLog,
      });
    }
  });
});

// GET /sessions/:id/logs -> last N lines
app.get("/sessions/:id/logs", (req, res) => {
  const sessionId = safeSessionId(req.params.id);
  const file = path.join(LOGS_DIR, `${sessionId}.log`);

  if (!fs.existsSync(file)) {
    return res.status(404).json({ error: "Log not found" });
  }

  const lines = Number(req.query.lines || 200);
  const content = fs.readFileSync(file, "utf-8");
  const tail = content.split("\n").slice(-lines).join("\n");
  res.type("text/plain").send(tail);
});

// POST /sessions/:id/prompt -> AI-powered App.tsx update
app.post("/sessions/:id/prompt", async (req, res) => {
  const sessionId = safeSessionId(req.params.id);
  const prompt = (req.body?.prompt || "").trim();

  if (!prompt) {
    return res.status(400).json({ error: "prompt is required" });
  }

  const appDir = path.join(SESSIONS_DIR, sessionId, "app");

  if (!fs.existsSync(appDir)) {
    return res.status(404).json({ error: "Session not found", sessionId });
  }

  const appTsxPath = path.join(appDir, "App.tsx");
  const aiOutputPath = path.join(LOGS_DIR, `${sessionId}.ai.txt`);

  // Read current App.tsx
  let currentContent = "";
  try {
    currentContent = fs.readFileSync(appTsxPath, "utf-8");
  } catch {
    // File may not exist yet on first prompt — that's OK
  }

  try {
    const result = await callAi(prompt, currentContent);

    // Always save raw AI output for debugging
    fs.writeFileSync(aiOutputPath, result.rawAiOutput, "utf-8");

    // Overwrite App.tsx with AI-generated content
    fs.writeFileSync(appTsxPath, result.content, "utf-8");

    res.json({
      success: true,
      sessionId,
      updatedFiles: ["App.tsx"],
      notes: result.notes,
    });
  } catch (err) {
    console.error(`[prompt] AI error for ${sessionId}:`, err.message);

    // Save raw output for debugging if available
    if (err.rawAiOutput) {
      fs.writeFileSync(aiOutputPath, err.rawAiOutput, "utf-8");
    }

    res.status(502).json({
      error: "AI failed to generate valid code",
      detail: err.message,
      sessionId,
      aiOutputSaved: !!err.rawAiOutput,
    });
  }
});

// GET /sessions/:id/ai-output -> last raw AI output (debugging)
app.get("/sessions/:id/ai-output", (req, res) => {
  const sessionId = safeSessionId(req.params.id);
  const file = path.join(LOGS_DIR, `${sessionId}.ai.txt`);

  if (!fs.existsSync(file)) {
    return res.status(404).json({ error: "No AI output found", sessionId });
  }

  const content = fs.readFileSync(file, "utf-8");
  res.type("text/plain").send(content);
});

// GET /sessions/:id/preview-status -> check if Metro bundler is ready
app.get("/sessions/:id/preview-status", (req, res) => {
  const sessionId = safeSessionId(req.params.id);
  const metadata = getSessionMetadata(sessionId);
  
  if (!metadata) {
    return res.status(404).json({
      error: "Session not found or metadata unavailable",
      sessionId,
      ready: false
    });
  }
  
  // Check if the expo process is still running
  const expoPid = metadata.expoPid;
  let isRunning = false;
  
  if (expoPid) {
    try {
      process.kill(expoPid, 0); // Signal 0 checks if process exists
      isRunning = true;
    } catch (err) {
      isRunning = false;
    }
  }
  
  res.json({
    sessionId,
    ready: isRunning,
    status: isRunning ? "running" : "stopped",
    preview: {
      bundleUrl: metadata.bundleUrl,
      websocketUrl: metadata.websocketUrl
    },
    port: metadata.port,
    startedAt: metadata.startedAt
  });
});

// DELETE /sessions/:id -> stop a running Expo session
app.delete("/sessions/:id", (req, res) => {
  const sessionId = safeSessionId(req.params.id);
  const sessionDir = path.join(SESSIONS_DIR, sessionId);
  const stopScript = path.join(MODU_ROOT, "stop-expo-session.sh");

  if (!fs.existsSync(sessionDir)) {
    return res.status(404).json({ error: "Session not found", sessionId });
  }

  const child = spawn("bash", [stopScript, sessionId], {
    cwd: MODU_ROOT,
    env: process.env,
  });

  let output = "";

  child.stdout.on("data", (data) => {
    output += data.toString();
  });

  child.stderr.on("data", (data) => {
    output += data.toString();
  });

  child.on("close", (code) => {
    if (code === 0) {
      res.json({ success: true, sessionId, message: "Session stopped" });
    } else {
      res.status(500).json({
        error: "Failed to stop session",
        sessionId,
        detail: output.trim(),
      });
    }
  });
});

// Simple health check
app.get("/health", (_req, res) => res.json({ ok: true }));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`MODU agent API running on :${PORT}`);
});
