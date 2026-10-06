/**
 * Sube el theme de la carpeta actual (la rama en la que estés) al Ghost LOCAL y lo activa.
 * También carga routes.yaml y redirects.yaml. Zip con las mismas exclusiones que el deploy real.
 *
 * Uso:  node scripts/ghost-local/subir-theme.js   (desde 421-web/)
 *   --sin-rutas  no toca routes.yaml / redirects.yaml
 *
 * Sólo habla con localhost: el deploy a producción sigue siendo el Action de main.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const LOCAL = process.env.LOCAL_URL || 'http://localhost:2368';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(LOCAL)) { console.error('Sólo localhost.'); process.exit(1); }
const RAIZ = path.resolve(__dirname, '..', '..');
const ZIP = path.join(os.tmpdir(), '421-theme-local.zip');

async function sesion() {
  const acc = Object.fromEntries(fs.readFileSync(path.join(os.homedir(), 'ghost-421-local', '.acceso-local'), 'utf8')
    .trim().split('\n').map((l) => l.split('=')));
  const r = await fetch(`${LOCAL}/ghost/api/admin/session/`, { method: 'POST',
    headers: { Origin: LOCAL, 'Content-Type': 'application/json' }, body: JSON.stringify({ username: acc.email, password: acc.password }) });
  if (!r.ok) throw new Error(`login local: HTTP ${r.status}`);
  return { Origin: LOCAL, Cookie: r.headers.get('set-cookie').split(';')[0] };
}

async function subir(h, endpoint, campo, archivo, tipo) {
  const form = new FormData();
  form.append(campo, new Blob([fs.readFileSync(archivo)], { type: tipo }), path.basename(archivo));
  const r = await fetch(`${LOCAL}/ghost/api/admin/${endpoint}`, { method: 'POST', headers: h, body: form });
  const t = await r.text();
  if (!r.ok) throw new Error(`${endpoint}: HTTP ${r.status} ${t.slice(0, 800)}`);
  return t;
}

(async () => {
  if (fs.existsSync(ZIP)) fs.unlinkSync(ZIP);
  execSync(`zip -qr ${ZIP} . -x ".git/*" "node_modules/*" ".github/*" "scripts/*" "testeo/*" "backups/*" "mockup-*.html" "*.zip" ".env"`, { cwd: RAIZ });
  const h = await sesion();
  const up = JSON.parse(await subir(h, 'themes/upload/', 'file', ZIP, 'application/zip'));
  const theme = up.themes[0];
  const errores = (theme.errors || []).length, avisos = (theme.warnings || []).length;
  console.log(`Theme subido: ${theme.name} (${errores} errores, ${avisos} avisos de gscan)`);
  for (const e of (theme.errors || []).slice(0, 10)) console.log('  ✗', e.rule || e.code, (e.failures || []).map((f) => f.ref).slice(0, 3).join(', '));
  const act = await fetch(`${LOCAL}/ghost/api/admin/themes/${theme.name}/activate/`, { method: 'PUT', headers: h });
  console.log(`Activado: HTTP ${act.status}`);
  if (!process.argv.includes('--sin-rutas')) {
    await subir(h, 'settings/routes/yaml/', 'routes', path.join(RAIZ, 'routes.yaml'), 'text/yaml');
    console.log('routes.yaml cargado');
    await subir(h, 'redirects/upload/', 'redirects', path.join(RAIZ, 'redirects.yaml'), 'text/yaml');
    console.log('redirects.yaml cargado');
  }
  console.log(`Listo: ${LOCAL}/es/`);
})().catch((e) => { console.error('✗', e.message); process.exit(1); });
