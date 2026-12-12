import * as cheerio from "cheerio";

const BASE_MANIFEST = {
  id: "org.nirmal.animefillerchecker",
  version: "1.1.0",
  name: "Anime Filler Checker",
  description: "Shows Canon, Mixed, or Filler badges on episode banners, episode lists, and streams.",
  resources: ["catalog", "meta", "stream"],
  types: ["series", "anime"],
  idPrefixes: ["afc:", "tt", "kitsu"],
  catalogs: [
    {
      type: "series",
      id: "afc-popular",
      name: "Anime Filler Guide",
      extra: [{ name: "search", isRequired: false }]
    }
  ],
  behaviorHints: {
    configurable: true,
    configurationRequired: false
  },
  config: [
    {
      key: "mode",
      type: "select",
      title: "When should the stream filler badge appear?",
      options: ["all", "filler_only"],
      default: "all"
    }
  ]
};

// Popular anime with IMDb IDs + AnimeFillerList slugs for the home catalog & search
const FEATURED_ANIME = [
  { slug: "naruto", imdb: "tt0409591", title: "Naruto" },
  { slug: "naruto-shippuden", imdb: "tt0988824", title: "Naruto Shippuden" },
  { slug: "one-piece", imdb: "tt0388629", title: "One Piece" },
  { slug: "bleach", imdb: "tt0434665", title: "Bleach" },
  { slug: "bleach-thousand-year-blood-war", imdb: "tt14986406", title: "Bleach: Thousand-Year Blood War" },
  { slug: "attack-on-titan", imdb: "tt2560140", title: "Attack on Titan" },
  { slug: "demon-slayer", imdb: "tt9335498", title: "Demon Slayer" },
  { slug: "jujutsu-kaisen", imdb: "tt12343534", title: "Jujutsu Kaisen" },
  { slug: "my-hero-academia", imdb: "tt5626028", title: "My Hero Academia" },
  { slug: "dragon-ball-z", imdb: "tt0214341", title: "Dragon Ball Z" },
  { slug: "dragon-ball-super", imdb: "tt4644488", title: "Dragon Ball Super" },
  { slug: "hunter-x-hunter", imdb: "tt2098220", title: "Hunter x Hunter" },
  { slug: "black-clover", imdb: "tt7441658", title: "Black Clover" },
  { slug: "boruto-naruto-next-generations", imdb: "tt6342474", title: "Boruto: Naruto Next Generations" },
  { slug: "fairy-tail", imdb: "tt1528406", title: "Fairy Tail" },
  { slug: "fullmetal-alchemist-brotherhood", imdb: "tt1355642", title: "Fullmetal Alchemist: Brotherhood" },
  { slug: "death-note", imdb: "tt0877057", title: "Death Note" },
  { slug: "chainsaw-man", imdb: "tt13616990", title: "Chainsaw Man" },
  { slug: "tokyo-ghoul", imdb: "tt3741634", title: "Tokyo Ghoul" },
  { slug: "sword-art-online", imdb: "tt2250192", title: "Sword Art Online" }
];

const SLUG_ALIASES = {
  "demon-slayer-kimetsu-no-yaiba": "demon-slayer",
  "shingeki-no-kyojin": "attack-on-titan",
  "boku-no-hero-academia": "my-hero-academia",
  "naruto-shippuuden": "naruto-shippuden",
  "hunter-x-hunter-2011": "hunter-x-hunter"
};

const showCache = new Map();
const metaCache = new Map();

function slugify(title) {
  const base = title
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return SLUG_ALIASES[base] || base;
}

function parseConfigSegment(segment) {
  if (!segment || ["configure", "manifest.json", "catalog", "meta", "stream"].includes(segment)) return {};
  try {
    const decoded = decodeURIComponent(segment);
    const parsed = JSON.parse(decoded);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

async function getCinemeta(imdbId) {
  if (metaCache.has(imdbId)) return metaCache.get(imdbId);
  const res = await fetch(`https://v3-cinemeta.strem.io/meta/series/${imdbId}.json`);
  if (!res.ok) return null;
  const json = await res.json();
  if (!json.meta) return null;
  metaCache.set(imdbId, json.meta);
  return json.meta;
}

async function resolveAnimeInfo(id) {
  const parts = id.split(":");

  // Handle our custom catalog ID format: afc:<slug>:<season>:<episode>
  if (parts[0] === "afc") {
    const slug = parts[1];
    const season = parseInt(parts[2] || "1", 10);
    const ep = parseInt(parts[3] || "1", 10);
    const entry = FEATURED_ANIME.find((a) => a.slug === slug);
    if (entry?.imdb) {
      const meta = await getCinemeta(entry.imdb);
      const videos = (meta?.videos || [])
        .filter((v) => v.season > 0)
        .sort((a, b) => a.season - b.season || a.episode - b.episode);
      const idx = videos.findIndex((v) => v.season === season && v.episode === ep);
      return { title: entry.title, slug, episode: idx !== -1 ? idx + 1 : ep };
    }
    return { title: slug.replace(/-/g, " "), slug, episode: ep };
  }

  if (parts[0] === "kitsu") {
    const kitsuId = parts[1];
    const ep = parseInt(parts[2] || "1", 10);
    if (!metaCache.has(`kitsu:${kitsuId}`)) {
      const res = await fetch(`https://kitsu.io/api/edge/anime/${kitsuId}`);
      if (!res.ok) return null;
      const json = await res.json();
      const attr = json.data?.attributes;
      metaCache.set(`kitsu:${kitsuId}`, {
        title: attr?.titles?.en || attr?.canonicalTitle || attr?.titles?.en_jp
      });
    }
    const title = metaCache.get(`kitsu:${kitsuId}`).title;
    return { title, slug: slugify(title), episode: ep };
  }

  if (parts[0].startsWith("tt")) {
    const imdbId = parts[0];
    const season = parseInt(parts[1] || "1", 10);
    const ep = parseInt(parts[2] || "1", 10);
    const meta = await getCinemeta(imdbId);
    if (!meta) return null;

    const videos = (meta.videos || [])
      .filter((v) => v.season > 0)
      .sort((a, b) => a.season - b.season || a.episode - b.episode);
    const idx = videos.findIndex((v) => v.season === season && v.episode === ep);
    const absoluteEp = idx !== -1 ? idx + 1 : ep;
    return { title: meta.name, slug: slugify(meta.name), episode: absoluteEp };
  }

  return null;
}

async function getFillerMap(slug) {
  if (showCache.has(slug)) return showCache.get(slug);

  const url = `https://www.animefillerlist.com/shows/${slug}`;
  const res = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
    }
  });

  if (!res.ok) return null;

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

  if (episodes.size > 0) {
    showCache.set(slug, episodes);
    return episodes;
  }
  return null;
}

function getTagForType(type) {
  const t = type.toLowerCase();
  if (t === "filler") return "🔴 [FILLER]";
  if (t.includes("mixed")) return "🟡 [MIXED]";
  if (t.includes("anime")) return "🔵 [ANIME CANON]";
  return "🟢 [CANON]";
}

function getNextCanon(episodesMap, currentEp) {
  for (let i = currentEp + 1; i <= currentEp + 150; i++) {
    const info = episodesMap.get(i);
    if (info && !info.type.toLowerCase().includes("filler")) return i;
  }
  return null;
}

// Build Catalog items with posters from Cinemeta
async function buildCatalog(searchQuery) {
  const q = (searchQuery || "").toLowerCase().trim();
  let list = FEATURED_ANIME;

  if (q) {
    list = FEATURED_ANIME.filter((a) => a.title.toLowerCase().includes(q) || a.slug.includes(slugify(q)));
    if (list.length === 0) {
      list = [{ slug: slugify(q), imdb: null, title: searchQuery.trim() }];
    }
  }

  const metas = await Promise.all(
    list.map(async (item) => {
      const cMeta = item.imdb ? await getCinemeta(item.imdb) : null;
      return {
        id: `afc:${item.slug}`,
        type: "series",
        name: `${item.title} (Filler Guide)`,
        poster: cMeta?.poster || `https://images.metahub.space/poster/small/${item.imdb || "tt0409591"}/img`,
        description: cMeta?.description || `Episode-by-episode Canon & Filler breakdown for ${item.title}.`
      };
    })
  );

  return metas;
}

// Build full Show Banner + Tagged Episode List for Stremio's Detail Page
async function buildMeta(rawId) {
  const slug = rawId.replace(/^afc:/, "");
  const entry = FEATURED_ANIME.find((a) => a.slug === slug);
  const title = entry?.title || slug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

  const [cMeta, episodesMap] = await Promise.all([
    entry?.imdb ? getCinemeta(entry.imdb) : Promise.resolve(null),
    getFillerMap(slug)
  ]);

  let fillerCount = 0;
  let totalCount = 0;
  if (episodesMap) {
    totalCount = episodesMap.size;
    episodesMap.forEach((v) => {
      if (v.type.toLowerCase() === "filler") fillerCount++;
    });
  }

  const fillerPct = totalCount > 0 ? Math.round((fillerCount / totalCount) * 100) : 0;
  const bannerSummary = totalCount > 0
    ? `📊 FILLER STATS: ${fillerCount}/${totalCount} episodes are Filler (${fillerPct}%).\n\n`
    : "";

  const baseVideos = (cMeta?.videos || []).filter((v) => v.season > 0);
  let videos = [];

  if (baseVideos.length > 0) {
    videos = baseVideos.map((v, idx) => {
      const absEp = idx + 1;
      const epInfo = episodesMap?.get(absEp);
      const tag = epInfo ? `${getTagForType(epInfo.type)} ` : "";
      return {
        ...v,
        id: entry?.imdb ? `${entry.imdb}:${v.season}:${v.episode}` : `afc:${slug}:${v.season}:${v.episode}`,
        title: `${tag}${v.title || v.name || `Episode ${v.episode}`}`,
        overview: epInfo
          ? `Status: ${epInfo.type.toUpperCase()} (Overall Ep #${absEp}). ${v.overview || ""}`
          : v.overview
      };
    });
  } else if (episodesMap) {
    episodesMap.forEach((epInfo) => {
      videos.push({
        id: `afc:${slug}:1:${epInfo.epNum}`,
        season: 1,
        episode: epInfo.epNum,
        title: `${getTagForType(epInfo.type)} ${epInfo.epTitle || `Episode ${epInfo.epNum}`}`,
        overview: `Status: ${epInfo.type.toUpperCase()}`
      });
    });
  }

  return {
    id: `afc:${slug}`,
    type: "series",
    name: `${title} — Filler Guide`,
    poster: cMeta?.poster,
    background: cMeta?.background || cMeta?.poster,
    logo: cMeta?.logo,
    genres: cMeta?.genres || ["Anime"],
    releaseInfo: totalCount > 0 ? `${fillerPct}% Filler (${fillerCount}/${totalCount} eps)` : cMeta?.releaseInfo,
    description: `${bannerSummary}${cMeta?.description || ""}`,
    videos
  };
}

async function buildStreams(id, config) {
  const mode = config?.mode || "all";
  const info = await resolveAnimeInfo(id);
  if (!info?.slug) return [];

  const episodesMap = await getFillerMap(info.slug);
  if (!episodesMap) return [];

  const epData = episodesMap.get(info.episode);
  if (!epData) return [];

  const typeLower = epData.type.toLowerCase();
  const isFiller = typeLower === "filler";
  const isMixed = typeLower.includes("mixed");
  const isAnimeCanon = typeLower.includes("anime");

  if (mode === "filler_only" && !isFiller && !isMixed) return [];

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
      externalUrl: `https://www.animefillerlist.com/shows/${info.slug}`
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
    <p style="color:#9ca3af;font-size:0.9rem;">Shows Canon / Filler badges in your Home Catalog, Episode List, and Streams.</p>
    <label for="mode">Stream Badge Mode</label>
    <select id="mode">
      <option value="all">Show stream badge on ALL episodes (Canon + Filler)</option>
      <option value="filler_only">Show stream badge ONLY on Filler & Mixed episodes</option>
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

  const host = req.headers.host || "localhost";
  const protocol = req.headers["x-forwarded-proto"] || "https";
  const urlObj = new URL(req.url || "/", `${protocol}://${host}`);
  const segments = urlObj.pathname.split("/").filter(Boolean);

  if (
    segments.length === 0 ||
    (segments.length === 1 && segments[0] === "configure") ||
    (segments.length === 2 && segments[1] === "configure")
  ) {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.status(200).send(renderConfigureHtml());
    return;
  }

  if (segments[segments.length - 1] === "manifest.json") {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.status(200).json(BASE_MANIFEST);
    return;
  }

  // /catalog/:type/:id.json or /catalog/:type/:id/search=query.json
  const catalogIdx = segments.indexOf("catalog");
  if (catalogIdx !== -1 && segments.length >= catalogIdx + 3) {
    const rest = segments.slice(catalogIdx + 2).join("/").replace(/\.json$/i, "");
    const searchMatch = rest.match(/search=([^&/]+)/);
    const searchQuery = searchMatch ? decodeURIComponent(searchMatch[1]) : "";
    const metas = await buildCatalog(searchQuery);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.status(200).json({ metas });
    return;
  }

  // /meta/:type/:id.json
  const metaIdx = segments.indexOf("meta");
  if (metaIdx !== -1 && segments.length >= metaIdx + 3) {
    const rawId = decodeURIComponent(segments.slice(metaIdx + 2).join("/").replace(/\.json$/i, ""));
    const meta = await buildMeta(rawId);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.status(200).json({ meta });
    return;
  }

  // /stream/:type/:id.json
  const streamIdx = segments.indexOf("stream");
  if (streamIdx !== -1 && segments.length >= streamIdx + 3) {
    const config = streamIdx >= 1 ? parseConfigSegment(segments[0]) : {};
    const rawId = decodeURIComponent(segments.slice(streamIdx + 2).join("/").replace(/\.json$/i, ""));
    const streams = await buildStreams(rawId, config);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.status(200).json({ streams });
    return;
  }

  res.status(404).json({ err: "not found" });
}
