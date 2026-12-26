// Relevé quotidien des deux classements de MusicBlind (écoutes Apple Music) : node outils/tops.mjs <tops.json>
// Aucune clé, aucune donnée de l'appli : seulement des classements publics, et l'extrait et la pochette de chaque chanson (recherche iTunes, puis Deezer).
import { readFileSync, writeFileSync } from "node:fs";

const SORTIE = process.argv[2] || "tops.json", TOP = 100, UA = { "User-Agent": "BlindTops/1.0" };
const pause = ms => new Promise(r => setTimeout(r, ms));
const DEBUT = Date.now(), LIMITE = 20 * 60000; // au-delà, on publie ce qui est prêt
const lire = async (url, type = "json", essais = 3) => {
  for (let i = 0; i < essais; i++) {
    try {
      const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(20000) });
      if (r.ok) return await r[type]();
      if (r.status === 404) return null;
    } catch (e) { /* on réessaie */ }
    if (i + 1 < essais) await pause(4000 * (i + 1));
  }
  return null;
};
const texte = s => s.replace(/<[^>]+>/g, "").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&quot;/g, '"').replace(/&#x27;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").trim();

/* chansons de Noël : par le titre, l'album ou le genre */
const NOEL = /christmas|merikuri|メリクリ|shiroi koibito|白い恋人|x-?mas|\bno[eë]ls?\b|santa claus|santa baby|santa tell|\bsanta's\b|\bsanta\b|navidad|\bnatal\b|weihnacht|jingle|sleigh|mistletoe|rudolph|reindeer|snowman|let it snow|winter wonderland|wonderful time of the year|holly jolly|frosty|drummer boy|silent night|holy night|douce nuit|minuit chr|vive le vent|mon beau sapin|petit renne|underneath the tree|cold outside|deck the hall|auld lang|carol of the bells|fairytale of new york|stop the cavalry|boy child|mele kalikimaka|up on the house ?top|do you hear what i hear|saint nick|for the holidays|happy holiday|did you know$|wonderful dream|make gravy|^one more sleep\b|^my only wish|^1 wish$|^[ée]toile des neiges|クリスマス|メリクリ/i;
const deNoel = (t, a) => NOEL.test(t) || /^pentatonix$/i.test(a) || (/^silent$/i.test(t) && /sekai no owari/i.test(a));

/* comparaison de titres et d'artistes : sans accents, sans « feat. », sans « - Remastered », sans ponctuation */
const plat = s => String(s).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const nu = s => plat(s).replace(/[^\p{L}\p{N}]+/gu, "");
const titreNu = s => { const t = nu(plat(s).replace(/[(\[][^)\]]*[)\]]/g, " ").replace(/\s-\s.*$/, "").replace(/\s(?:feat|ft)\.?\s.*$/, "")); return t || nu(s); };
const noms = s => plat(s).split(/\s*,\s*|\s+(?:&|x|et|and|feat\.?|ft\.?|with)\s+/).map(nu).filter(Boolean);
const memeArtiste = (a, b) => { const B = noms(b), e = nu(b); return nu(a) === e || noms(a).some(x => B.includes(x) || (x.length > 3 && e.includes(x))); };
const FAUX = /karaoke|tribute|instrumental|cover|8d|sped up|slowed|nightcore|made famous|in the style of/i;

/* classements : les playlists « Top 100 » d'Apple Music (leur page publique), les mêmes que dans l'appli Musique ; en secours le flux officiel d'Apple, puis Kworb */
async function playlist(id) {
  const h = await lire(`https://music.apple.com/fr/playlist/top-100/${id}`, "text"), m = h && h.match(/<script[^>]*id="?serialized-server-data"?[^>]*>([\s\S]*?)<\/script>/), l = [], vus = new Set();
  if (!m) return null;
  const voir = x => { if (Array.isArray(x)) return x.forEach(voir); if (!x || typeof x !== "object") return; const n = /^track-lockup - .* - (\d+)$/.exec(x.id || ""); if (n && x.title && x.artistName) { if (!vus.has(n[1])) { vus.add(n[1]); l.push({ t: x.title, a: x.artistName, id: +n[1], n: l.length + 1 }); } return; } Object.values(x).forEach(voir); };
  try { voir(JSON.parse(m[1])); } catch (e) { return null; }
  return l.length >= 50 ? l.slice(0, 100) : null;
}
/* suite du classement, pour remplacer les chansons de Noël : le top quotidien de Spotify (200 titres), relevé par Kworb */
async function spotify(pays) {
  const l = await kworb(`spotify/country/${pays}_daily.html`);
  return l && l.map((x, i) => ({ ...x, t: x.t.replace(/\(w\/\s*/g, "(feat. "), n: i + 1, sp: 1 }));
}
async function apple(pays) {
  const r = await lire(`https://rss.marketingtools.apple.com/api/v2/${pays}/music/most-played/100/songs.json`);
  const l = r && r.feed && r.feed.results;
  return Array.isArray(l) && l.length >= 50 ? l.map(x => ({ t: x.name, a: x.artistName, id: +x.id || 0 })) : null;
}
async function kworb(page) {
  const h = await lire("https://kworb.net/" + page, "text");
  if (!h) return null;
  const l = [...h.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(m => [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(x => texte(x[1]))).filter(c => c.length > 2 && /^\d+$/.test(c[0]) && c[2].includes(" - "));
  return l.length >= 50 ? l.map(c => { const i = c[2].indexOf(" - "); return { a: c[2].slice(0, i), t: c[2].slice(i + 3), id: 0 }; }) : null;
}

/* une chanson iTunes ou Deezer retenue seulement si le titre et l'artiste correspondent */
const bonne = (x, t, a) => titreNu(t) === titreNu(x.t) && memeArtiste(a, x.a) && (FAUX.test(x.t + x.a) || !FAUX.test(t + a));
const deITunes = r => ({ t: r.trackName, a: r.artistName, id: r.trackId, ex: r.previewUrl || "", im: (r.artworkUrl100 || "").replace(/\/\d+x\d+bb\.\w+$/, "/300x300bb.jpg"), d: Math.round((r.trackTimeMillis || 0) / 1000), no: /^(no[eë]l|f[eê]tes|christmas|holiday)/i.test(r.primaryGenreName || "") || NOEL.test(`${r.trackName} | ${r.collectionName || ""}`), an: +String(r.releaseDate || "").slice(0, 4) || 0 });
/* iTunes limite les recherches : après 4 refus de suite, on s'en passe et Deezer suffit */
let dernier = 0, refus = 0;
async function itunes(url) { if (refus >= 4) return []; const d = dernier + 3200 - Date.now(); if (d > 0) await pause(d); dernier = Date.now(); const r = await lire(url, "json", 1); refus = r ? 0 : refus + 1; if (refus === 4) console.log("iTunes refuse les recherches : Deezer seul"); return ((r && r.results) || []).filter(x => x.kind === "song" && x.previewUrl).map(deITunes); }
async function chercher(x) {
  const q = `${x.a.replace(/\s*[,&]\s*/g, " ")} ${x.t.replace(/[(\[][^)\]]*[)\]]/g, " ")}`.replace(/\s+/g, " ").trim(), un = `${x.a.split(/\s*[,&]\s*/)[0]} ${x.t.replace(/[(\[][^)\]]*[)\]]/g, " ")}`.replace(/\s+/g, " ").trim();
  for (const terme of new Set([q, un])) for (const pays of ["fr", "us"]) {
    const l = (await itunes(`https://itunes.apple.com/search?term=${encodeURIComponent(terme)}&entity=song&country=${pays}&limit=15`)).filter(y => bonne(x, y.t, y.a));
    if (l.length) return l.find(y => nu(y.t) === nu(x.t)) || l[0];
  }
  return null;
}
async function deezer(x) {
  const r = await lire(`https://api.deezer.com/search?q=${encodeURIComponent(`${x.a.split(/\s*[,&]\s*/)[0]} ${x.t.replace(/[(\[][^)\]]*[)\]]/g, " ").trim()}`)}&limit=15`);
  await pause(150);
  const y = ((r && r.data) || []).filter(z => z.preview && z.artist).find(z => bonne(x, z.title, z.artist.name));
  return y ? { dz: y.id, d: y.duration || 0, im: (y.album && y.album.cover_medium) || "", no: NOEL.test(`${y.title} | ${(y.album && y.album.title) || ""}`) } : null;
}

const ouvrir = f => { try { return JSON.parse(readFileSync(f, "utf8")); } catch (e) { return {}; } };
/* chansons déjà trouvées : copie de départ du dépôt, puis relevé précédent */
const avant = ouvrir(SORTIE), connu = new Map();
for (const j of [ouvrir(new URL("../tops.json", import.meta.url)), avant]) for (const k of ["fr", "int"]) for (const x of [...((j[k] && j[k].l) || []), ...((j[k] && j[k].noel) || [])]) connu.set(nu(x[2]) + "|" + nu(x[0]), x);

/* les 100 premières chansons hors Noël, au format de l'appli : titre, artistes affichés, artiste, autres, année, id Deezer, id iTunes, extrait, pochette, durée, puis (vide ×3), place dans son classement, 0, voix, artiste principal, source de la chanson (0 le classement lui-même, 2 Apple Music monde, 1 Spotify).
   Les chansons de Noël sont gardées à part (« noel »), pour ne pas les rechercher chaque jour. */
const ligne = (l, place, no, sp) => [...l.slice(0, 10), [], [], 0, place, no ? 1 : 0, l[15], l[16], sp || 0];
async function completer(liste) {
  const cle = x => nu(x.a) + "|" + nu(x.t), ids = liste.filter(x => x.id && !connu.has(cle(x))).map(x => x.id), parId = new Map(), out = [], noel = [], vus = new Set();
  for (let i = 0; i < ids.length; i += 50) for (const y of await itunes(`https://itunes.apple.com/lookup?id=${ids.slice(i, i + 50).join(",")}&entity=song&country=fr`)) parId.set(y.id, y);
  for (const x of liste) {
    if (out.length >= TOP) break;
    if (!/[a-z0-9]/.test(plat(x.t))) continue; /* titre sans aucune lettre latine : impossible à taper, l'appli l'écarte */
    const k = noms(x.a).map(n => n + "|" + titreNu(x.t)); if (k.some(y => vus.has(y))) continue; k.forEach(y => vus.add(y));
    let l = connu.get(cle(x));
    if (!l) {
      if (deNoel(x.t, x.a)) { noel.push(ligne([x.t, x.a, x.a, [], 0, 0, 0, "", "", 0], 0, 1)); continue; }
      if (Date.now() - DEBUT > LIMITE) continue;
      const z = await deezer(x), i = parId.get(x.id) || await chercher(x);
      if (!i && !z) { console.log("introuvable :", x.a, "-", x.t); continue; }
      l = ligne([x.t, x.a, x.a, [], (i && i.an) || 0, (z && z.dz) || 0, (i && i.id) || x.id || 0, (i && i.ex) || "", (i && i.im) || (z && z.im) || "", (i && i.d) || (z && z.d) || 0], 0, (i && i.no) || (z && z.no));
      connu.set(cle(x), l);
    }
    if (x.id && !l[6]) l = Object.assign([...l], { 6: x.id });
    const n = [l[5] && "d" + l[5], l[6] && "i" + l[6]].filter(Boolean); if (n.some(y => vus.has(y))) continue; n.forEach(y => vus.add(y)); /* le même enregistrement sous un autre titre */
    if (l[14] || deNoel(l[0], l[1])) noel.push(ligne(l, 0, 1)); else out.push(ligne(l, x.n || out.length + 1, 0, x.sp));
  }
  return { l: out, noel };
}

/* nom de l'artiste principal (un vrai duo garde son nom entier) et voix de chaque chanson (f femme, h homme, gx groupe), lue sur Wikidata par l'identifiant Deezer de l'artiste : l'appli propose des artistes du même type */
async function voix(listes) {
  const a = new Map(); for (const x of listes.flat()) if ((x[15] == null || x[16] == null) && x[5]) { const t = await lire("https://api.deezer.com/track/" + x[5], "json", 2); await pause(150); if (t && t.artist) { a.set(x, String(t.artist.id)); x[16] = String(t.artist.name || ""); } }
  const ids = [...new Set(a.values())].filter(i => /^\d+$/.test(i)), v = new Map(); if (!ids.length) return;
  const q = `SELECT ?d ?g ?i WHERE { VALUES ?d { ${ids.map(i => `"${i}"`).join(" ")} } ?a wdt:P2722 ?d. OPTIONAL { ?a wdt:P21 ?g } OPTIONAL { ?a wdt:P31 ?i } }`, r = await lire("https://query.wikidata.org/sparql?format=json&query=" + encodeURIComponent(q));
  if (!r || !r.results) return; for (const b of r.results.bindings) { const g = b.g ? b.g.value.split("/").pop() : "", i = b.i ? b.i.value.split("/").pop() : ""; v.set(b.d.value, { Q6581072: "f", Q6581097: "h", Q1052281: "f", Q2449503: "h" }[g] || { Q641066: "gf", Q216337: "gh" }[i] || (i && i !== "Q5" && !v.get(b.d.value) ? "gx" : v.get(b.d.value) || "")); }
  for (const [x, i] of a) x[15] = v.get(i) || ""; }

const neuf = { v: 1 };
for (const [k, id, page, pays, sp] of [["fr", "pl.6e8cfd81d51042648fa36c9df5236b8d", "charts/apple_s/fr.html", "fr", "fr"], ["int", "pl.d25f5d1181894928af76c85c967f8f31", "apple_songs/", "", "global"]]) {
  let l = await playlist(id), via = "playlist"; if (!l && pays) { l = await apple(pays); via = "apple"; } if (!l) { l = await kworb(page); via = "kworb"; }
  /* suite : Spotify, puis, s'il en manque encore (International), l'ensemble des classements Apple Music du monde */
  const monde = via === "playlist" && !pays ? ((await kworb(page)) || []).map((x, i) => ({ ...x, n: i + 1, sp: 2 })) : [], suite = (await spotify(sp)) || []; if (l) l = [...l, ...suite, ...monde];
  const c = l ? await completer(l) : { l: [], noel: [] };
  if (c.l.length >= 40) neuf[k] = { at: Date.now(), s: `Top 100 Apple Music${k === "fr" ? " France" : " international"}${c.noel.length ? " sans Noël" : ""}${c.l.some(x => x[17]) ? `, complété par ${[c.l.some(x => x[17] === 1) && "Spotify", c.l.some(x => x[17] === 2) && "Apple Music monde"].filter(Boolean).join(" et ")}` : ""}`, via, ...c };
  else if (avant[k]) neuf[k] = avant[k]; /* source en panne : on garde le relevé précédent, avec sa date */
  console.log(k, via, c.l.length, "chansons,", c.noel.length, "de Noël écartées,", c.l.filter(x => x[17] === 2).length, "d'Apple Music monde,", c.l.filter(x => x[17] === 1).length, "de Spotify");
}
if (!neuf.fr && !neuf.int) { console.error("aucun classement relevé"); process.exit(1); }
await voix([neuf.fr, neuf.int].filter(Boolean).map(j => j.l));
writeFileSync(SORTIE, JSON.stringify(neuf));
