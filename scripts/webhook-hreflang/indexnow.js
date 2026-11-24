'use strict';
/**
 * IndexNow (plan SEO 2026-11-23): avisa a Bing (y a Yandex, Seznam, Naver, que comparten el
 * protocolo) cada vez que se publica o se edita una nota, para que la indexen sin esperar al
 * rastreo. ChatGPT Search se apoya en el índice de Bing.
 *
 * Por qué acá y no con Crawler Hints de Cloudflare: www.421.news es un CNAME directo a Ghost Pro
 * (Fastly), sin el proxy de Cloudflare, así que Crawler Hints no ve ese tráfico.
 *
 * La clave tiene que poder leerse en https://www.421.news/{INDEXNOW_KEY}.txt: el archivo vive en
 * assets/{clave}.txt del theme y una regla de redirects.yaml lo sirve en la raíz (IndexNow sólo
 * acepta URLs que estén por debajo de la carpeta del archivo de clave, por eso no alcanza con
 * /assets/).
 *
 * Se prende con la env INDEXNOW_KEY en Render (+ deploy). Sin ella no hace nada.
 */
const KEY = process.env.INDEXNOW_KEY || '';
const HOST = 'www.421.news';
const recientes = new Map(); // url -> timestamp, para no mandar 5 veces la misma edición seguida
let ultimo = null;

async function avisar(urls) {
  if (!KEY) return { status: 'off' };
  const ahora = Date.now();
  const lista = urls.filter((u) => u && u.startsWith(`https://${HOST}/`) && !(recientes.get(u) > ahora - 10 * 60 * 1000));
  if (!lista.length) return { status: 'skip' };
  lista.forEach((u) => recientes.set(u, ahora));
  if (recientes.size > 500) for (const [u, t] of recientes) if (t < ahora - 3600 * 1000) recientes.delete(u);
  const r = await fetch('https://api.indexnow.org/indexnow', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ host: HOST, key: KEY, keyLocation: `https://${HOST}/${KEY}.txt`, urlList: lista }),
  });
  ultimo = { fecha: new Date().toISOString(), http: r.status, urls: lista.length };
  // 200/202 = recibido. 403 = no pudo validar la clave (revisar la regla de redirects.yaml). 422 = URL de otro host.
  if (r.status >= 300) console.error(`[indexnow] HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  else console.log(`[indexnow] ${r.status} ${lista.join(' ')}`);
  return ultimo;
}

function manejarWebhook(body) {
  const post = body && body.post && body.post.current;
  if (!post || post.status !== 'published' || !post.url) return Promise.resolve({ status: 'ignored' });
  return avisar([post.url]);
}

function estado() { return KEY ? { on: true, ultimo } : 'off'; }

module.exports = { avisar, manejarWebhook, estado };
