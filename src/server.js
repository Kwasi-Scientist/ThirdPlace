import { social } from "./social.js";
import { community } from "./community.js";
import { randomUUID } from "node:crypto";
import http from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { formatPlaceResponse, validateVerifyPayload } from "./contracts.js";
import { seedDefaultPlaces } from "./seed_data.js";
import { reputation } from "./reputation.js";
import { migrate } from "./migrate.js";
import { jobs } from "./jobs.js";
import { createHash } from "node:crypto";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_PUBLIC_DIR = resolve(__dirname, "../public");

function socialHandle(store, req, now) {
  const digest = (value) => createHash("sha256").update(value).digest("hex");
  const cookie = "tp2_" + req.socket.localPort;
  const raw =
    req.headers.cookie
      ?.split("; ")
      .find((part) => part.startsWith(cookie + "="))
      ?.slice(cookie.length + 1) ?? "";
  if (!raw) return "";
  try {
    migrate(store.db);
    return (
      store.db
        .prepare("SELECT owner FROM sessions WHERE token=? AND expires>?")
        .get(digest(raw), now)?.owner ?? ""
    );
  } catch {
    return "";
  }
}

const MIME_TYPES = Object.freeze({
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
});

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
  });
  res.end(body);
}

async function readJsonBody(req, maxBytes = 65536, binary = false) {
  const chunks = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    totalBytes += chunk.length;
    if (totalBytes > maxBytes) {
      throw new Error("PAYLOAD_TOO_LARGE");
    }
    chunks.push(chunk);
  }

  if (binary) return Buffer.concat(chunks);
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

export function createAppServer({
  store,
  seedOnEmpty = true,
  nowFn = () => new Date(),
  publicDir = DEFAULT_PUBLIC_DIR,
  scheduleJobs = false,
  dbPath = "",
} = {}) {
  if (!store) {
    throw new Error("createAppServer requires a FreshnessStore instance");
  }

  if (seedOnEmpty && store.listPlaces().length === 0) {
    seedDefaultPlaces(store, nowFn());
  }

  const { decorate, submit } = community(store);
  const socialApi = social(store);
  const assets = new Map(
    [
      "leaflet/leaflet.js",
      "leaflet/leaflet.css",
      "leaflet.markercluster/MarkerCluster.css",
      "leaflet.markercluster/MarkerCluster.Default.css",
      "leaflet.markercluster/leaflet.markercluster.js",
    ].map((x) => [
      "/vendor/" + x,
      resolve(__dirname, "../node_modules", x.replace("/", "/dist/")),
    ]),
  );
  const staticRoutes = new Set([
    "/",
    "/index.html",
    "/app.js",
    "/discovery.js",
    "/styles.css",
    "/home.js",
    "/profile.js",
    "/checkin.js",
    "/collections.js",
    "/events.js",
    "/place.js",
    "/notifications.js",
    "/moderation.js",
  ]);

  const jobApi = jobs(store, { dbPath });
  const server = http.createServer(async (req, res) => {
    try {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https://tile.openstreetmap.org https://upload.wikimedia.org; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
      );
      if (req.method === "OPTIONS") {
        res.writeHead(204, {});
        res.end();
        return;
      }

      const url = new URL(req.url ?? "/", "http://localhost");
      const pathname = url.pathname;
      if (pathname.startsWith("/api/social/"))
        return await socialApi(req, res, url, readJsonBody, sendJson, +nowFn());
      if (req.method === "GET" && assets.has(pathname)) {
        const data = await readFile(assets.get(pathname));
        res.writeHead(200, { "Content-Type": MIME_TYPES[extname(pathname)] });
        return res.end(data);
      }
      const cookie = req.headers.cookie?.match(
        /(?:^|; )thirdplace=([a-f0-9-]{36})(?:;|$)/,
      )?.[1];
      const actor = cookie ?? randomUUID();
      if (!cookie)
        res.setHeader(
          "Set-Cookie",
          "thirdplace=" +
            actor +
            "; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000",
        );
      if (req.method === "POST" && pathname === "/api/community") {
        if (
          req.headers["x-thirdplace"] !== "1" ||
          req.headers["sec-fetch-site"] === "cross-site"
        )
          return sendJson(res, 403, { error: "Same site only" });
        let body;
        try {
          body = await readJsonBody(req);
        } catch {
          return sendJson(res, 400, { error: "Invalid body" });
        }
        return sendJson(res, ...submit(body, actor, nowFn()));
      }

      if (req.method === "GET" && pathname === "/api/health") {
        sendJson(res, 200, {
          status: "ok",
          placeCount: store.listPlaces().length,
        });
        return;
      }

      if (req.method === "GET" && pathname === "/api/places") {
        const region = url.searchParams.get("region") || null;
        const category = url.searchParams.get("category") || null;
        const wifiParam = url.searchParams.get("wifi");
        const wifi =
          wifiParam === "true" ? true : wifiParam === "false" ? false : null;
        const outlets = url.searchParams.get("outlets") || null;
        const laptopPolicy = url.searchParams.get("laptopPolicy") || null;
        const hideStale = url.searchParams.get("hideStale") === "true";
        const minConfParam = url.searchParams.get("minConfidence");
        const minConfidence =
          minConfParam !== null && minConfParam !== ""
            ? Number(minConfParam)
            : null;

        const bbox = url.searchParams.get("bbox")?.split(",").map(Number);
        if (
          bbox &&
          (bbox.length !== 4 ||
            !bbox.every(Number.isFinite) ||
            bbox[0] >= bbox[2] ||
            bbox[1] >= bbox[3])
        )
          return sendJson(res, 400, { error: "Invalid area" });
        const instant = nowFn();
        const places = store.queryPlacesWithClaims({
          bbox,
          region,
          category,
          wifi,
          outlets,
          laptopPolicy,
          hideStale,
          minConfidence,
          now: nowFn(),
        });

        const q = url.searchParams.get("q")?.toLowerCase().trim();
        const results = places
          .map((p) => decorate(p, instant))
          .filter(
            (p) =>
              !q ||
              [
                p.name,
                p.attributes.address?.value,
                p.profile.city,
                p.profile.neighborhood,
                p.profile.zip,
                p.region,
                p.category,
              ]
                .join(" ")
                .toLowerCase()
                .includes(q),
          );
        sendJson(res, 200, { places: results });
        return;
      }

      const placeDetailMatch = pathname.match(/^\/api\/places\/([^/]+)$/);
      if (req.method === "GET" && placeDetailMatch) {
        const placeId = decodeURIComponent(placeDetailMatch[1]);
        const place = store.getPlace(placeId);
        if (!place) {
          sendJson(res, 404, { error: "Place not found" });
          return;
        }
        const claims = store.getClaimsForPlace(placeId, nowFn());
        sendJson(res, 200, {
          place: decorate(formatPlaceResponse(place, claims), nowFn()),
        });
        return;
      }

      const placeVerifyMatch = pathname.match(
        /^\/api\/places\/([^/]+)\/verify$/,
      );
      if (req.method === "POST" && placeVerifyMatch) {
        const placeId = decodeURIComponent(placeVerifyMatch[1]);
        const place = store.getPlace(placeId);
        if (!place) {
          sendJson(res, 404, { error: "Place not found" });
          return;
        }

        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          if (err.message === "PAYLOAD_TOO_LARGE") {
            sendJson(res, 413, { error: "Payload too large" });
            return;
          }
          sendJson(res, 400, { error: "Invalid JSON request body" });
          return;
        }

        const validation = validateVerifyPayload(body);
        if (!validation.ok) {
          sendJson(res, 400, { error: validation.error });
          return;
        }

        const now = nowFn();
        const sessionHandle = socialHandle(store, req, +now);
        const { attributeKey, value } = validation.data;
        const actorId = sessionHandle || validation.data.actorId;

        if (
          store.hasRecentVerification({
            placeId,
            attributeKey,
            actorId,
            now,
          })
        ) {
          sendJson(res, 429, { error: "Already verified recently" });
          return;
        }

        const previous = store.getClaim(placeId, attributeKey);
        const claim = store.applySignal({
          placeId,
          attributeKey,
          value,
          sourceType: "user_micro_verify",
          actorId,
          observedAt: now,
        });
        if (sessionHandle) {
          migrate(store.db);
          const reputationApi = reputation(store.db);
          reputationApi.record(
            sessionHandle,
            "verify",
            `${placeId}:${attributeKey}:${now}`,
            +now,
          );
          reputationApi.confirmVerify(
            sessionHandle,
            placeId,
            attributeKey,
            value,
            +now,
          );
          if (
            previous &&
            JSON.stringify(previous.value) === JSON.stringify(value)
          )
            reputationApi.nudgeAgreement(placeId, attributeKey, sessionHandle);
        }
        const claims = store.getClaimsForPlace(placeId, now);

        sendJson(res, 200, {
          claim,
          place: decorate(formatPlaceResponse(place, claims), nowFn()),
        });
        return;
      }

      if (req.method === "GET" && pathname === "/api/reverification-queue") {
        const region = url.searchParams.get("region") || null;
        const limitParam = Number(url.searchParams.get("limit") ?? 50);
        const limit =
          Number.isFinite(limitParam) && limitParam > 0
            ? Math.min(200, Math.floor(limitParam))
            : 50;

        const queue = store.getReverificationQueue({
          now: nowFn(),
          region,
          limit,
        });
        sendJson(res, 200, { queue });
        return;
      }

      if (req.method === "GET" && staticRoutes.has(pathname)) {
        const relFile = pathname === "/" ? "index.html" : pathname.slice(1);
        const filePath = join(publicDir, relFile);
        const content = await readFile(filePath);
        const contentType =
          MIME_TYPES[extname(filePath)] ?? "application/octet-stream";
        res.writeHead(200, { "Content-Type": contentType });
        res.end(content);
        return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      sendJson(res, 500, { error: "Internal server error" });
    }
  });
  if (scheduleJobs) {
    migrate(store.db);
    jobApi.runSafe({ now: +nowFn(), scanDuplicates: false });
    const timer = setInterval(() => {
      jobApi.runSafe({ now: +nowFn(), scanDuplicates: false });
    }, 15 * 60 * 1000);
    timer.unref?.();
    server.on("close", () => clearInterval(timer));
  }
  return server;
}
