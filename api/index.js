import * as cheerio from "cheerio";

const BASE_MANIFEST = {
  id: "org.nirmal.animefillerchecker",
  version: "1.0.0",
  name: "Anime Filler Checker",
  description: "Shows Canon, Mixed, or Filler status & next canon episode in Stremio streams.",
  resources: ["stream"],
  types: ["series", "anime"],
  idPrefixes: ["tt", "kitsu"],
  behaviorHints: {
    configurable: true,
    configurationRequired: false
  },
  config: [
    {
      key: "mode",
      type: "select",
      title: "When should the filler badge appear?",
      options: ["all", "filler_only"],
      default: "all"
    }
  ]
};

const showCache = new Map();
const metaCache = new Map();

function slugify(title) {
  return title
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function parseConfigSegment(segment) {
  if (!segment || segment === "configure" || segment === "manifest.json") return {};
  try {
    const decoded = decodeURIComponent(segment);
    const parsed = JSON.parse(decoded);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

async function resolveAnimeInfo(id) {
  const parts = id.split(":");

  if (parts[0] === "kitsu") {
    const kitsuId = parts[1];
    const ep = parseInt(parts[2] || "1", 10);
    if (!metaCache.has(`kitsu:${kitsuId}`)) {
      const res = await fetch(`https://kitsu.io/api/edge/anime/${kitsuId}`);
      if (!res.ok) return null;
      const json = await res.json();
      const attr = json.data?.attributes;
      metaCache.set(`kitsu:${kitsuId}`, {
        title: attr?.canonicalTitle || attr?.titles?.en || attr?.titles?.en_jp
      });
    }
    return { title: metaCache.get(`kitsu:${kitsuId}`).title, episode: ep };
  }

  if (parts[0].startsWith("tt")) {
    const imdbId = parts[0];
    const season = parseInt(parts[1] || "1", 10);
    const ep = parseInt(parts[2] || "1", 10);

    if (!metaCache.has(imdbId)) {
      const res = await fetch(`https://v3-cinemeta.strem.io/meta/series/${imdbId}.json`);
      if (!res.ok) return null;
      const json = await res.json();
      const videos = (json.meta?.videos || [])
        .filter((v) => v.season > 0)
        .sort((a, b) => a.season - b.season || a.episode - b.episode);
      metaCache.set(imdbId, { name: json.meta?.name, videos });
    }

    const meta = metaCache.get(imdbId);
    const idx = meta.videos.findIndex((v) => v.season === season && v.episode === ep);
    const absoluteEp = idx !== -1 ? idx + 1 : ep;
    return { title: meta.name, episode: absoluteEp };
  }

  return null;
}

async function getFillerMap(title) {
  const slug = slugify(title);
  if (showCache.has(slug)) return showCache.get(slug);

  const url = `https://www.animefillerlist.com/shows/${slug}`;
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; StremioFillerAddon/1.0)" }
  });

  if (!res.ok) {
    showCache.set(slug, null);
    return null;
  }

  const html = await res.text();
  const $ = cheerio.load(html);
  const episodes = new Map();

  $("table.EpisodeList tbody tr").each((_, row) => {
    const epNum = parseInt($(row).find("td.Number").text().trim(), 10);
    const epTitle = $(row).find("td.Title").text().trim();
    const type = $(row).find("td.Type").text().trim();
    if (!isNaN(epNum) && type) {
      episodes.set(epNum, { epNum, epTitle, type });
    }
  });

  const result = episodes.size > 0 ? episodes : null;
  showCache.set(slug, result);
  return result;
}

function getNextCanon(episodesMap, currentEp) {
  for (let i = currentEp + 1; i <= currentEp + 150; i++) {
    const info = episodesMap.get(i);
    if (info && !info.type.toLowerCase().includes("filler")) {
      return i;
    }
  }
  return null;
}

async function buildStreams(id, config) {
  const mode = config?.mode || "all";
  const info = await resolveAnimeInfo(id);
  if (!info?.title) return [];

  const episodesMap = await getFillerMap(info.title);
  if (!episodesMap) return [];

  const epData = episodesMap.get(info.episode);
  if (!epData) return [];

  const typeLower = epData.type.toLowerCase();
  const isFiller = typeLower === "filler";
  const isMixed = typeLower.includes("mixed");
  const isAnimeCanon = typeLower.includes("anime");

  if (mode === "filler_only" && !isFiller && !isMixed) {
    return [];
  }

  let badge = "🟢 MANGA CANON";
  let advice = "Safe to watch — adapts the main story.";

  if (isFiller) {
    const nextCanon = getNextCanon(episodesMap, info.episode);
    badge = "🔴 FILLER EPISODE";
    advice = nextCanon
      ? `Safe to skip! Jump to Episode ${nextCanon} for next Canon.`
      : "Safe to skip — standalone filler.";
  } else if (isMixed) {
    badge = "🟡 MIXED CANON/FILLER";
    advice = "Watch — contains important canon scenes.";
  } else if (isAnimeCanon) {
    badge = "🔵 ANIME CANON";
    advice = "Anime-original storyline (canonical to the show).";
  }

  return [
    {
      name: `${badge}\nEp ${info.episode}`,
      title: `${epData.epTitle || info.title}\n${advice}`,
      externalUrl: `https://www.animefillerlist.com/shows/${slugify(info.title)}`
    }
  ];
}

function renderConfigureHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Anime Filler Checker — Configure</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0f1117; color: #f3f4f6; display: flex; justify-content: center; align-items: center; min-height: 100vh; margin: 0; }
    .card { background: #1a1d27; padding: 2rem; border-radius: 14px; max-width: 420px; width: 90%; box-shadow: 0 10px 30px rgba(0,0,0,0.4); }
    h1 { margin-top: 0; font-size: 1.4rem; }
    label { display: block; margin: 1rem 0 0.4rem; font-size: 0.9rem; color: #9ca3af; }
    select, button { width: 100%; padding: 0.75rem; border-radius: 8px; border: 1px solid #374151; font-size: 1rem; }
    select { background: #111827; color: #fff; }
    button { margin-top: 1.25rem; background: #7c3aed; color: #fff; border: none; font-weight: 600; cursor: pointer; }
    button:hover { background: #6d28d9; }
    .copy { background: #1f2937; margin-top: 0.6rem; font-size: 0.85rem; }
  </style>
</head>
<body>
  <div class="card">
    <h1>🎌 Anime Filler Checker</h1>
    <p style="color:#9ca3af;font-size:0.9rem;">Shows Canon / Filler status directly inside Stremio episode streams.</p>
    <label for="mode">Display Mode</label>
    <select id="mode">
      <option value="all">Show badge on ALL episodes (Canon + Filler)</option>
      <option value="filler_only">Show badge ONLY on Filler & Mixed episodes</option>
    </select>
    <button onclick="installAddon()">Install in Stremio</button>
    <button class="copy" onclick="copyManifest()">Copy Manifest URL</button>
  </div>
  <script>
    function getManifestUrl(protocol = "https://") {
      const mode = document.getElementById("mode").value;
      const cfg = encodeURIComponent(JSON.stringify({ mode }));
      return protocol + window.location.host + "/" + cfg + "/manifest.json";
    }
    function installAddon() {
      window.location.href = getManifestUrl("stremio://");
    }
    function copyManifest() {
      const url = getManifestUrl("https://");
      navigator.clipboard.writeText(url);
      alert("Copied:\\n" + url);
    }
  </script>
</body>
</html>`;
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "*");

  if (req.method === "OPTIONS") {
    res.status(200).end();
    return;
  }

  const host = req.headers.host || "anime-filler-checker-stremio-addon-omega.vercel.app";
  const protocol = req.headers["x-forwarded-proto"] || "https";
  const urlObj = new URL(req.url || "/", `${protocol}://${host}`);
  const segments = urlObj.pathname.split("/").filter(Boolean);

  // Root or /configure or /:config/configure
  if (
    segments.length === 0 ||
    (segments.length === 1 && segments[0] === "configure") ||
    (segments.length === 2 && segments[1] === "configure")
  ) {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.status(200).send(renderConfigureHtml());
    return;
  }

  // /manifest.json or /:config/manifest.json
  const lastSegment = segments[segments.length - 1];
  if (lastSegment === "manifest.json") {
    const config = segments.length >= 2 ? parseConfigSegment(segments[0]) : {};
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.status(200).json({ ...BASE_MANIFEST, config: BASE_MANIFEST.config, _activeConfig: config });
    return;
  }

  // /stream/:type/:id.json or /:config/stream/:type/:id.json
  const streamIdx = segments.indexOf("stream");
  if (streamIdx !== -1 && segments.length >= streamIdx + 3) {
    const config = streamIdx >= 1 ? parseConfigSegment(segments[0]) : {};
    const rawIdFile = segments.slice(streamIdx + 2).join("/");
    const id = decodeURIComponent(rawIdFile.replace(/\.json$/i, ""));

    try {
      const streams = await buildStreams(id, config);
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.status(200).json({ streams });
    } catch (err) {
      console.error("Stream handler error:", err);
      res.status(200).json({ streams: [] });
    }
    return;
  }

  res.status(404).json({ err: "not found" });
}
