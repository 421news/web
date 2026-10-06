// Navegación de rutas dentro de una nota (v3.49.0).
// La carga partials/ruta-nav.hbs SOLO si la nota tiene algún tag interno #ruta-{id}.
// Pinta tres piezas:
//   1. la franja entre la cabecera y el texto (#r421-band)
//   2. la barra fija que la reemplaza cuando la franja sale de pantalla
//   3. la tarjeta "Seguí la ruta", antes de la tarjeta del autor (#r421-end)
// Membresía por tag (#ruta-{id}) y orden por rutas.json: la misma fuente que
// la landing (rutas.js). Si una nota está en dos rutas, gana la que el lector
// eligió en la landing (sessionStorage), y si no, la primera de rutas.json.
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
        es: { route: 'Ruta', of: 'Texto {n} de {t}', next: 'Siguiente', prev: 'Anterior', all: 'Ver todas las rutas', short: 'Ver rutas', follow: 'Seguí la ruta', text: 'texto', here: 'Estás acá', done: 'Terminaste la ruta', suggest: 'Te sugerimos la siguiente:' },
        en: { route: 'Path', of: 'Text {n} of {t}', next: 'Next', prev: 'Previous', all: 'See all paths', short: 'All paths', follow: 'Keep going', text: 'text', here: 'You are here', done: 'You finished the path', suggest: 'Up next:' },
        pt: { route: 'Rota', of: 'Texto {n} de {t}', next: 'Próximo', prev: 'Anterior', all: 'Ver todas as rotas', short: 'Ver rotas', follow: 'Siga a rota', text: 'texto', here: 'Você está aqui', done: 'Você terminou a rota', suggest: 'Sugerimos a próxima:' },
        fr: { route: 'Parcours', of: 'Texte {n} sur {t}', next: 'Suivant', prev: 'Précédent', all: 'Voir tous les parcours', short: 'Parcours', follow: 'Continuez le parcours', text: 'texte', here: 'Vous êtes ici', done: 'Vous avez terminé le parcours', suggest: 'Nous vous suggérons le suivant :' },
        zh: { route: '路线', of: '第 {n} 篇，共 {t} 篇', next: '下一篇', prev: '上一篇', all: '查看所有路线', short: '所有路线', follow: '继续这条路线', text: '第', here: '当前位置', done: '你已读完这条路线', suggest: '推荐下一条：' },
        ja: { route: 'ルート', of: '{t} 本中 {n} 本目', next: '次へ', prev: '前へ', all: 'すべてのルートを見る', short: 'ルート一覧', follow: 'ルートを続ける', text: '記事', here: '現在地', done: 'ルートを読み終えました', suggest: '次のおすすめ：' },
        ko: { route: '루트', of: '{t}개 중 {n}번째', next: '다음', prev: '이전', all: '모든 루트 보기', short: '루트 목록', follow: '루트 계속하기', text: '글', here: '현재 위치', done: '루트를 완주했습니다', suggest: '다음 추천:' },
        tr: { route: 'Rota', of: '{t} yazıdan {n}.', next: 'Sonraki', prev: 'Önceki', all: 'Tüm rotaları gör', short: 'Rotalar', follow: 'Rotaya devam et', text: 'yazı', here: 'Buradasınız', done: 'Rotayı bitirdiniz', suggest: 'Sıradaki öneri:' }
    };
    var t = T[lang] || T.es;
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
    if (!rutaIds.length) return;
    var currentSlug = (window.location.pathname.replace(/\/+$/, '').split('/').pop() || '').toLowerCase();

    function appendLangFilter(tagFilter) {
        if (lang === 'es') return tagFilter + '+' + LANG_HASH_TAGS.map(function (x) { return 'tag:-' + x; }).join('+');
        return tagFilter + '+tag:hash-' + lang;
    }
    function fetchRutaPosts(id) {
        // Sin `fields`: pisaría el include de tags y hace falta codeinjection_head
        // para ordenar las notas EN (ver canonicalSlug).
        var url = API_BASE + '/posts/?key=' + CONTENT_KEY + '&include=authors&limit=100&filter=' +
            encodeURIComponent(appendLangFilter('tag:hash-ruta-' + id));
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

    function steps(posts, cur, rutaId) {
        return '<span class="r421-steps">' + posts.map(function (p, i) {
            return '<a href="' + esc(p.url) + '" class="' + (i === cur ? 'cur' : '') + '" title="' + esc(p.title) +
                '" data-r421="step" data-ruta="' + esc(rutaId) + '">' + (i + 1) + '</a>';
        }).join('') + '</span>';
    }

    function renderBand(ruta, num, posts, cur) {
        var next = posts[cur + 1];
        var nextHtml = next
            ? '<a class="r421-nx" href="' + esc(next.url) + '" data-r421="next">' + esc(t.next) + ': <b>' + esc(next.title) + '</b> ›</a>'
            : '';
        slot.innerHTML = '<div class="r421-band"><div class="r421-band-in">' +
            '<span class="r421-k">' + esc(t.route) + ' ' + num + '</span>' +
            '<a class="r421-n" href="' + ROUTES_URL + '" data-r421="all">' + esc(ruta.nombre) + '</a>' +
            steps(posts, cur, ruta.id) +
            '<span class="r421-pos">' + esc(of(cur + 1, posts.length)) + '</span>' +
            '<span class="r421-sp"></span>' + nextHtml +
            '<a class="r421-pill" href="' + ROUTES_URL + '" data-r421="all">' + esc(t.short) + '</a>' +
            '</div></div>';
        slot.hidden = false;

        var prev = posts[cur - 1];
        var bar = document.createElement('div');
        bar.className = 'r421-sticky';
        bar.setAttribute('aria-hidden', 'true');
        bar.innerHTML = '<span class="r421-k">' + esc(t.route) + ' ' + num + '</span>' +
            '<span class="r421-n">' + esc(ruta.nombre) + '</span>' + steps(posts, cur, ruta.id) +
            '<span class="r421-sp"></span>' +
            (prev ? '<a class="r421-nx r421-prv" href="' + esc(prev.url) + '" data-r421="prev">‹ ' + esc(t.prev) + '</a>' : '') +
            (next ? '<a class="r421-nx" href="' + esc(next.url) + '" data-r421="next">' + esc(t.next) + ' ›</a>' : '') +
            '<span class="r421-bar" style="width:' + Math.round((cur + 1) / posts.length * 100) + '%"></span>';
        document.body.appendChild(bar);

        var header = document.querySelector('.site-header');
        var ticking = false;
        function place() {
            ticking = false;
            // La nav se esconde con una transición de transform (hide-show-nav.js):
            // medir su borde a mitad de camino deja la barra flotando. Se lee la clase.
            var top = header && !header.classList.contains('nav-hidden') ? header.offsetHeight : 0;
            bar.style.top = top + 'px';
            var on = slot.getBoundingClientRect().bottom < top;
            bar.classList.toggle('on', on);
            bar.setAttribute('aria-hidden', on ? 'false' : 'true');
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

    function nextCard(p, label) {
        var img = window.ghostImg(p.feature_image || '', 600);
        var author = (p.primary_author && p.primary_author.name || '').replace(/\s*🧙‍♂️/, '');
        return '<a class="r421-next" href="' + esc(p.url) + '" data-r421="next">' +
            (img ? '<img src="' + esc(img) + '" alt="" loading="lazy">' : '') +
            '<span class="r421-next-b"><span class="r421-next-l">' + esc(label) + '</span>' +
            '<span class="r421-next-t">' + esc(p.title) + '</span>' +
            '<span class="r421-next-a">' + esc(author) + (p.reading_time ? ' · ' + p.reading_time + ' min' : '') + '</span></span></a>';
    }
    function list(posts, cur) {
        return '<ol class="r421-list">' + posts.map(function (p, i) {
            return '<li class="' + (i === cur ? 'cur' : '') + '"><span class="r421-c">' + (i + 1) + '</span>' +
                (i === cur ? '<span class="r421-tt">' + esc(p.title) + '</span><span class="r421-here">' + esc(t.here) + '</span>'
                           : '<a class="r421-tt" href="' + esc(p.url) + '" data-r421="step">' + esc(p.title) + '</a>') + '</li>';
        }).join('') + '</ol>';
    }

    function renderEnd(ruta, num, posts, cur, nextRuta) {
        if (!endSlot) return;
        var prev = posts[cur - 1], next = posts[cur + 1];
        var head = '<div class="r421-k">' + esc(t.route) + ' ' + num + ' · ' + esc(of(cur + 1, posts.length)) + '</div>' +
            '<h3 class="r421-h">' + esc(ruta.nombre) + '</h3><p class="r421-ts">' + esc(ruta.tesis) + '</p>';
        var foot = '<div class="r421-foot">' +
            (prev ? '<a class="r421-prev" href="' + esc(prev.url) + '" data-r421="prev">‹ ' + esc(t.prev) + ': ' + esc(prev.title) + '</a>' : '<span></span>') +
            '<a class="r421-pill" href="' + ROUTES_URL + '" data-r421="all">' + esc(t.all) + '</a></div>';
        var body;
        if (next) {
            body = '<div class="r421-grid">' + nextCard(next, t.follow + ' · ' + t.text + ' ' + (cur + 2)) + list(posts, cur) + '</div>';
        } else {
            head = '<div class="r421-k">' + esc(t.route) + ' ' + num + '</div><h3 class="r421-h">' + esc(t.done) + ': ' + esc(ruta.nombre) + '</h3>' +
                '<p class="r421-ts">' + esc(t.suggest) + '</p>';
            body = nextRuta && nextRuta.posts[0]
                ? '<div class="r421-grid">' + nextCard(nextRuta.posts[0], t.route + ' ' + nextRuta.num + ' · ' + nextRuta.ruta.nombre) +
                  '<div><p class="r421-ts">' + esc(nextRuta.ruta.tesis) + '</p>' + list(nextRuta.posts.slice(0, 5), -1) + '</div></div>'
                : '';
        }
        endSlot.innerHTML = '<div class="r421-card"><div class="r421-in">' + head + body + foot + '</div></div>';

        if ('IntersectionObserver' in window) {
            // Mientras la tarjeta está a la vista, el pill fijo "Sumate" de mobile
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
        if (!candidatas.length) return;
        var pref = null;
        try { pref = sessionStorage.getItem('r421-ruta'); } catch (err) {}
        var idx = candidatas[0];
        candidatas.forEach(function (i) { if (rutasEs[i].id === pref) idx = i; });
        var rutaEs = rutasEs[idx];
        var ruta = { id: rutaEs.id, nombre: (rutasLang[idx] || rutaEs).nombre, tesis: (rutasLang[idx] || rutaEs).tesis };
        rutaElegida = ruta.id;

        return fetchRutaPosts(ruta.id).then(function (posts) {
            posts = sortPosts(posts, rutaEs.slugs || []);
            var cur = -1;
            posts.forEach(function (p, i) { if (p.slug.toLowerCase() === currentSlug) cur = i; });
            if (cur === -1) return;
            var nextRutaP = Promise.resolve(null);
            if (cur === posts.length - 1 && rutasEs.length > 1) {
                var ni = (idx + 1) % rutasEs.length;
                nextRutaP = fetchRutaPosts(rutasEs[ni].id).then(function (np) {
                    return { num: ni + 1, ruta: rutasLang[ni] || rutasEs[ni], posts: sortPosts(np, rutasEs[ni].slugs || []) };
                }).catch(function () { return null; });
            }
            return Promise.all([nextRutaP, cssReady]).then(function (res) {
                renderBand(ruta, idx + 1, posts, cur);
                renderEnd(ruta, idx + 1, posts, cur, res[0]);
            });
        });
    }).catch(function () {});
})();
