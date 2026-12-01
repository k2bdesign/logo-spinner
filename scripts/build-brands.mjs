// Builds the real-brand list from Wikidata: items of business-like classes that have a logo (P154) on Wikimedia Commons.
// Output: <out>/index.json and <out>/brands-NNN.json shards of SIZE rows: [qid, name, file, hashDir, industry, country, listedAs]
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const OUT = process.argv[2] || 'site/data';
const SIZE = 1000;
const UA = 'LiveryLogoSpinner/1.0 (personal inspiration tool; build script)';
const CLASSES = {
  Q4830453: 'business', Q783794: 'company', Q891723: 'public company', Q6881511: 'enterprise',
  Q1589009: 'privately held company', Q431289: 'brand', Q167270: 'trademark', Q786820: 'car maker',
  Q131734: 'brewery', Q11707: 'restaurant', Q507619: 'retail chain', Q46970: 'airline',
  Q18127: 'record label', Q847017: 'sports club', Q476028: 'football club', Q1616075: 'TV station'
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function query(cls) {
  const q = `SELECT ?item ?name ?logo (SAMPLE(?indL) AS ?ind) (SAMPLE(?ctryL) AS ?ctry) WHERE {
    ?item wdt:P31 wd:${cls} ; wdt:P154 ?logo ; rdfs:label ?name . FILTER(LANG(?name) = "en")
    OPTIONAL { ?item wdt:P452 ?i . ?i rdfs:label ?indL . FILTER(LANG(?indL) = "en") }
    OPTIONAL { ?item wdt:P17 ?c . ?c rdfs:label ?ctryL . FILTER(LANG(?ctryL) = "en") }
  } GROUP BY ?item ?name ?logo LIMIT 80000`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await fetch('https://query.wikidata.org/sparql', {
        method: 'POST',
        headers: { 'User-Agent': UA, 'Accept': 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'query=' + encodeURIComponent(q)
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      return j.results.bindings;
    } catch (e) {
      console.warn(`  ${cls} attempt ${attempt} failed: ${e.message}`);
      await sleep(5000 * attempt);
    }
  }
  return [];
}

const seen = new Map();
for (const [cls, label] of Object.entries(CLASSES)) {
  const rows = await query(cls);
  let added = 0;
  for (const b of rows) {
    const qid = +b.item.value.split('/Q').pop();
    if (!qid || seen.has(qid)) continue;
    const file = decodeURIComponent(b.logo.value.split('/Special:FilePath/').pop()).replace(/ /g, '_');
    if (!/\.(svg|png|jpe?g|gif|webp)$/i.test(file)) continue;
    const md5 = createHash('md5').update(file).digest('hex');
    seen.set(qid, [qid, b.name.value, file, md5.slice(0, 2), b.ind?.value || '', b.ctry?.value || '', label]);
    added++;
  }
  console.log(`${label}: ${rows.length} rows, ${added} new, total ${seen.size}`);
  await sleep(1500);
}

const all = [...seen.values()];
// Fixed shuffle so shard contents are mixed, not grouped by class.
let s = 1234567;
const rnd = () => (s = (s * 1103515245 + 12345) >>> 0) / 4294967296;
for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }

// ---------- Josh's featured list: look each brand up on Wikidata for a Commons logo ----------
const featured = JSON.parse(fs.readFileSync(new URL('./featured.json', import.meta.url)));
const labels = [...new Set(featured.flatMap(f => f.labels))];
const fq = `SELECT ?label ?item ?logo ?links ?alt WHERE {
  VALUES ?label { ${labels.map(l => JSON.stringify(l) + '@en').join(' ')} }
  { ?item rdfs:label ?label BIND(0 AS ?alt) } UNION { ?item skos:altLabel ?label BIND(1 AS ?alt) }
  ?item wdt:P154 ?logo ; wikibase:sitelinks ?links .
}`;
let hits = [];
for (let attempt = 1; attempt <= 3 && !hits.length; attempt++) {
  try {
    const r = await fetch('https://query.wikidata.org/sparql', { method: 'POST', headers: { 'User-Agent': UA, 'Accept': 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'query=' + encodeURIComponent(fq) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    hits = (await r.json()).results.bindings;
  } catch (e) { console.warn(`  featured lookup attempt ${attempt} failed: ${e.message}`); await sleep(5000 * attempt); }
}
const featuredOut = featured.map(f => {
  const cands = hits.filter(h => f.labels.includes(h.label.value)).sort((a, b) => (+a.alt.value - +b.alt.value) || (+b.links.value - +a.links.value));
  const out = { cat: f.cat, name: f.name, style: f.style, colors: f.colors, textures: f.textures, spec: f.spec, tagline: f.tagline };
  if (cands.length) {
    const b = cands[0];
    const qid = +b.item.value.split('/Q').pop();
    const file = decodeURIComponent(b.logo.value.split('/Special:FilePath/').pop()).replace(/ /g, '_');
    Object.assign(out, { q: qid, file, h: createHash('md5').update(file).digest('hex').slice(0, 2), wasInList: seen.has(qid) });
  }
  console.log(`FEATURED ${f.name}: ${out.q ? 'Q' + out.q + (out.wasInList ? ' already in list' : ' added') + ' file=' + out.file : 'no open logo file, notes only'}`);
  return out;
});

if (all.length < 100) { console.error('Too few brands, keeping build failed so the old data stays live'); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });
const shards = Math.ceil(all.length / SIZE);
for (let i = 0; i < shards; i++) fs.writeFileSync(path.join(OUT, `brands-${String(i).padStart(3, '0')}.json`), JSON.stringify(all.slice(i * SIZE, (i + 1) * SIZE)));
fs.writeFileSync(path.join(OUT, 'featured.json'), JSON.stringify(featuredOut));
fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify({ count: all.length, size: SIZE, shards, built: new Date().toISOString() }));
console.log(`Wrote ${all.length} brands in ${shards} shards`);
