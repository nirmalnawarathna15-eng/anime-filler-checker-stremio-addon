const MANIFEST = {
  id: "community.animefillerchecker",
  version: "1.1.0",
  name: "Anime Filler Checker",
  description: "Shows whether an anime episode is canon, mixed or filler.",
  resources: [
    "catalog",
    { name: "meta", types: ["series"], idPrefixes: ["afc:"] },
    { name: "stream", types: ["series"], idPrefixes: ["tt", "kitsu:"] }
  ],
  types: ["series"],
  catalogs: [{ type: "series", id: "afc", name: "Anime Filler Guide", extra: [{ name: "search" }] }],
  behaviorHints: { configurable: true }
};

// Titles whose animefillerlist.com address differs from the plain title.
const OVERRIDES = {
  "naruto-shippuuden": "naruto-shippuden",
  "attack-on-titan": "attack-titan"
};

const BADGES = {
  "filler": "🔴 FILLER - safe to skip",
  "mixed canon/filler": "🟡 MIXED canon/filler",
  "manga canon": "🟢 MANGA CANON",
  "anime canon": "🔵 ANIME CANON"
};

// Shows listed in the home screen row. Use search for anything else.
const FEATURED = ["tt0409591", "tt0988824", "tt0434665", "tt0388629", "tt1528406", "tt0214341", "tt7441658", "tt6342474"];

const TAGS = {
  "filler": "[FILLER]",
  "mixed canon/filler": "[MIXED]",
  "manga canon": "[CANON]",
  "anime canon": "[ANIME CANON]"
};

const CINEMETA = "https://v3-cinemeta.strem.io";

const slugify = (name) =>
  name.toLowerCase().replace(/['’.]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const strip = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().toLowerCase();

// Returns { episodeNumber: type } from a show page.
function parseList(html) {
  const list = {};
  for (const [row] of html.matchAll(/<tr[\s>][\s\S]*?<\/tr>/gi)) {
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => strip(m[1]));
    if (!/^\d+$/.test(cells[0] || "")) continue;
    const type = cells.find((c) => BADGES[c]);
    if (type) list[Number(cells[0])] = type;
  }
  return list;
}

// Position of the episode counted across all seasons (specials excluded).
function absoluteNumber(videos, season, episode) {
  const ordered = videos
    .map((v) => ({ s: Number(v.season), e: Number(v.episode ?? v.number) }))
    .filter((v) => v.s > 0)
    .sort((a, b) => a.s - b.s || a.e - b.e);
  const i = ordered.findIndex((v) => v.s === season && v.e === episode);
  return i === -1 ? null : i + 1;
}

async function get(url) {
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (AnimeFillerChecker Stremio addon)" },
    signal: AbortSignal.timeout(8000)
  });
  if (!res.ok) throw new Error(`${res.status} from ${url}`);
  return res;
}

async function lookup(id) {
  const parts = id.split(":");
  let name, number;

  if (parts[0] === "kitsu") {
    const { meta } = await (await get(`https://anime-kitsu.strem.fun/meta/series/kitsu:${encodeURIComponent(parts[1])}.json`)).json();
    name = meta.name;
    number = Number(parts[2]);
  } else {
    const { meta } = await (await get(`https://v3-cinemeta.strem.io/meta/series/${encodeURIComponent(parts[0])}.json`)).json();
    const genres = meta.genres || meta.genre || [];
    if (!genres.includes("Animation")) return null;
    name = meta.name;
    number = absoluteNumber(meta.videos || [], Number(parts[1]), Number(parts[2]));
  }
  if (!name || !number) return null;

  const slug = slugify(name);
  const url = `https://www.animefillerlist.com/shows/${OVERRIDES[slug] || slug}`;
  const type = parseList(await (await get(url)).text())[number];
  return type ? { type, number, url } : null;
}

const showUrl = (name) => {
  const slug = slugify(name);
  return `https://www.animefillerlist.com/shows/${OVERRIDES[slug] || slug}`;
};

const fillerList = async (name) => parseList(await (await get(showUrl(name))).text());

const cinemeta = async (imdb) =>
  (await (await get(`${CINEMETA}/meta/series/${encodeURIComponent(imdb)}.json`)).json()).meta;

const preview = (m) => ({ id: `afc:${m.imdb_id || m.id}`, type: "series", name: m.name, poster: m.poster });

async function catalog(search) {
  if (search) {
    const url = `${CINEMETA}/catalog/series/top/search=${encodeURIComponent(search)}.json`;
    return (await (await get(url)).json()).metas.map(preview);
  }
  const found = await Promise.allSettled(FEATURED.map(cinemeta));
  return found.filter((r) => r.status === "fulfilled" && r.value).map((r) => preview(r.value));
}

// The show page with a label on each episode. Episode ids are left as they
// were, so other add-ons still find streams for them.
async function labelledMeta(imdb, mode) {
  const meta = await cinemeta(imdb);
  let list = {};
  try {
    list = await fillerList(meta.name);
  } catch (err) {
    console.error(err.message);
  }
  const videos = meta.videos || [];
  const found = Object.keys(list).length > 0;

  return {
    ...meta,
    id: `afc:${imdb}`,
    description: (found ? "" : "Filler data unavailable for this show.\n\n") + (meta.description || ""),
    videos: videos.map((v) => {
      const number = absoluteNumber(videos, Number(v.season), Number(v.episode ?? v.number));
      const type = list[number];
      if (!type || (mode === "filler" && !type.includes("filler"))) return v;
      const title = `${TAGS[type]} ${v.name || v.title || `Episode ${number}`}`;
      const overview = `${BADGES[type]}\n${v.overview || v.description || ""}`;
      return { ...v, name: title, title, overview, description: overview };
    })
  };
}

const CONFIGURE = `<!doctype html>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Anime Filler Checker</title>
<body style="font-family:system-ui;max-width:420px;margin:40px auto;padding:0 16px">
<h2>Anime Filler Checker</h2>
<p><label><input type="radio" name="m" value="all" checked> Label every episode</label><br>
<label><input type="radio" name="m" value="filler"> Label only filler and mixed episodes</label></p>
<p><a id="go" href="#">Install in Stremio</a></p>
<p>Or paste this into Stremio's add-on search:<br><code id="url" style="word-break:break-all"></code></p>
<script>
function update() {
  const mode = document.querySelector("input[name=m]:checked").value;
  const path = location.host + "/" + mode + "/manifest.json";
  document.getElementById("go").href = "stremio://" + path;
  document.getElementById("url").textContent = location.protocol + "//" + path;
}
document.querySelectorAll("input").forEach(i => i.onchange = update);
update();
</script>`;

function send(res, status, body, type = "application/json") {
  res.statusCode = status;
  res.setHeader("Content-Type", `${type}; charset=utf-8`);
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

module.exports = async (req, res) => {
  const path = decodeURIComponent(req.url.split("?")[0]);

  if (path === "/" || path.endsWith("/configure")) return send(res, 200, CONFIGURE, "text/html");
  if (/^(\/(all|filler))?\/manifest\.json$/.test(path)) return send(res, 200, MANIFEST);

  const extra = path.match(/^(?:\/(all|filler))?\/(catalog|meta)\/series\/(.+)\.json$/);
  if (extra) {
    const [, mode = "all", resource, rest] = extra;
    try {
      if (resource === "catalog") {
        return send(res, 200, { metas: await catalog(rest.match(/^afc\/search=([^&]*)/)?.[1]) });
      }
      return send(res, 200, { meta: await labelledMeta(rest.replace(/^afc:/, ""), mode) });
    } catch (err) {
      console.error(err.message);
      return send(res, 200, resource === "catalog" ? { metas: [] } : { meta: null });
    }
  }

  const match = path.match(/^(?:\/(all|filler))?\/stream\/series\/([^/]+)\.json$/);
  if (!match) return send(res, 404, { error: "Not found" });

  const [, mode = "all", id] = match;
  try {
    const hit = await lookup(id);
    const hidden = !hit || (mode === "filler" && !hit.type.includes("filler"));
    if (!hidden) res.setHeader("Cache-Control", "public, max-age=3600, s-maxage=86400");
    send(res, 200, {
      streams: hidden ? [] : [{
        name: "Filler Check",
        title: `${BADGES[hit.type]}\nEpisode ${hit.number}`,
        externalUrl: hit.url
      }]
    });
  } catch (err) {
    console.error(err.message);
    send(res, 200, { streams: [] });
  }
};

module.exports.parseList = parseList;
module.exports.absoluteNumber = absoluteNumber;
