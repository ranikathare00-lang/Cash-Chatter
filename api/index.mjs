import app from "../artifacts/api-server/dist/app.mjs";

export default function handler(req, res) {
  if (req.url && req.url.startsWith("/api/index")) {
    const url = new URL(req.url, "http://localhost");
    const subPath = url.searchParams.get("__path") || "";
    url.searchParams.delete("__path");
    const qs = url.searchParams.toString();
    req.url = `/api/${subPath}${qs ? `?${qs}` : ""}`;
  }
  return app(req, res);
}
