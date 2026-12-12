const BASE_MANIFEST = {
  id: "org.nirmal.animefillerchecker",
  version: "1.1.1",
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
  const base = String(title || "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return SLUG_ALIASES[base] || base;
}

function stripTags(html) {
  return String(html || "")
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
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

  if (parts[0] === "afc") {
    const slug = parts[1];
    const season = parseInt(parts[2] || "1", 10);
    const ep = parseInt(parts[3] || "1", 10);
    const entry = FEATURED_ANIME.find((a) => a.slug === slug);
    if (entry && entry.imdb) {
      const meta = await getCinemeta(entry.imdb);
      const videos = ((meta && meta.videos) || [])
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
      const attr = json.data && json.data.attributes;
      metaCache.set(`kitsu:${kitsuId}`, {
        title: (attr && attr.titles && attr.titles.en) || (attr && attr.canonicalTitle) || (attr && attr.titles && attr.titles.en_jp)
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
  const episodes = new Map();

  // Parse AnimeFillerList table rows without external dependencies
  const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch;
  while ((rowMatch = rowRegex.exec(html)) !== null) {
    const rowHtml = rowMatch[1];
    const numMatch = rowHtml.match(/<td[^>]*class="[^"]*Number[^"]*"[^>]*>([\s\S]*?)<\/td>/i);
    const titleMatch = rowHtml.match(/<td[^>]*class="[^"]*Title[^"]*"[^>]*>([\s\S]*?)<\/td>/i);
    const typeMatch = rowHtml.match(/<td[^>]*class="[^"]*Type[^"]*"[^>]*>([\s\S]*?)<\/td>/i);

    if (numMatch && typeMatch) {
      const epNum = parseInt(stripTags(numMatch[1]), 10);
      const epTitle = titleMatch ? stripTags(titleMatch[1]) : "";
      const type = stripTags(typeMatch[1]);
      if (!isNaN(epNum) && type) {
        episodes.set(epNum, { epNum, epTitle, type });
      }
    }
  }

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

async function buildCatalog(searchQuery) {
  const q = (searchQuery || "").toLowerCase().trim();
  let list = FEATURED_ANIME;

  if (q) {
    list = FEATURED_ANIME.filter((a) => a.title.toLowerCase().includes(q) || a.slug.includes(slugify(q)));
    if (list.length === 0) {
      list = [{ slug: slugify(q), imdb: null, title: searchQuery.trim() }];
    }
  }

  return Promise.all(
    list.map(async (item) => {
      const cMeta = item.imdb ? await getCinemeta(item.imdb) : null;
      return {
        id: `afc:${item.slug}`,
        type: "series",
        name: `${item.title} (Filler Guide)`,
        poster: (cMeta && cMeta.poster) || `https://images.metahub.space/poster/small/${item.imdb || "tt0409591"}/img`,
        description: (cMeta && cMeta.description) || `Episode-by-episode Canon & Filler breakdown for ${item.title}.`
      };
    })
  );
}

async function buildMeta(rawId) {
  const slug = rawId.replace(/^afc:/, "");
