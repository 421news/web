// Navegación de rutas dentro de una nota (v3.49.0; vista del rediseño C).
// La carga partials/ruta-nav.hbs SOLO si la nota tiene algún tag interno #ruta-{id}.
// Pinta tres piezas:
//   1. la franja entre la cabecera y el texto (#r421-band)
//   2. la barra fija que la reemplaza cuando la franja sale de pantalla
//   3. la tarjeta "Seguí la ruta", antes de la tarjeta del autor (#r421-end)
//   y un panel con todos los textos que abren la cinta, la barra y la tarjeta.
// Membresía por tag (#ruta-{id}) y orden por rutas.json: la misma fuente que
// la landing (rutas.js). Si una nota está en dos rutas, gana la que el lector
// eligió en la landing (sessionStorage), y si no, la primera de rutas.json.
// Series (#serie-{id}, rutas.json → series): la misma navegación con rótulos de serie
// ("Episodio 2 de 6"), sin número ni landing propia. Una nota de una serie que además
// está en una ruta muestra la serie, salvo que el lector venga eligiendo esa ruta.
(function () {
    var slot = document.getElementById('r421-band');
    var endSlot = document.getElementById('r421-end');
    if (!slot) return;

    var CONTENT_KEY = '420da6f85b5cc903b347de9e33';
    var API_BASE = '/ghost/api/content';
    window.ghostImg = window.ghostImg || function (url, w) {
        if (!url || url.indexOf('/content/images/') === -1) return url || '';
        if (url.indexOf('/content/images/size/') !== -1) return url;
        return url.replace('/content/images/', '/content/images/size/w' + w + '/format/webp/');
    };

    var langMatch = window.location.pathname.match(/^\/([a-z]{2})\//);
    var lang = langMatch ? langMatch[1] : 'es';
    var isEN = lang === 'en';
    var isIntl = ['zh', 'ja', 'ko', 'tr', 'pt', 'fr'].indexOf(lang) !== -1;
    var LANG_HASH_TAGS = ['hash-en', 'hash-pt', 'hash-fr', 'hash-zh', 'hash-ja', 'hash-ko', 'hash-tr'];
    var ROUTES_URL = lang === 'en' ? '/en/routes/' : '/' + lang + '/rutas/';

    var T = {
        es: { route: 'Ruta', of: 'Texto {n} de {t}', next: 'Siguiente', prev: 'Anterior', all: 'Ver todas las rutas', short: 'Ver rutas', follow: 'Seguí la ruta', text: 'texto', here: 'Estás acá', done: 'Terminaste la ruta', suggest: 'Te sugerimos la siguiente:', see: 'Ver la ruta', texts: '{t} textos', last: 'Último texto de la ruta', keep: 'Seguir leyendo', allN: 'Ver los {t} textos', complete: 'completa', start: 'Empezar la ruta' },
        en: { route: 'Path', of: 'Text {n} of {t}', next: 'Next', prev: 'Previous', all: 'See all paths', short: 'All paths', follow: 'Keep going', text: 'text', here: 'You are here', done: 'You finished the path', suggest: 'Up next:', see: 'See the path', texts: '{t} texts', last: 'Last text of the path', keep: 'Keep reading', allN: 'See all {t} texts', complete: 'complete', start: 'Start the path' },
        pt: { route: 'Rota', of: 'Texto {n} de {t}', next: 'Próximo', prev: 'Anterior', all: 'Ver todas as rotas', short: 'Ver rotas', follow: 'Siga a rota', text: 'texto', here: 'Você está aqui', done: 'Você terminou a rota', suggest: 'Sugerimos a próxima:', see: 'Ver a rota', texts: '{t} textos', last: 'Último texto da rota', keep: 'Continuar lendo', allN: 'Ver os {t} textos', complete: 'completa', start: 'Começar a rota' },
        fr: { route: 'Parcours', of: 'Texte {n} sur {t}', next: 'Suivant', prev: 'Précédent', all: 'Voir tous les parcours', short: 'Parcours', follow: 'Continuez le parcours', text: 'texte', here: 'Vous êtes ici', done: 'Vous avez terminé le parcours', suggest: 'Nous vous suggérons le suivant :', see: 'Voir le parcours', texts: '{t} textes', last: 'Dernier texte du parcours', keep: 'Continuer la lecture', allN: 'Voir les {t} textes', complete: 'terminé', start: 'Commencer le parcours' },
        zh: { route: '路线', of: '第 {n} 篇，共 {t} 篇', next: '下一篇', prev: '上一篇', all: '查看所有路线', short: '所有路线', follow: '继续这条路线', text: '第', here: '当前位置', done: '你已读完这条路线', suggest: '推荐下一条：', see: '查看路线', texts: '共 {t} 篇', last: '本路线最后一篇', keep: '继续阅读', allN: '查看全部 {t} 篇', complete: '已完成', start: '开始这条路线' },
        ja: { route: 'ルート', of: '{t} 本中 {n} 本目', next: '次へ', prev: '前へ', all: 'すべてのルートを見る', short: 'ルート一覧', follow: 'ルートを続ける', text: '記事', here: '現在地', done: 'ルートを読み終えました', suggest: '次のおすすめ：', see: 'ルートを見る', texts: '全 {t} 本', last: 'ルート最後の記事', keep: '続きを読む', allN: '{t} 本すべて見る', complete: '完了', start: 'ルートを始める' },
        ko: { route: '루트', of: '{t}개 중 {n}번째', next: '다음', prev: '이전', all: '모든 루트 보기', short: '루트 목록', follow: '루트 계속하기', text: '글', here: '현재 위치', done: '루트를 완주했습니다', suggest: '다음 추천:', see: '루트 보기', texts: '글 {t}개', last: '루트의 마지막 글', keep: '계속 읽기', allN: '글 {t}개 모두 보기', complete: '완료', start: '루트 시작하기' },
        tr: { route: 'Rota', of: '{t} yazıdan {n}.', next: 'Sonraki', prev: 'Önceki', all: 'Tüm rotaları gör', short: 'Rotalar', follow: 'Rotaya devam et', text: 'yazı', here: 'Buradasınız', done: 'Rotayı bitirdiniz', suggest: 'Sıradaki öneri:', see: 'Rotayı gör', texts: '{t} yazı', last: 'Rotanın son yazısı', keep: 'Okumaya devam et', allN: '{t} yazının hepsi', complete: 'tamamlandı', start: 'Rotaya başla' }
    };
    var t = T[lang] || T.es;
    var TS = {
        es: { route: 'Serie', of: 'Episodio {n} de {t}', follow: 'Seguí la serie', text: 'episodio', done: 'Terminaste la serie', see: 'Ver la serie', texts: '{t} episodios', last: 'Último episodio de la serie', allN: 'Ver los {t} episodios', suggest: 'Para seguir, una ruta de lectura:' },
        en: { route: 'Series', of: 'Episode {n} of {t}', follow: 'Keep going', text: 'episode', done: 'You finished the series', see: 'See the series', texts: '{t} episodes', last: 'Last episode of the series', allN: 'See all {t} episodes', suggest: 'Up next, a reading path:' }
    };
    var esSerie = false;
    function rotulo(num) { return esSerie ? t.route : t.route + ' ' + num; }
    function of(n, total) { return t.of.replace('{n}', n).replace('{t}', total); }
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    function track(name, ruta) {
        if (typeof gtag === 'function') gtag('event', name, { event_category: 'rutas', event_label: ruta });
    }

    var tags = (slot.getAttribute('data-tags') || '').split(/\s+/);
    var rutaIds = tags.filter(function (s) { return s.indexOf('hash-ruta-') === 0; })
                      .map(function (s) { return s.slice('hash-ruta-'.length); });
    var serieIds = tags.filter(function (s) { return s.indexOf('hash-serie-') === 0; })
                       .map(function (s) { return s.slice('hash-serie-'.length); });
    if (!rutaIds.length && !serieIds.length) return;
    var currentSlug = (window.location.pathname.replace(/\/+$/, '').split('/').pop() || '').toLowerCase();

    function appendLangFilter(tagFilter) {
        if (lang === 'es') return tagFilter + '+' + LANG_HASH_TAGS.map(function (x) { return 'tag:-' + x; }).join('+');
        return tagFilter + '+tag:hash-' + lang;
    }
    function fetchRutaPosts(id, prefijo) {
        // Sin `fields`: pisaría el include de tags y hace falta codeinjection_head
        // para ordenar las notas EN (ver canonicalSlug).
        var url = API_BASE + '/posts/?key=' + CONTENT_KEY + '&include=authors,tags&limit=100&filter=' +
            encodeURIComponent(appendLangFilter('tag:hash-' + (prefijo || 'ruta') + '-' + id));
        return fetch(url).then(function (r) { return r.json(); }).then(function (d) { return d.posts || []; });
    }
    // Misma lógica que rutas.js: el orden vive en los slugs ES de rutas.json.
    function canonicalSlug(post, esSlugs) {
        // EN y las intl con slug en su idioma (desde webhook v2.21.0) traen el meta spanish-version.
        var m = /<meta\s+name="spanish-version"\s+content="([^"]+)"/.exec(post.codeinjection_head || '');
        if (isEN) return m ? m[1] : null;
        if (!isIntl) return post.slug;
        if (m) return m[1];
        for (var i = 0; i < esSlugs.length; i++) {
            var es = esSlugs[i];
            if (post.slug === es) return es;
            if (post.slug.indexOf(es) === 0 && /^-\d+$/.test(post.slug.slice(es.length))) return es;
        }
        return null;
    }
    function sortPosts(posts, esSlugs) {
        var order = {};
        esSlugs.forEach(function (s, i) { order[s] = i; });
        return posts.sort(function (a, b) {
            var ca = canonicalSlug(a, esSlugs), cb = canonicalSlug(b, esSlugs);
            var oa = (ca && order[ca] !== undefined) ? order[ca] : Infinity;
            var ob = (cb && order[cb] !== undefined) ? order[cb] : Infinity;
            if (oa !== ob) return oa - ob;
            return new Date(b.published_at) - new Date(a.published_at);
        });
    }

    // Rediseño C: segmentos (uno por texto), cinta bajo la cabecera, barra fija con el avance
    // del texto actual, panel con la lista y tarjeta "Seguí la ruta" al final.
    function segs(n, cur, conAvance) {
        var h = '<span class="r421-segs" role="img" aria-label="' + esc(of(Math.min(cur + 1, n), n)) + '">';
        for (var i = 0; i < n; i++) {
            h += '<span class="r421-seg' + (i < cur ? ' leido' : i === cur ? ' actual' : '') + '"' +
                (i === cur && conAvance ? ' data-avance' : '') + '></span>';
        }
        return h + '</span>';
    }

    var panel = null, panelBtns = [];
    function panelHtml(ruta, num, posts, cur) {
        var prev = posts[cur - 1], next = posts[cur + 1];
        return '<div class="r421-pcab"><span class="r421-k">' + esc(rotulo(num)) + ' · ' + esc(t.texts.replace('{t}', posts.length)) + '</span>' +
            '<b>' + esc(ruta.nombre) + '</b>' + segs(posts.length, cur) + '</div>' +
            '<ol>' + posts.map(function (p, i) {
                var cls = i < cur ? 'leido' : i === cur ? 'actual' : '';
                return '<li class="' + cls + '"><span class="r421-marca" aria-hidden="true">' + (i < cur ? '<span class="ico-tilde" aria-hidden="true"></span>' : i === cur ? '●' : i + 1) + '</span>' +
                    (i === cur ? '<span class="r421-tt" aria-current="page">' + esc(p.title) + '</span><small>' + esc(t.here) + '</small>'
                               : '<a class="r421-tt" href="' + esc(p.url) + '" data-r421="step">' + esc(p.title) + '</a><small>' + (p.reading_time ? p.reading_time + ' min' : '') + '</small>') +
                    '</li>';
            }).join('') + '</ol>' +
            '<div class="r421-ppie">' +
            (prev ? '<a class="r421-btn" href="' + esc(prev.url) + '" data-r421="prev">' + esc(t.prev) + '</a>' : '<span></span>') +
            (next ? '<a class="r421-btn lleno" href="' + esc(next.url) + '" data-r421="next">' + esc(t.next) + '</a>'
                  : '<a class="r421-btn lleno" href="' + ROUTES_URL + '" data-r421="all">' + esc(t.short) + '</a>') + '</div>';
    }
    var abridor = null;   // el botón que lo abrió: al cerrar con Esc el foco vuelve ahí, sin saltar
    function abrirPanel(btn) {
        var abrir = panel.hidden;
        panel.hidden = !abrir;
        panelBtns.forEach(function (b) { b.setAttribute('aria-expanded', abrir ? 'true' : 'false'); });
        if (!abrir) return;
        abridor = btn;
        // Abajo del botón si entra; si no (p. ej. "Ver los N textos" al final de la nota), arriba.
        var r = btn.getBoundingClientRect(), alto = panel.offsetHeight;
        var top = r.bottom + 8;
        if (top + alto > window.innerHeight - 12) top = Math.max(12, r.top - 8 - alto);
        panel.style.top = top + 'px';
        var f = panel.querySelector('a, [aria-current]');
        if (f && f.focus) f.focus({ preventScroll: true });
        track('ruta_panel_open', rutaElegida || '');
    }
    function armarPanel(ruta, num, posts, cur) {
        panel = document.createElement('div');
        panel.className = 'r421-panel';
        panel.id = 'r421-panel';
        panel.hidden = true;
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-label', rotulo(num) + ': ' + ruta.nombre);
        panel.innerHTML = panelHtml(ruta, num, posts, cur);
        document.body.appendChild(panel);
        document.addEventListener('click', function (e) {
            var b = e.target.closest && e.target.closest('[data-r421-panel]');
            if (b) { e.preventDefault(); abrirPanel(b); return; }
            if (!panel.hidden && !panel.contains(e.target)) abrirPanel(panelBtns[0]);
        });
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && !panel.hidden) { var a = abridor; abrirPanel(panelBtns[0]); if (a && a.focus) a.focus({ preventScroll: true }); }
        });
        document.addEventListener('c:cerrar-menus', function () { if (!panel.hidden) abrirPanel(panelBtns[0]); });
    }
    function botonPanel(cls, txt) {
        return '<button type="button" class="' + cls + '" data-r421-panel aria-controls="r421-panel" aria-expanded="false">' + esc(txt) + '</button>';
    }

    function renderBand(ruta, num, posts, cur) {
        var next = posts[cur + 1];
        slot.innerHTML = '<div class="r421-cinta"><div class="r421-cinta-in">' +
            '<div class="r421-nombre"><span class="r421-k">' + esc(rotulo(num)) + '</span>' +
            // La serie no tiene landing: el nombre lleva al primer episodio. En castellano cada ruta tiene su página.
            '<a href="' + esc(esSerie ? posts[0].url : lang === 'es' ? '/es/rutas/' + ruta.id + '/' : ROUTES_URL) + '" data-r421="all">' + esc(ruta.corto || ruta.nombre) + '</a></div>' +
            '<div class="r421-avance">' + segs(posts.length, cur) + '<span class="r421-pos">' + esc(of(cur + 1, posts.length)) + '</span></div>' +
            '<div class="r421-acciones">' +
            (next ? '<a class="r421-sig" href="' + esc(next.url) + '" title="' + esc(next.title) + '" data-r421="next">' + esc(t.next) + ': <b>' + esc(next.title) + '</b> ›</a>'
                  : '<span class="r421-pos">' + esc(t.last) + '</span>') +
            botonPanel('r421-btn', t.see) + '</div></div></div>';
        slot.hidden = false;

        var bar = document.createElement('div');
        bar.className = 'r421-fija';
        bar.innerHTML = '<div class="r421-fija-in"><span class="r421-k">' + esc(rotulo(num)) + '</span>' +
            '<span class="r421-fn">' + esc(ruta.corto || ruta.nombre) + '</span>' + segs(posts.length, cur, true) +
            '<span class="r421-pos">' + (cur + 1) + '/' + posts.length + '</span>' +
            botonPanel('r421-ver', t.see) + '</div>';
        bar.inert = true;
        document.body.appendChild(bar);
        armarPanel(ruta, num, posts, cur);
        panelBtns = [].slice.call(document.querySelectorAll('[data-r421-panel]'));

        var header = document.querySelector('.site-header');
        var cuerpo = document.querySelector('.rich-text, .gh-content, .post-content') || endSlot;
        var avance = bar.querySelector('[data-avance]');
        var ticking = false;
        function place() {
            ticking = false;
            // La nav se esconde con una transición de transform (hide-show-nav.js):
            // medir su borde a mitad de camino deja la barra flotando. Se lee la clase.
            var top = header && !header.classList.contains('nav-hidden') ? header.offsetHeight : 0;
            bar.style.top = top + 'px';
            var on = slot.getBoundingClientRect().bottom < top;
            bar.classList.toggle('on', on);
            bar.inert = !on;
            if (avance && cuerpo) {
                var r = cuerpo.getBoundingClientRect();
                var p = Math.max(0, Math.min(1, (window.innerHeight - r.top) / (r.height || 1)));
                avance.style.setProperty('--avance', Math.round(p * 100) + '%');
            }
        }
        window.addEventListener('scroll', function () {
            if (!ticking) { ticking = true; requestAnimationFrame(place); }
        }, { passive: true });
        window.addEventListener('resize', place);
        if (header && 'MutationObserver' in window) {
            new MutationObserver(place).observe(header, { attributes: true, attributeFilter: ['class'] });
        }
        place();
    }

    // Tarjeta de la nota que sigue: toda la tarjeta es el link (sin botón adentro).
    function nextCard(p, label) {
        var img = window.ghostImg(p.feature_image || '', 1000);
        var author = (window.nombresAutores ? window.nombresAutores(p, lang) : (p.primary_author && p.primary_author.name || '')).replace(/\s*🧙‍♂️/g, '');
        var ex = p.custom_excerpt || p.excerpt || '';
        if (ex.length > 180) ex = ex.slice(0, 177).replace(/\s+\S*$/, '') + '…';
        return '<a class="r421-next" href="' + esc(p.url) + '" data-r421="next">' +
            '<span class="r421-next-img">' + (img ? '<img src="' + esc(img) + '" alt="" loading="lazy">' : '') + '</span>' +
            '<span class="r421-next-b"><span class="r421-k">' + esc(label) + '</span>' +
            '<span class="r421-next-t">' + esc(p.title) + '</span>' +
            (ex ? '<span class="r421-next-x">' + esc(ex) + '</span>' : '') +
            '<span class="r421-next-a">' + esc(author) + (p.reading_time ? ' · ' + p.reading_time + ' min' : '') + '</span></span></a>';
    }

    // Navegación del pie: flecha atrás, un casillero por texto (cada uno lleva a su nota) y flecha
    // adelante. Reemplaza a los botones "Seguir leyendo" / "Ver los N textos" / "Ver todas las rutas".
    function navFin(ruta, posts, cur, sig) {
        function flecha(p, dir, etiqueta) {
            if (!p) return '<span class="r421-flecha vacia" aria-hidden="true"></span>';
            return '<a class="r421-flecha r421-flecha-' + dir + '" href="' + esc(p.url) + '" data-r421="' + dir + '" title="' + esc(p.title) + '" aria-label="' + esc(etiqueta + ': ' + p.title) + '"></a>';
        }
        var pasos = posts.map(function (p, i) {
            var cls = 'r421-paso' + (i < cur ? ' leido' : i === cur ? ' actual' : '');
            var lab = esSerie ? p.title : of(i + 1, posts.length) + ': ' + p.title;   // en la serie el título ya dice el episodio
            return i === cur
                ? '<span class="' + cls + '" aria-current="page" title="' + esc(t.here) + '"><span class="sr-only">' + esc(lab) + '</span></span>'
                : '<a class="' + cls + '" href="' + esc(p.url) + '" data-r421="step" title="' + esc(p.title) + '" aria-label="' + esc(lab) + '"></a>';
        }).join('');
        return '<nav class="r421-nav" aria-label="' + esc(ruta.nombre) + '">' + flecha(posts[cur - 1], 'prev', t.prev) +
            '<div class="r421-pasos">' + pasos + '</div>' + flecha(sig, 'next', t.next) + '</nav>';
    }

    function renderEnd(ruta, num, posts, cur, nextRuta) {
        if (!endSlot) return;
        var next = posts[cur + 1], html;
        if (next) {
            var tag = (next.primary_tag && next.primary_tag.visibility === 'public' && next.primary_tag.name) || (t.text + ' ' + (cur + 2));
            html = '<div class="r421-fin"><div class="r421-fcab"><div><span class="r421-k">' + esc(t.follow) + ' · ' + esc(of(cur + 2, posts.length)) + '</span>' +
                '<h2>' + esc(ruta.nombre) + '</h2></div></div>' +
                nextCard(next, tag) + navFin(ruta, posts, cur, next) + '</div>';
        } else {
            html = '<div class="r421-fin terminada"><span class="r421-k">' + esc(rotulo(num)) + ' · ' + esc(t.complete) + '</span>' +
                '<h2>' + esc(t.done) + ': ' + esc(ruta.nombre) + '</h2>' +
                (nextRuta && nextRuta.posts[0] ? '<p class="r421-ts">' + esc(t.suggest) + '</p>' +
                    nextCard(nextRuta.posts[0], (T[lang] || T.es).route + ' ' + nextRuta.num + ' · ' + nextRuta.ruta.nombre) : '') +
                navFin(ruta, posts, cur, nextRuta && nextRuta.posts[0]) + '</div>';
        }
        endSlot.innerHTML = html;
        panelBtns = [].slice.call(document.querySelectorAll('[data-r421-panel]'));

        if ('IntersectionObserver' in window) {
            // Mientras la tarjeta está a la vista, el pill fijo "Suscribite" de mobile
            // no se le monta encima.
            var pill = document.getElementById('hero-mobile-subscribe-button');
            var seen = false;
            new IntersectionObserver(function (entries) {
                var vis = entries[0].isIntersecting;
                if (pill && vis) pill.classList.add('nav-hidden');
                if (vis && !seen) { seen = true; track(next ? 'ruta_end_view' : 'ruta_complete_view', ruta.id); }
            }, { threshold: 0.3 }).observe(endSlot);
        }
    }

    // Medición: un solo listener para las tres piezas.
    document.addEventListener('click', function (e) {
        var a = e.target.closest && e.target.closest('[data-r421]');
        if (!a) return;
        track('ruta_' + a.getAttribute('data-r421') + '_click', rutaElegida || '');
    });

    var rutaElegida = null;
    var jsonUrl = slot.getAttribute('data-json') || '/assets/data/rutas.json';
    var css = slot.getAttribute('data-css');
    var cssReady = new Promise(function (resolve) {
        if (!css) return resolve();
        var l = document.createElement('link');
        l.rel = 'stylesheet'; l.href = css;
        l.onload = l.onerror = resolve;
        document.head.appendChild(l);
    });

    fetch(jsonUrl).then(function (r) { return r.json(); }).then(function (data) {
        var rutasEs = data.rutas || [];
        var rutasLang = (lang !== 'es' && data['rutas_' + lang]) || rutasEs;
        var candidatas = rutasEs.map(function (r, i) { return i; })
            .filter(function (i) { return rutaIds.indexOf(rutasEs[i].id) !== -1; });
        var seriesEs = data.series || [];
        var seriesLang = (lang !== 'es' && data['series_' + lang]) || seriesEs;
        var si = -1;
        seriesEs.forEach(function (x, i) { if (si === -1 && serieIds.indexOf(x.id) !== -1) si = i; });
        if (!candidatas.length && si === -1) return;
        var pref = null;
        try { pref = sessionStorage.getItem('r421-ruta'); } catch (err) {}
        var idx = candidatas.length ? candidatas[0] : -1;
        var elegida = false;
        candidatas.forEach(function (i) { if (rutasEs[i].id === pref) { idx = i; elegida = true; } });

        var rutaEs, ruta, num, prefijo;
        if (si !== -1 && !elegida) {
            esSerie = true;
            var tl = TS[lang] || TS.en;
            var mezcla = {};
            Object.keys(t).forEach(function (k) { mezcla[k] = t[k]; });
            Object.keys(tl).forEach(function (k) { mezcla[k] = tl[k]; });
            t = mezcla;
            rutaEs = seriesEs[si];
            // `corto` va en la franja y la barra fija, donde el nombre completo no entra en una línea.
            ruta = { id: rutaEs.id, nombre: (seriesLang[si] || rutaEs).nombre, corto: (seriesLang[si] || rutaEs).corto };
            num = 0; prefijo = 'serie';
            rutaElegida = 'serie-' + ruta.id;
        } else {
            rutaEs = rutasEs[idx];
            ruta = { id: rutaEs.id, nombre: (rutasLang[idx] || rutaEs).nombre, tesis: (rutasLang[idx] || rutaEs).tesis };
            num = idx + 1; prefijo = 'ruta';
            rutaElegida = ruta.id;
        }

        return fetchRutaPosts(ruta.id, prefijo).then(function (posts) {
            posts = sortPosts(posts, rutaEs.slugs || []);
            // En la serie todos los títulos repiten el nombre: en la navegación va sólo "Episodio N: …".
            if (esSerie) posts.forEach(function (p) { p.title = String(p.title).replace(/^.*?[-–—]\s*(?=(Episodio|Episode)\b)/i, ''); });
            if (posts.length < 2) return;   // p. ej. la serie en un idioma con un solo episodio traducido
            var cur = -1;
            posts.forEach(function (p, i) { if (p.slug.toLowerCase() === currentSlug) cur = i; });
            if (cur === -1) return;
            var nextRutaP = Promise.resolve(null);
            // Al terminar: la ruta siguiente o, en una serie, la ruta que indica su `sigue`.
            var ni = esSerie ? rutasEs.map(function (r) { return r.id; }).indexOf(rutaEs.sigue) : (idx + 1) % rutasEs.length;
            if (cur === posts.length - 1 && ni !== -1 && (esSerie || rutasEs.length > 1)) {
                nextRutaP = fetchRutaPosts(rutasEs[ni].id).then(function (np) {
                    return { num: ni + 1, ruta: rutasLang[ni] || rutasEs[ni], posts: sortPosts(np, rutasEs[ni].slugs || []) };
                }).catch(function () { return null; });
            }
            return Promise.all([nextRutaP, cssReady]).then(function (res) {
                renderBand(ruta, num, posts, cur);
                renderEnd(ruta, num, posts, cur, res[0]);
            });
        });
    }).catch(function () {});
})();
