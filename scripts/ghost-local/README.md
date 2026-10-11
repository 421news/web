# Ghost local para probar el theme

Un Ghost 6.69 en `~/ghost-421-local` (fuera de Dropbox), con SQLite y el contenido actual de 421.

**Pegarlo a producción**: Ghost Pro va un paso adelante de npm (2026-10-11: Pro 6.70, npm 6.69). Para actualizar: frenar Ghost, copiar `content/data/ghost-local.db` como backup y correr `ghost update <versión> --no-restart --no-prompt` (las migraciones corren solas al arrancar). Portal y el buscador (Sodo Search) salen del CDN con la versión que fija Ghost; `config.development.json` los fija a mano con la de producción (`portal.version`, `sodoSearch.version`): mirarla en el HTML de www.421.news (`cdn.jsdelivr.net/ghost/...@~X.Y`) y copiarla.
Sirve para probar el rediseño (rama `rediseno-c`) sin tocar el sitio. Armado el 2026-10-06.

## Levantarlo
```bash
source ~/.nvm/nvm.sh && nvm use 22          # Ghost 6 pide Node 22
cd ~/ghost-421-local && NODE_ENV=development node --max-old-space-size=12288 current/index.js
```
- Arrancar desde `~/ghost-421-local` (la raíz), no desde `current/`: desde ahí no encuentra la config y crea una base vacía.
- `ghost start` (modo local de ghost-cli) muere al cerrar la terminal que lo lanzó: usar el comando de arriba en una terminal que quede abierta.
- Admin: http://localhost:2368/ghost/ · usuario y contraseña en `~/ghost-421-local/.acceso-local` (sólo en esta compu).
- `config.development.json` tiene `security.staffDeviceVerification: false` (en local no hay mail para el código).

## Scripts (desde `421-web/`)
- `node scripts/ghost-local/importar.js` — trae posts, páginas, tags y autores de producción por la **Content API** (sólo lectura)
  y los carga con el importador de Ghost en tandas de 150 (todo junto se queda sin memoria). Nunca usa la clave de admin de producción.
- `node scripts/ghost-local/subir-theme.js` — zipea la carpeta (mismas exclusiones que el deploy), lo sube al Ghost local, lo activa
  y carga `routes.yaml` y `redirects.yaml`. `--sin-rutas` para no tocar las rutas.

## Detalles
- La clave pública de contenido del theme (`420da6…`) se asignó en la base local a la integración "Ghost Internal Frontend",
  para que el JS del theme (rutas, canon, homes intl, buscador) traiga datos. Es la clave pública que ya está en el theme.
- Las imágenes quedan apuntando a producción. Los miembros no se copian: crear de prueba desde el admin local.
- 🚨 `backups/421-backup/restore.js` apunta a PRODUCCIÓN por defecto: no usarlo para esto.
