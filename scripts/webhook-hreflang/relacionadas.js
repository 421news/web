// Notas relacionadas v2 (2026-10-16). Reemplaza el TF-IDF de título + bajada.
//   - Texto: título (x3), tags públicos (x2), bajada (x2) y el cuerpo (primeras ~1200 palabras).
//   - Normaliza tildes, saca stopwords, un stemming liviano (plurales) y suma bigramas.
//   - Puntaje = coseno TF-IDF + 0,04 por tag público compartido (sin contar la sección) + 0,02 si comparten sección.
//   - Candidatas: mismo idioma, sin la propia nota ni sus #oculta / #satelite / wiki.
//   - Diversidad: como mucho 2 del mismo autor.
//   - Devuelve hasta 8 por nota: el theme muestra las primeras 4 que existan (si alguna se oculta después, sigue habiendo 4).
const SECCIONES = new Set(['cultura', 'tecnologia', 'juegos', 'vida-real', 'culture', 'tech', 'games', 'real-life']);
const EXCLUIR = new Set(['hash-oculta', 'hash-satelite', 'wiki']);
const MAX_POR_AUTOR = 2;
const N = 8;

const quitarTildes = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
function tokens(texto, stop) {
  const palabras = quitarTildes(texto.toLowerCase()).replace(/[^a-z0-9ñ\s]/g, ' ').split(/\s+/)
    .filter(w => w.length > 2 && !stop.has(w) && !/^\d+$/.test(w))
    .map(w => w.length > 4 ? w.replace(/(es|s)$/, '') : w);
  const out = palabras.slice();
  for (let i = 0; i + 1 < palabras.length; i++) out.push(palabras[i] + '_' + palabras[i + 1]);
  return out;
}

function textoDe(p) {
  const tags = (p.tags || []).filter(t => t.visibility === 'public').map(t => t.name).join(' ');
  const bajada = p.custom_excerpt || p.excerpt || '';
  const cuerpo = (p.plaintext || '').split(/\s+/).slice(0, 1200).join(' ');
  return [p.title, p.title, p.title, tags, tags, bajada, bajada, cuerpo].join(' ');
}

function vectores(docs) {
  const df = new Map();
  docs.forEach(d => new Set(d).forEach(t => df.set(t, (df.get(t) || 0) + 1)));
  const n = docs.length;
  return docs.map(d => {
    const tf = new Map();
    d.forEach(t => tf.set(t, (tf.get(t) || 0) + 1));
    const v = new Map();
    let norma = 0;
    for (const [t, c] of tf) {
      const dft = df.get(t);
      if (dft < 2 || dft > n * 0.5) continue; // términos únicos o demasiado comunes no ayudan
      const w = (1 + Math.log(c)) * Math.log(n / dft);
      v.set(t, w); norma += w * w;
    }
    norma = Math.sqrt(norma) || 1;
    for (const [t, w] of v) v.set(t, w / norma);
    return v;
  });
}
function coseno(a, b) {
  const [chico, grande] = a.size <= b.size ? [a, b] : [b, a];
  let s = 0;
  for (const [t, w] of chico) { const x = grande.get(t); if (x !== undefined) s += w * x; }
  return s;
}

// posts: de un solo idioma, con tags, primary_tag, primary_author, plaintext.
function calcular(posts, stop) {
  if (!posts.length) return {};
  const vecs = vectores(posts.map(p => tokens(textoDe(p), stop)));
  const tagsPub = posts.map(p => new Set((p.tags || []).filter(t => t.visibility === 'public' && !SECCIONES.has(t.slug)).map(t => t.slug)));
  const seccion = posts.map(p => p.primary_tag && p.primary_tag.slug);
  const autor = posts.map(p => p.primary_author && p.primary_author.slug);
  const elegible = posts.map(p => !(p.tags || []).some(t => EXCLUIR.has(t.slug)));
  const res = {};
  for (let i = 0; i < posts.length; i++) {
    const cands = [];
    for (let j = 0; j < posts.length; j++) {
      if (i === j || !elegible[j]) continue;
      let s = coseno(vecs[i], vecs[j]);
      if (s <= 0) continue;
      for (const t of tagsPub[i]) if (tagsPub[j].has(t)) s += 0.04;
      if (seccion[i] && seccion[i] === seccion[j]) s += 0.02;
      cands.push({ j, s });
    }
    cands.sort((a, b) => b.s - a.s);
    const porAutor = {};
    const lista = [];
    for (const c of cands) {
      const a = autor[c.j] || '?';
      if ((porAutor[a] || 0) >= MAX_POR_AUTOR) continue;
      porAutor[a] = (porAutor[a] || 0) + 1;
      lista.push(posts[c.j].slug);
      if (lista.length === N) break;
    }
    res[posts[i].slug] = lista;
  }
  return res;
}

module.exports = { calcular };
