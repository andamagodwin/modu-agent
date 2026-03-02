const express = require("express");
const { createProxyMiddleware } = require("http-proxy-middleware");
const fs = require("fs");
const path = require("path");
const cors = require("cors");

const app = express();
const SESSIONS_DIR = "/opt/modu/sessions";

// Enable CORS for all routes
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
  credentials: false
}));

// Health check for the proxy itself
app.get("/health", (req, res) => {
  res.json({ ok: true, service: "modu-proxy" });
});

// List active sessions (for debugging)
app.get("/sessions", (req, res) => {
  const sessions = [];
  
  if (fs.existsSync(SESSIONS_DIR)) {
    const dirs = fs.readdirSync(SESSIONS_DIR);
    
    for (const sessionId of dirs) {
      const metadataFile = path.join(SESSIONS_DIR, sessionId, "metadata.json");
      if (fs.existsSync(metadataFile)) {
        try {
          const metadata = JSON.parse(fs.readFileSync(metadataFile, "utf-8"));
          sessions.push({
            sessionId: metadata.sessionId,
            port: metadata.port,
            startedAt: metadata.startedAt
          });
        } catch (err) {
          // Skip invalid metadata
        }
      }
    }
  }
  
  res.json({ sessions });
});

// Dynamic proxy middleware for session-based routing
// Routes /<session-id>/* to localhost:<session-port>/*
app.use("/:sessionId", (req, res, next) => {
  const sessionId = req.params.sessionId;
  const metadataFile = path.join(SESSIONS_DIR, sessionId, "metadata.json");
  
  // Check if session exists
  if (!fs.existsSync(metadataFile)) {
    return res.status(404).json({
      error: "Session not found",
      sessionId,
      message: "This session does not exist or has been stopped"
    });
  }
  
  let metadata;
  try {
    metadata = JSON.parse(fs.readFileSync(metadataFile, "utf-8"));
  } catch (err) {
    return res.status(500).json({
      error: "Invalid session metadata",
      sessionId
    });
  }
  
  const targetPort = metadata.port;
  
  // Create dynamic proxy for this session
  const proxy = createProxyMiddleware({
    target: `http://localhost:${targetPort}`,
    changeOrigin: true,
    pathRewrite: {
      [`^/${sessionId}`]: "", // Remove session ID from path
    },
    ws: true, // Enable WebSocket proxying
    logLevel: "warn",
    onError: (err, req, res) => {
      console.error(`[proxy] Error for ${sessionId}:`, err.message);
      res.status(502).json({
        error: "Failed to connect to session",
        sessionId,
        detail: err.message
      });
    },
    onProxyReq: (proxyReq, req, res) => {
      // Log requests for debugging
      console.log(`[proxy] ${req.method} /${sessionId}${req.url} -> localhost:${targetPort}`);
    }
  });
  
  proxy(req, res, next);
});

const PORT = process.env.PROXY_PORT || 8081;

const server = app.listen(PORT, "0.0.0.0", () => {
  console.log(`====================================`);
  console.log(`MODU Reverse Proxy running on :${PORT}`);
  console.log(`Routes: /<session-id>/* -> localhost:<session-port>/*`);
  console.log(`Health: http://localhost:${PORT}/health`);
  console.log(`====================================`);
});

// Enable WebSocket upgrade
server.on("upgrade", (req, socket, head) => {
  const sessionId = req.url.split("/")[1];
  const metadataFile = path.join(SESSIONS_DIR, sessionId, "metadata.json");
  
  if (!fs.existsSync(metadataFile)) {
    socket.destroy();
    return;
  }
  
  try {
    const metadata = JSON.parse(fs.readFileSync(metadataFile, "utf-8"));
    const targetPort = metadata.port;
    
    // Create WebSocket proxy
    const proxy = createProxyMiddleware({
      target: `http://localhost:${targetPort}`,
      ws: true,
      pathRewrite: {
        [`^/${sessionId}`]: "",
      }
    });
    
    proxy.upgrade(req, socket, head);
  } catch (err) {
    console.error(`[ws] Failed to proxy WebSocket for ${sessionId}:`, err.message);
    socket.destroy();
  }
});

// Graceful shutdown
process.on("SIGTERM", () => {
  console.log("SIGTERM received, shutting down gracefully...");
  server.close(() => {
    console.log("Server closed");
    process.exit(0);
  });
});

process.on("SIGINT", () => {
  console.log("SIGINT received, shutting down gracefully...");
  server.close(() => {
    console.log("Server closed");
    process.exit(0);
  });
});
