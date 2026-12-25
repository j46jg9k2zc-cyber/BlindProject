// Relevé quotidien des deux classements de MusicBlind (écoutes Apple Music) : node outils/tops.mjs <tops.json>
// Aucune clé, aucune donnée de l'appli : seulement des classements publics, et l'extrait et la pochette de chaque chanson (recherche iTunes, puis Deezer).
import { readFileSync, writeFileSync } from "node:fs";

const SORTIE = process.argv[2] || "tops.json", MAX = +process.env.MAX || 150, UA = { "User-Agent": "BlindTops/1.0" };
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

/* comparaison de titres et d'artistes : sans accents, sans « feat. », sans « - Remastered », sans ponctuation */
const plat = s => String(s).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const nu = s => plat(s).replace(/[^\p{L}\p{N}]+/gu, "");
const titreNu = s => { const t = nu(plat(s).replace(/[(\[][^)\]]*[)\]]/g, " ").replace(/\s-\s.*$/, "").replace(/\s(?:feat|ft)\.?\s.*$/, "")); return t || nu(s); };
const noms = s => plat(s).split(/\s*,\s*|\s+(?:&|x|et|and|feat\.?|ft\.?|with)\s+/).map(nu).filter(Boolean);
const memeArtiste = (a, b) => { const B = noms(b), e = nu(b); return nu(a) === e || noms(a).some(x => B.includes(x) || (x.length > 3 && e.includes(x))); };
const FAUX = /karaoke|tribute|instrumental|cover|8d|sped up|slowed|nightcore|made famous|in the style of/i;

/* classements : le flux officiel d'Apple s'il répond, sinon Kworb, qui relève les mêmes classements */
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
const deITunes = r => ({ t: r.trackName, a: r.artistName, id: r.trackId, ex: r.previewUrl || "", im: (r.artworkUrl100 || "").replace(/\/\d+x\d+bb\.\w+$/, "/300x300bb.jpg"), d: Math.round((r.trackTimeMillis || 0) / 1000), an: +String(r.releaseDate || "").slice(0, 4) || 0 });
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
  return y ? { dz: y.id, d: y.duration || 0, im: (y.album && y.album.cover_medium) || "" } : null;
}

const ouvrir = f => { try { return JSON.parse(readFileSync(f, "utf8")); } catch (e) { return {}; } };
/* chansons déjà trouvées : copie de départ du dépôt, puis relevé précédent */
const avant = ouvrir(SORTIE), connu = new Map();
for (const j of [ouvrir(new URL("../tops.json", import.meta.url)), avant]) for (const k of ["fr", "int"]) for (const x of (j[k] && j[k].l) || []) connu.set(nu(x[2]) + "|" + nu(x[0]), x);

/* rend des lignes au format de l'appli : titre, artistes affichés, artiste, autres, année, id Deezer, id iTunes, extrait, pochette, durée, puis (vide ×3), rang, 1 si chanson de Noël */
const NOEL = /christmas|x-?mas|\bno[eë]ls?\b|santa\b|navidad|\bnatal\b|weihnacht|jingle|sleigh|mistletoe|rudolph|reindeer|snowman|let it snow|winter wonderland|wonderful time of the year|holly jolly|frosty|drummer boy|silent night|douce nuit|minuit chr|papa no|vive le vent|mon beau sapin|petit renne|underneath the tree|cold outside|holiday road|white winter|santa claus|deck the hall|auld lang/i;
const finir = (l, rang) => { const x = l.slice(0, 10); x.push([], [], 0, rang, NOEL.test(l[0]) ? 1 : 0); return x; };
async function completer(liste) {
  const ids = liste.filter(x => x.id).map(x => x.id), parId = new Map(), out = [];
  for (let i = 0; i < ids.length; i += 50) for (const y of await itunes(`https://itunes.apple.com/lookup?id=${ids.slice(i, i + 50).join(",")}&entity=song&country=fr`)) parId.set(y.id, y);
  for (const [n, x] of liste.slice(0, MAX).entries()) {
    const deja = connu.get(nu(x.a) + "|" + nu(x.t));
    if (deja) { out.push(finir(deja, n + 1)); continue; }
    if (Date.now() - DEBUT > LIMITE) continue;
    const z = await deezer(x), i = parId.get(x.id) || await chercher(x);
    if (!i && !z) { console.log("introuvable :", x.a, "-", x.t); continue; }
    const ligne = [x.t, x.a, x.a, [], (i && i.an) || 0, (z && z.dz) || 0, (i && i.id) || 0, (i && i.ex) || "", (i && i.im) || (z && z.im) || "", (i && i.d) || (z && z.d) || 0];
    connu.set(nu(x.a) + "|" + nu(x.t), ligne); out.push(finir(ligne, n + 1));
  }
  return out;
}

const neuf = { v: 1 };
for (const [k, page, pays] of [["fr", "charts/apple_s/fr.html", "fr"], ["int", "apple_songs/", ""]]) {
  let s = "Apple Music", l = pays && await apple(pays), via = "apple";
  if (!l) { l = await kworb(page); via = "kworb"; }
  const c = l ? await completer(l) : [];
  if (c.length >= 40) neuf[k] = { at: Date.now(), s: s + (k === "fr" ? " France" : ", monde"), via, l: c };
  else if (avant[k]) neuf[k] = avant[k]; /* source en panne : on garde le relevé précédent, avec sa date */
  console.log(k, via, c.length, "chansons");
}
if (!neuf.fr && !neuf.int) { console.error("aucun classement relevé"); process.exit(1); }
writeFileSync(SORTIE, JSON.stringify(neuf));
