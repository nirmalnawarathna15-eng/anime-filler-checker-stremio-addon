const MANIFEST = {
  id: "community.animefillerchecker",
  version: "1.2.0",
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

// Badge text and colour drawn onto images.
const LABELS = {
  filler: ["FILLER", "#d32f2f"],
  mixed: ["MIXED", "#f9a825"],
  canon: ["CANON", "#2e7d32"],
  anime: ["ANIME CANON", "#1565c0"]
};
const CODES = { "filler": "filler", "mixed canon/filler": "mixed", "manga canon": "canon", "anime canon": "anime" };

// Width and height of each generated image.
const SIZES = { poster: [500, 750], background: [1280, 720], thumb: [640, 360] };

// Percentage of episodes that are pure filler, or null without data.
function fillerShare(list) {
  const types = Object.values(list);
  return types.length ? Math.round((100 * types.filter((t) => t === "filler").length) / types.length) : null;
}

async function drawImage(source, text, colour, [width, height]) {
  const res = await get(source);
  const type = (res.headers.get("content-type") || "").split(";")[0];
  if (!["image/jpeg", "image/png"].includes(type)) throw new Error(`Unsupported image type ${type}`);
  const src = `data:${type};base64,${Buffer.from(await res.arrayBuffer()).toString("base64")}`;

  const { ImageResponse } = await import("@vercel/og");
  const size = Math.round(Math.min(width, height) / 10);
  const el = (tag, style, children, props) => ({ type: tag, props: { style, children, ...props } });
  const image = new ImageResponse(
    el("div", { display: "flex", width: "100%", height: "100%", position: "relative" }, [
      el("img", { width, height, objectFit: "cover" }, undefined, { src, width, height }),
      el("div", {
        display: "flex", justifyContent: "center", position: "absolute", left: 0, top: 0, width,
        padding: `${size / 3}px 0`, background: colour, color: "white", fontSize: size
      }, text)
    ]),
    { width, height }
  );
  return Buffer.from(await image.arrayBuffer());
}

// /img/poster|background/<imdb>/<percent>.png or /img/thumb/<imdb>/<season>/<episode>/<code>.png
// Source addresses are built here, so the route cannot fetch arbitrary URLs.
async function serveImage(res, path) {
  const show = path.match(/^\/img\/(poster|background)\/(tt\d+)\/(\d{1,3})\.png$/);
  const ep = path.match(/^\/img\/thumb\/(tt\d+)\/(\d+)\/(\d+)\/(filler|mixed|canon|anime)\.png$/);
  if (!show && !ep) return send(res, 404, { error: "Not found" });

  let kind, source, text, colour;
  if (show) {
    const [, k, imdb, percent] = show;
    kind = k;
    source = `https://images.metahub.space/${k}/medium/${imdb}/img`;
    text = `${percent}% FILLER`;
    colour = "#b71c1c";
  } else {
    const [, imdb, season, episode, code] = ep;
    kind = "thumb";
    source = `https://episodes.metahub.space/${imdb}/${season}/${episode}/w780.jpg`;
    [text, colour] = LABELS[code];
  }

  try {
    const png = await drawImage(source, text, colour, SIZES[kind]);
    res.setHeader("Cache-Control", "public, max-age=86400, s-maxage=604800");
    send(res, 200, png, "image/png");
  } catch (err) {
    console.error(err.message);
    res.statusCode = 302; // show the plain image instead
    res.setHeader("Location", source);
    res.end();
  }
}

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

async function catalog(search, base) {
  if (search) {
    const url = `${CINEMETA}/catalog/series/top/search=${encodeURIComponent(search)}.json`;
    return (await (await get(url)).json()).metas.map(preview);
  }
  const found = await Promise.allSettled(FEATURED.map(cinemeta));
  const metas = found.filter((r) => r.status === "fulfilled" && r.value).map((r) => preview(r.value));
  await Promise.all(metas.map(async (m) => {
    try {
      const share = fillerShare(await fillerList(m.name));
      if (share !== null) m.poster = `${base}/img/poster/${m.id.slice(4)}/${share}.png`;
    } catch (err) {
      console.error(err.message);
    }
  }));
  return metas;
}

// The show page with a label on each episode. Episode ids are left as they
// were, so other add-ons still find streams for them.
async function labelledMeta(imdb, mode, base) {
  const meta = await cinemeta(imdb);
  let list = {};
  try {
    list = await fillerList(meta.name);
  } catch (err) {
    console.error(err.message);
  }
  const videos = meta.videos || [];
  const share = fillerShare(list);
  const found = share !== null;
  const art = found
    ? { poster: `${base}/img/poster/${imdb}/${share}.png`, background: `${base}/img/background/${imdb}/${share}.png` }
    : {};

  return {
    ...meta,
    ...art,
    id: `afc:${imdb}`,
    description: (found ? "" : "Filler data unavailable for this show.\n\n") + (meta.description || ""),
    videos: videos.map((v) => {
      const number = absoluteNumber(videos, Number(v.season), Number(v.episode ?? v.number));
      const type = list[number];
      if (!type || (mode === "filler" && !type.includes("filler"))) return v;
      const title = `${TAGS[type]} ${v.name || v.title || `Episode ${number}`}`;
      const overview = `${BADGES[type]}\n${v.overview || v.description || ""}`;
      const thumbnail = `${base}/img/thumb/${imdb}/${Number(v.season)}/${Number(v.episode ?? v.number)}/${CODES[type]}.png`;
      return { ...v, name: title, title, overview, description: overview, thumbnail };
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
  res.setHeader("Content-Type", type === "image/png" ? type : `${type}; charset=utf-8`);
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

module.exports = async (req, res) => {
  const path = decodeURIComponent(req.url.split("?")[0]);

  if (path === "/" || path.endsWith("/configure")) return send(res, 200, CONFIGURE, "text/html");
  if (/^(\/(all|filler))?\/manifest\.json$/.test(path)) return send(res, 200, MANIFEST);

  if (path.startsWith("/img/")) return serveImage(res, path);
  const base = `https://${req.headers?.host}`;

  const extra = path.match(/^(?:\/(all|filler))?\/(catalog|meta)\/series\/(.+)\.json$/);
  if (extra) {
    const [, mode = "all", resource, rest] = extra;
    try {
      if (resource === "catalog") {
        return send(res, 200, { metas: await catalog(rest.match(/^afc\/search=([^&]*)/)?.[1], base) });
      }
      return send(res, 200, { meta: await labelledMeta(rest.replace(/^afc:/, ""), mode, base) });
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

module.exports.drawImage = drawImage;
module.exports.parseList = parseList;
module.exports.absoluteNumber = absoluteNumber;
