// Mis lecturas (v3.50.0). Sólo se carga con sesión iniciada (default.hbs, {{#if @member}}).
// Hace cinco cosas, todas contra el servicio de Render (webhook-hreflang/lecturas.js):
//   1. En una nota: mide hasta dónde se leyó y lo guarda (espaciado, no por evento).
//   2. En una nota: si la última vez quedó por la mitad, ofrece retomar.
//   3. En el menú: el ícono de libro con el desplegable de Mis lecturas.
//   4. En todo el sitio: marca las cards leídas o a medias, los pasos de una ruta
//      y el avance por ruta en la landing.
//   5. En /es/mis-lecturas/ y /en/my-reading/: el historial completo.
// Si el servicio no responde (o LECTURAS=off), no se muestra nada: la página
// funciona igual que sin esto.
(function () {
    if (window.__ml421) return;
    window.__ml421 = true;

    var API = 'https://webhook-hreflang.onrender.com/api/lecturas';
    var LEIDA = 90;
    var langMatch = window.location.pathname.match(/^\/([a-z]{2})\//);
    var lang = langMatch ? langMatch[1] : 'es';
    var PAGE_URL = lang === 'es' ? '/es/mis-lecturas/' : '/en/my-reading/';

    var T = {
        es: { titulo: 'Mis lecturas', seguir: 'Seguir leyendo', leidas: 'Leídas', ver: 'Ver todas mis lecturas', vacioCurso: 'No tenés notas a medio leer.', vacioLeidas: 'Todavía no terminaste ninguna nota.', cargando: 'Cargando…', error: 'No se pudo cargar. Probá de nuevo en un rato.', leida: 'Leída', leido: 'leído', quedaste: 'Te quedaste en el {n}%', retomar: 'Retomar', cerrar: 'Cerrar', deRuta: '{n} de {t} leídos' },
        en: { titulo: 'My reading', seguir: 'Keep reading', leidas: 'Read', ver: 'See all my reading', vacioCurso: 'Nothing half-read right now.', vacioLeidas: 'You haven’t finished any article yet.', cargando: 'Loading…', error: 'Couldn’t load. Try again in a while.', leida: 'Read', leido: 'read', quedaste: 'You left off at {n}%', retomar: 'Resume', cerrar: 'Close', deRuta: '{n} of {t} read' },
        pt: { titulo: 'Minhas leituras', seguir: 'Continuar lendo', leidas: 'Lidas', ver: 'Ver todas as minhas leituras', vacioCurso: 'Nenhum texto lido pela metade.', vacioLeidas: 'Você ainda não terminou nenhum texto.', cargando: 'Carregando…', error: 'Não foi possível carregar.', leida: 'Lido', leido: 'lido', quedaste: 'Você parou em {n}%', retomar: 'Retomar', cerrar: 'Fechar', deRuta: '{n} de {t} lidos' },
        fr: { titulo: 'Mes lectures', seguir: 'Reprendre la lecture', leidas: 'Lus', ver: 'Voir toutes mes lectures', vacioCurso: 'Aucun article en cours.', vacioLeidas: 'Vous n’avez encore terminé aucun article.', cargando: 'Chargement…', error: 'Chargement impossible.', leida: 'Lu', leido: 'lu', quedaste: 'Vous vous êtes arrêté à {n} %', retomar: 'Reprendre', cerrar: 'Fermer', deRuta: '{n} sur {t} lus' },
        zh: { titulo: '我的阅读', seguir: '继续阅读', leidas: '已读', ver: '查看全部阅读记录', vacioCurso: '没有读到一半的文章。', vacioLeidas: '你还没有读完任何文章。', cargando: '加载中…', error: '无法加载。', leida: '已读', leido: '已读', quedaste: '上次读到 {n}%', retomar: '继续', cerrar: '关闭', deRuta: '已读 {n}/{t}' },
        ja: { titulo: '読書履歴', seguir: '続きを読む', leidas: '読了', ver: 'すべての履歴を見る', vacioCurso: '途中の記事はありません。', vacioLeidas: 'まだ読み終えた記事はありません。', cargando: '読み込み中…', error: '読み込めませんでした。', leida: '読了', leido: '既読', quedaste: '前回は {n}% まで', retomar: '再開', cerrar: '閉じる', deRuta: '{t} 本中 {n} 本読了' },
        ko: { titulo: '내 독서', seguir: '이어 읽기', leidas: '읽음', ver: '전체 독서 기록 보기', vacioCurso: '읽다 만 글이 없습니다.', vacioLeidas: '아직 다 읽은 글이 없습니다.', cargando: '불러오는 중…', error: '불러오지 못했습니다.', leida: '읽음', leido: '읽음', quedaste: '{n}%에서 멈췄습니다', retomar: '이어 읽기', cerrar: '닫기', deRuta: '{t}개 중 {n}개 읽음' },
        tr: { titulo: 'Okumalarım', seguir: 'Okumaya devam et', leidas: 'Okunanlar', ver: 'Tüm okumalarımı gör', vacioCurso: 'Yarım kalan yazı yok.', vacioLeidas: 'Henüz bir yazıyı bitirmediniz.', cargando: 'Yükleniyor…', error: 'Yüklenemedi.', leida: 'Okundu', leido: 'okundu', quedaste: '%{n} noktasında kaldınız', retomar: 'Devam et', cerrar: 'Kapat', deRuta: '{t} yazıdan {n} okundu' }
    };
    var t = T[lang] || T.es;

    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    function track(name, label) {
        if (typeof gtag === 'function') gtag('event', name, { event_category: 'mis_lecturas', event_label: label || location.pathname });
    }
    window.ghostImg = window.ghostImg || function (url, w) {
        if (!url || url.indexOf('/content/images/') === -1) return url || '';
        if (url.indexOf('/content/images/size/') !== -1) return url;
        return url.replace('/content/images/', '/content/images/size/w' + w + '/format/webp/');
    };
    function hace(ts) {
        var s = Math.round(ts - Date.now() / 1000);
        var a = Math.abs(s);
        var u = a < 3600 ? ['minute', 60] : a < 86400 ? ['hour', 3600] : a < 2592000 ? ['day', 86400] : ['month', 2592000];
        try { return new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }).format(Math.round(s / u[1]), u[0]); }
        catch (e) { return ''; }
    }

    // --- sesión y API -------------------------------------------------------
    // El token de member lo firma Ghost y vence en minutos: se renueva a los 4.
    var tok = null, tokTs = 0;
    function token() {
        if (tok && Date.now() - tokTs < 240000) return Promise.resolve(tok);
        return fetch('/members/api/session', { credentials: 'same-origin' })
            .then(function (r) { return r.ok ? r.text() : ''; })
            .then(function (x) {
                x = (x || '').trim();
                if (!x) throw new Error('sin sesión');
                tok = x; tokTs = Date.now();
                return x;
            });
    }
    function api(path, method) {
        return token().then(function (k) {
            return fetch(API + path, { method: method || 'GET', headers: { 'Authorization': 'Bearer ' + k } });
        }).then(function (r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.json();
        });
    }
    // El progreso viaja como text/plain con el token adentro: así no hay preflight
    // CORS y sendBeacon puede mandarlo al cerrar la pestaña.
    function guardar(body, alCerrar) {
        var armarData = function (k) { return JSON.stringify({ token: k, id: body.id, slug: body.slug, pct: body.pct, pos: body.pos }); };
        if (alCerrar) {
            // Al cerrar no hay tiempo de pedir un token nuevo: va el que haya.
            if (!tok) return;
            var data = armarData(tok);
            if (navigator.sendBeacon && navigator.sendBeacon(API + '/progreso', new Blob([data], { type: 'text/plain' }))) return;
            fetch(API + '/progreso', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: data, keepalive: true }).catch(function () {});
            return;
        }
        token().then(function (k) {
            return fetch(API + '/progreso', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: armarData(k), keepalive: true });
        }).catch(function () {});
    }

    // --- mapa: el historial compacto, cacheado 2 minutos en la sesión -------
    var MAPA_KEY = 'ml421-mapa';
    var mapa = null;
    function armar(items) {
        var m = { bySlug: {}, byId: {}, items: items };
        items.forEach(function (x) {
            var e = { slug: x[0], pct: x[1], pos: x[2], ts: x[3], id: x[4] };
            m.bySlug[e.slug] = e; m.byId[e.id] = e;
        });
        return m;
    }
    function cargarMapa() {
        try {
            var c = JSON.parse(sessionStorage.getItem(MAPA_KEY) || 'null');
            if (c && Date.now() - c.ts < 120000) return Promise.resolve(armar(c.items));
        } catch (e) {}
        return api('/mapa').then(function (d) {
            try { sessionStorage.setItem(MAPA_KEY, JSON.stringify({ ts: Date.now(), items: d.items })); } catch (e) {}
            return armar(d.items);
        });
    }
    function tocarMapa(e) {
        if (!mapa) return;
        var prev = mapa.byId[e.id];
        var nuevo = [e.slug, Math.max(e.pct, prev ? prev.pct : 0), e.pos, Math.round(Date.now() / 1000), e.id];
        mapa.items = [nuevo].concat(mapa.items.filter(function (x) { return x[4] !== e.id; }));
        mapa = armar(mapa.items);
        try { sessionStorage.setItem(MAPA_KEY, JSON.stringify({ ts: Date.now(), items: mapa.items })); } catch (err) {}
    }

    // --- marcas en cards, pasos de ruta y landing de rutas ------------------
    function slugDe(href) {
        try {
            var u = new URL(href, location.origin);
            if (u.origin !== location.origin) return null;
            return u.pathname.replace(/\/+$/, '').split('/').pop().toLowerCase();
        } catch (e) { return null; }
    }
    function entrada(href) { var s = slugDe(href); return s && mapa ? mapa.bySlug[s] : null; }

    function marcar() {
        if (!mapa) return;
        var cards = document.querySelectorAll('a.pc:not([data-ml])');
        for (var i = 0; i < cards.length; i++) {
            var a = cards[i];
            a.setAttribute('data-ml', '');
            var e = entrada(a.getAttribute('href'));
            var cover = a.querySelector('.pc__cover');
            if (!e || e.pct < 5 || !cover) continue;
            if (e.pct >= LEIDA) {
                a.classList.add('ml-leida');
                cover.insertAdjacentHTML('beforeend', '<span class="ml-flag"><span class=\"ico-tilde\" aria-hidden=\"true\"></span> ' + esc(t.leida) + '</span>');
            } else {
                cover.insertAdjacentHTML('beforeend', '<span class="ml-flag ml-flag--curso">' + e.pct + '% ' + esc(t.leido) +
                    '</span><span class="ml-bar"><i style="width:' + e.pct + '%"></i></span>');
            }
        }
        var steps = document.querySelectorAll('.r421-steps a:not([data-ml])');
        for (var j = 0; j < steps.length; j++) {
            var s = steps[j];
            s.setAttribute('data-ml', '');
            var es = entrada(s.getAttribute('href'));
            if (es && es.pct >= LEIDA && !s.classList.contains('cur')) { s.classList.add('read'); s.innerHTML = '<span class="ico-tilde" aria-hidden="true"></span>'; }
        }
        // Panel de la ruta (rediseño C): las notas que ya leyó, aunque estén después de la actual, quedan tildadas.
        var items = document.querySelectorAll('.r421-panel li:not([data-ml]), .r421-list li:not([data-ml])');
        for (var k = 0; k < items.length; k++) {
            var li = items[k];
            li.setAttribute('data-ml', '');
            var link = li.querySelector('a.r421-tt');
            var el = link && entrada(link.getAttribute('href'));
            if (el && el.pct >= LEIDA) { li.classList.add('read', 'leido'); var c = li.querySelector('.r421-c, .r421-marca'); if (c) c.innerHTML = '<span class="ico-tilde" aria-hidden="true"></span>'; }
        }
        var secciones = document.querySelectorAll('.ruta-section');
        for (var n = 0; n < secciones.length; n++) {
            var sec = secciones[n];
            var total = sec.querySelectorAll('a.pc').length;
            var leidas = sec.querySelectorAll('a.pc.ml-leida').length;
            var cnt = sec.querySelector('.ruta-posts-count');
            if (!cnt || !total || !leidas) continue;
            var span = cnt.querySelector('.ml-ruta') || cnt.appendChild(document.createElement('span'));
            span.className = 'ml-ruta';
            span.textContent = ' · ' + t.deRuta.replace('{n}', leidas).replace('{t}', total);
        }
    }
    var pendiente = null;
    function observar() {
        if (!('MutationObserver' in window)) return;
        new MutationObserver(function () {
            if (pendiente) return;
            pendiente = setTimeout(function () { pendiente = null; marcar(); }, 150);
        }).observe(document.body, { childList: true, subtree: true });
    }

    // --- botón y desplegable en el menú ------------------------------------
    var ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<path d="M2 4h6a4 4 0 0 1 4 4v12a3 3 0 0 0-3-3H2z"/><path d="M22 4h-6a4 4 0 0 0-4 4v12a3 3 0 0 1 3-3h7z"/></svg>';
    var botones = [];
    function insertarBotones() {
        var lupas = document.querySelectorAll('.site-header [data-ghost-search]');
        for (var i = 0; i < lupas.length; i++) {
            var lupa = lupas[i];
            if (lupa.previousElementSibling && lupa.previousElementSibling.classList.contains('ml-btn')) continue;
            var b = document.createElement('button');
            b.type = 'button';
            b.className = 'nav-icon-btn ml-btn';
            b.setAttribute('aria-label', t.titulo);
            b.setAttribute('aria-haspopup', 'dialog');
            b.setAttribute('aria-expanded', 'false');
            b.innerHTML = ICON + '<span class="ml-dot" hidden></span>';
            b.addEventListener('click', alternar);
            lupa.parentNode.insertBefore(b, lupa);
            botones.push(b);
        }
    }
    function puntito() {
        if (!mapa) return;
        var mes = Date.now() / 1000 - 30 * 86400;
        var hay = mapa.items.some(function (x) { return x[1] >= 10 && x[1] < LEIDA && x[3] > mes; });
        botones.forEach(function (b) { b.querySelector('.ml-dot').hidden = !hay; });
    }

    var panel = null, scrim = null, abiertoDesde = null;
    function alternar(ev) {
        ev.stopPropagation();
        if (panel) { cerrar(); return; }
        abrir(ev.currentTarget);
    }
    function abrir(btn) {
        abiertoDesde = btn;
        var hoja = window.matchMedia('(max-width: 768px)').matches;
        panel = document.createElement('div');
        panel.className = 'ml-dd' + (hoja ? ' ml-dd--hoja' : '');
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-label', t.titulo);
        panel.innerHTML = (hoja ? '<div class="ml-grab"></div>' : '') +
            '<div class="ml-dd-h"><b>' + esc(t.titulo) + '</b><button type="button" class="ml-x" aria-label="' + esc(t.cerrar) + '">×</button></div>' +
            '<div class="ml-tabs" role="tablist"><button type="button" role="tab" class="on" data-tab="curso">' + esc(t.seguir) + '</button>' +
            '<button type="button" role="tab" data-tab="leidas">' + esc(t.leidas) + '</button></div>' +
            '<div class="ml-dd-list"></div>' +
            '<div class="ml-dd-f"><a class="ml-pill" href="' + PAGE_URL + '">' + esc(t.ver) + '</a></div>';
        if (hoja) {
            scrim = document.createElement('div');
            scrim.className = 'ml-scrim';
            scrim.addEventListener('click', cerrar);
            document.body.appendChild(scrim);
        } else {
            var r = btn.getBoundingClientRect();
            panel.style.top = Math.round(r.bottom + 10) + 'px';
            panel.style.right = Math.max(12, Math.round(window.innerWidth - r.right)) + 'px';
        }
        document.body.appendChild(panel);
        btn.setAttribute('aria-expanded', 'true');
        panel.querySelector('.ml-x').addEventListener('click', cerrar);
        panel.querySelector('.ml-tabs').addEventListener('click', function (e) {
            var b = e.target.closest('[data-tab]');
            if (!b) return;
            panel.querySelectorAll('.ml-tabs button').forEach(function (x) { x.classList.toggle('on', x === b); });
            cargarTab(b.getAttribute('data-tab'));
        });
        panel.addEventListener('click', function (e) { e.stopPropagation(); });
        document.addEventListener('click', cerrar);
        document.addEventListener('keydown', teclaEsc);
        cargarTab('curso');
        track('mis_lecturas_open');
    }
    function cerrar() {
        if (!panel) return;
        panel.remove(); panel = null;
        if (scrim) { scrim.remove(); scrim = null; }
        if (abiertoDesde) { abiertoDesde.setAttribute('aria-expanded', 'false'); abiertoDesde = null; }
        document.removeEventListener('click', cerrar);
        document.removeEventListener('keydown', teclaEsc);
    }
    function teclaEsc(e) { if (e.key === 'Escape') cerrar(); }

    function href(x) { return x.url + (x.pct < LEIDA && x.pos >= 5 ? '#ml-retomar' : ''); }
    function filaDd(x) {
        var img = window.ghostImg(x.img, 300);
        var meta = x.pct < LEIDA
            ? '<span class="ml-mini"><i style="width:' + x.pct + '%"></i></span>' + x.pct + '% · ' + esc(hace(x.ts))
            : '<span class="ico-tilde" aria-hidden="true"></span> ' + esc(t.leida) + ' · ' + esc(hace(x.ts));
        return '<a class="ml-item" href="' + esc(href(x)) + '">' +
            (img ? '<img src="' + esc(img) + '" alt="" loading="lazy">' : '<span class="ml-noimg"></span>') +
            '<span class="ml-item-b"><span class="ml-item-t">' + esc(x.t) + '</span><span class="ml-item-m">' + meta + '</span></span></a>';
    }
    function cargarTab(tab) {
        var box = panel && panel.querySelector('.ml-dd-list');
        if (!box) return;
        box.innerHTML = '<div class="ml-empty">' + esc(t.cargando) + '</div>';
        api('/lista?estado=' + tab + '&n=5').then(function (d) {
            if (!panel) return;
            box.innerHTML = d.items.length
                ? d.items.map(filaDd).join('')
                : '<div class="ml-empty">' + esc(tab === 'curso' ? t.vacioCurso : t.vacioLeidas) + '</div>';
        }).catch(function () {
            if (panel) box.innerHTML = '<div class="ml-empty">' + esc(t.error) + '</div>';
        });
    }

    // --- en una nota: medir, guardar y ofrecer retomar ----------------------
    function seguirNota(slot, texto) {
        var postId = slot.getAttribute('data-post-id');
        var slug = (slot.getAttribute('data-slug') || '').toLowerCase();
        if (!/^[0-9a-f]{24}$/.test(postId || '') || !slug) return;

        var inicio = Date.now(), max = 0, actual = { pct: 0, pos: 0 }, ultimo = { pct: -1, pos: -1, t: 0 };
        function medir() {
            var r = texto.getBoundingClientRect();
            var h = texto.offsetHeight || 1;
            var visto = (window.innerHeight - r.top) / h * 100;       // borde de abajo de la pantalla
            var pos = (window.innerHeight * 0.25 - r.top) / h * 100;  // un cuarto de pantalla abajo
            actual = { pct: Math.max(0, Math.min(100, visto)), pos: Math.max(0, Math.min(100, pos)) };
            if (actual.pct > max) max = actual.pct;
        }
        function intentar(alCerrar) {
            var transcurrido = Date.now() - inicio;
            if (transcurrido < (alCerrar ? 5000 : 8000) || max < 3) return;
            var cambio = Math.abs(Math.round(max) - ultimo.pct) >= 3 || Math.abs(Math.round(actual.pos) - ultimo.pos) >= 5;
            if (!cambio) return;
            if (!alCerrar && Date.now() - ultimo.t < 15000) return;
            var body = { id: postId, slug: slug, pct: Math.round(max), pos: Math.round(actual.pos) };
            ultimo = { pct: body.pct, pos: body.pos, t: Date.now() };
            tocarMapa(body);
            guardar(body, alCerrar);
        }
        var tick = false;
        window.addEventListener('scroll', function () {
            if (tick) return;
            tick = true;
            requestAnimationFrame(function () { tick = false; medir(); });
        }, { passive: true });
        medir();
        setInterval(function () { if (document.visibilityState === 'visible') intentar(false); }, 5000);
        document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') intentar(true); });
        window.addEventListener('pagehide', function () { intentar(true); });

        function retomar(pos) {
            var ir = function () {
                var r = texto.getBoundingClientRect();
                var y = r.top + window.scrollY + texto.offsetHeight * pos / 100 - window.innerHeight * 0.25;
                window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
            };
            ir();
            // Las imágenes lazy cambian el alto del texto mientras bajamos: segunda pasada.
            setTimeout(ir, 900);
        }
        return function (m) {
            var e = m.byId[postId];
            if (!e) return;
            if (location.hash === '#ml-retomar') {
                history.replaceState(null, '', location.pathname + location.search);
                if (e.pos >= 5) { retomar(e.pos); track('mis_lecturas_retomar', 'desplegable'); }
                return;
            }
            if (e.pos < 10 || e.pos > 90 || window.scrollY > 300) return;
            var toast = document.createElement('div');
            toast.className = 'ml-toast';
            toast.setAttribute('role', 'status');
            var arco = Math.round(94.2 * e.pos / 100);
            toast.innerHTML = '<svg width="34" height="34" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15" fill="none" stroke="currentColor" stroke-opacity=".2" stroke-width="4"/>' +
                '<circle cx="18" cy="18" r="15" fill="none" stroke="var(--amarillo)" stroke-width="4" stroke-dasharray="' + arco + ' 100" transform="rotate(-90 18 18)"/></svg>' +
                '<span class="ml-toast-b"><b>' + esc(t.quedaste.replace('{n}', e.pos)) + '</b><small>' + esc(hace(e.ts)) + '</small></span>' +
                '<button type="button" class="ml-go">' + esc(t.retomar) + '</button><button type="button" class="ml-x" aria-label="' + esc(t.cerrar) + '">×</button>';
            document.body.appendChild(toast);
            var sacar = function () { toast.classList.add('ml-out'); setTimeout(function () { toast.remove(); }, 250); };
            toast.querySelector('.ml-go').addEventListener('click', function () { sacar(); retomar(e.pos); track('mis_lecturas_retomar', 'aviso'); });
            toast.querySelector('.ml-x').addEventListener('click', sacar);
            setTimeout(function () {
                window.addEventListener('scroll', function f() {
                    if (actual.pos > e.pos - 5 || window.scrollY > 1200) { sacar(); window.removeEventListener('scroll', f); }
                }, { passive: true });
            }, 1000);
        };
    }

    // --- página del historial ------------------------------------------------
    var P = {
        es: { titulo: 'Mis lecturas', leidas: 'notas leídas', curso: 'a medio leer', tabCurso: 'A medio leer', tabLeidas: 'Leídas', mas: 'Cargar más', quitar: 'Quitar', retomar: 'Retomar', borrar: 'Borrar todo el historial', seguro: '¿Borrar todo tu historial de lectura? No se puede deshacer.', privado: 'Tu historial se guarda en tu cuenta y lo ves sólo vos.', vacioCurso: 'No tenés notas a medio leer.', vacioLeidas: 'Todavía no terminaste ninguna nota.', error: 'No se pudo cargar tu historial. Probá de nuevo en un rato.' },
        en: { titulo: 'My reading', leidas: 'articles read', curso: 'in progress', tabCurso: 'In progress', tabLeidas: 'Read', mas: 'Load more', quitar: 'Remove', retomar: 'Resume', borrar: 'Delete my whole history', seguro: 'Delete your whole reading history? This can’t be undone.', privado: 'Your history is saved to your account and only you can see it.', vacioCurso: 'Nothing half-read right now.', vacioLeidas: 'You haven’t finished any article yet.', error: 'Couldn’t load your history. Try again in a while.' }
    };
    function pagina(root) {
        var p = P[lang] || P.en;
        var fallback = document.getElementById('ml-page-anon');
        if (fallback) fallback.hidden = true;
        root.hidden = false;
        root.innerHTML = '<div class="ml-stats"><div><b id="ml-n-leidas">–</b><span>' + esc(p.leidas) + '</span></div><div><b id="ml-n-curso">–</b><span>' + esc(p.curso) + '</span></div></div>' +
            '<div class="ml-ptabs"><button type="button" class="ml-pill on" data-tab="curso">' + esc(p.tabCurso) + '</button><button type="button" class="ml-pill" data-tab="leidas">' + esc(p.tabLeidas) + '</button></div>' +
            '<div class="ml-plist"></div><div class="ml-pmore"></div>' +
            '<div class="ml-pfoot"><span>' + esc(p.privado) + '</span><button type="button" class="ml-del">' + esc(p.borrar) + '</button></div>';
        var list = root.querySelector('.ml-plist'), more = root.querySelector('.ml-pmore');
        var tab = 'curso', pag = 0, mesPrevio = null;
        var fmtMes;
        try { fmtMes = new Intl.DateTimeFormat(lang === 'es' ? 'es-AR' : 'en-US', { month: 'long', year: 'numeric' }); } catch (e) { fmtMes = null; }

        function fila(x) {
            var img = window.ghostImg(x.img, 300);
            var extra = '';
            if (tab === 'leidas' && fmtMes) {
                var mes = fmtMes.format(new Date(x.ts * 1000));
                if (mes !== mesPrevio) { extra = '<div class="ml-mes">' + esc(mes) + '</div>'; mesPrevio = mes; }
            }
            var meta = x.pct < LEIDA
                ? '<span class="ml-mini"><i style="width:' + x.pct + '%"></i></span>' + x.pct + '% · ' + esc(hace(x.ts))
                : '<span class="ico-tilde" aria-hidden="true"></span> ' + esc(t.leida) + ' · ' + esc(hace(x.ts)) + (x.rt ? ' · ' + x.rt + ' min' : '');
            return extra + '<div class="ml-prow" data-id="' + esc(x.id) + '">' +
                '<a href="' + esc(href(x)) + '" class="ml-pimg">' + (img ? '<img src="' + esc(img) + '" alt="" loading="lazy">' : '') + '</a>' +
                '<div class="ml-pb"><a href="' + esc(href(x)) + '" class="ml-pt">' + esc(x.t) + '</a><div class="ml-pm">' + meta + '</div></div>' +
                '<div class="ml-pa">' + (x.pct < LEIDA ? '<a href="' + esc(href(x)) + '" class="ml-act">' + esc(p.retomar) + ' ›</a>' : '') +
                '<button type="button" class="ml-quitar">' + esc(p.quitar) + '</button></div></div>';
        }
        function cargar(reset) {
            if (reset) { pag = 0; mesPrevio = null; list.innerHTML = '<div class="ml-empty">' + esc(t.cargando) + '</div>'; }
            more.innerHTML = '';
            api('/lista?estado=' + tab + '&n=20&pagina=' + pag).then(function (d) {
                document.getElementById('ml-n-leidas').textContent = d.resumen.leidas;
                document.getElementById('ml-n-curso').textContent = d.resumen.curso;
                if (reset) list.innerHTML = '';
                if (!d.items.length && reset) {
                    list.innerHTML = '<div class="ml-empty">' + esc(tab === 'curso' ? p.vacioCurso : p.vacioLeidas) + '</div>';
                    return;
                }
                list.insertAdjacentHTML('beforeend', d.items.map(fila).join(''));
                if ((pag + 1) * 20 < d.total) more.innerHTML = '<button type="button" class="ml-pill">' + esc(p.mas) + '</button>';
            }).catch(function () {
                list.innerHTML = '<div class="ml-empty">' + esc(p.error) + '</div>';
            });
        }
        root.querySelector('.ml-ptabs').addEventListener('click', function (e) {
            var b = e.target.closest('[data-tab]');
            if (!b || b.getAttribute('data-tab') === tab) return;
            tab = b.getAttribute('data-tab');
            root.querySelectorAll('.ml-ptabs button').forEach(function (x) { x.classList.toggle('on', x === b); });
            cargar(true);
        });
        more.addEventListener('click', function (e) { if (e.target.closest('button')) { pag++; cargar(false); } });
        list.addEventListener('click', function (e) {
            var b = e.target.closest('.ml-quitar');
            if (!b) return;
            var row = b.closest('.ml-prow'), id = row.getAttribute('data-id');
            row.classList.add('ml-out');
            api('/' + id, 'DELETE').then(function () {
                row.remove();
                try { sessionStorage.removeItem(MAPA_KEY); } catch (err) {}
            }).catch(function () { row.classList.remove('ml-out'); });
        });
        root.querySelector('.ml-del').addEventListener('click', function () {
            if (!window.confirm(p.seguro)) return;
            api('', 'DELETE').then(function () {
                try { sessionStorage.removeItem(MAPA_KEY); } catch (err) {}
                track('mis_lecturas_borrar_todo');
                cargar(true);
            });
        });
        cargar(true);
    }

    // --- arranque -----------------------------------------------------------
    function iniciar() {
        insertarBotones();
        // El token tiene que estar a mano antes de que se cierre la pestaña: el
        // último guardado sale por sendBeacon y ahí no hay tiempo de pedirlo.
        token().catch(function () {});
        var slot = document.getElementById('r421-band');
        var texto = document.querySelector('.rich-text');
        var alMapa = slot && texto ? seguirNota(slot, texto) : null;
        var page = document.getElementById('ml-page');
        if (page) pagina(page);
        cargarMapa().then(function (m) {
            mapa = m;
            marcar();
            observar();
            puntito();
            if (alMapa) alMapa(m);
        }).catch(function () {
            // Sin servicio o sin sesión: el botón no tiene nada que mostrar.
            botones.forEach(function (b) { b.remove(); });
            botones = [];
        });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
    else iniciar();
})();
