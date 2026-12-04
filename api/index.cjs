const path = require("node:path");

let cachedApp = null;
let loadError = null;

function getApp() {
  if (cachedApp) return cachedApp;
  if (loadError) throw loadError;
  try {
    const loaded = require(path.resolve(__dirname, "../artifacts/api-server/dist/app.cjs"));
    cachedApp = loaded.default || loaded;
    return cachedApp;
  } catch (err) {
    loadError = err;
    throw err;
  }
}

module.exports = function handler(req, res) {
  if (req.url && req.url.startsWith("/api/index")) {
    const url = new URL(req.url, "http://localhost");
    const subPath = url.searchParams.get("__path") || "";
    url.searchParams.delete("__path");
    const qs = url.searchParams.toString();
    req.url = `/api/${subPath}${qs ? `?${qs}` : ""}`;
  }

  try {
    const app = getApp();
    return app(req, res);
  } catch (err) {
    console.error("API startup failure:", err);
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        error: err instanceof Error ? err.message : "API failed to initialize",
      }),
    );
  }
};
