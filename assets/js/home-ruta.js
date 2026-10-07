(function () {
    var CONTENT_KEY = '420da6f85b5cc903b347de9e33';
    var API_BASE = '/ghost/api/content';

    var container = document.getElementById('home-ruta-container');
    if (!container) return;

    var lang = container.getAttribute('data-lang') || 'es';
    var JSON_PATH = container.getAttribute('data-json') || '/assets/data/rutas.json';

    fetch(JSON_PATH)
        .then(function (r) { return r.json(); })
        .then(function (data) {
            var rutasKey = 'rutas';
            if (lang !== 'es') {
                var tryKey = 'rutas_' + lang;
                if (data[tryKey]) rutasKey = tryKey;
            }
            var rutas = data[rutasKey];
            if (!rutas || !rutas.length) return;

            var weekIndex = (Math.floor(Date.now() / (7 * 24 * 60 * 60 * 1000)) + 5) % rutas.length;
            var ruta = rutas[weekIndex];

            // La MEMBRESÍA de cada ruta vive en el tag interno #ruta-{id} de Ghost; los
            // slugs del JSON son solo el ORDEN. Antes esto leía `ruta.slugs` como si fuera
            // la lista de notas, así que la home seguía mostrando rutas viejas mientras
            // /es/rutas/ —que sí consulta el tag— mostraba las actuales. Mismo criterio
            // que rutas.js: una sola fuente de verdad, el tag.
            var esSlugs = ruta.slugs || [];
            var orden = {};
            esSlugs.forEach(function (sl, i) { orden[sl] = i; });

            var LANG_HASH = ['hash-en','hash-zh','hash-ja','hash-ko','hash-tr','hash-pt','hash-fr'];
            var filtro = 'tag:hash-ruta-' + ruta.id;
            if (lang === 'es') {
                filtro += '+' + LANG_HASH.map(function (t) { return 'tag:-' + t; }).join('+');
            } else {
                filtro += '+tag:hash-' + lang;
            }

            // El slug traducido lleva sufijo numérico (-2, -3...); se normaliza para poder
            // ordenarlo contra la lista en español.
            function slugCanonico(p) {
                if (orden[p.slug] !== undefined) return p.slug;
                // Las traducciones con slug propio (EN, e intl desde webhook v2.21.0) traen el slug ES en un meta.
                var m = /<meta\s+name="spanish-version"\s+content="([^"]+)"/.exec(p.codeinjection_head || '');
                if (m) return m[1];
                for (var i = 0; i < esSlugs.length; i++) {
                    var base = esSlugs[i];
                    if (p.slug.indexOf(base) === 0 && /^-\d+$/.test(p.slug.slice(base.length))) return base;
                }
                return null;
            }

            var fetchPromise = fetch(API_BASE + '/posts/?key=' + CONTENT_KEY + '&include=tags,authors&limit=all&filter=' + encodeURIComponent(filtro), { headers: { 'Accept-Version': 'v5.0' } })
                .then(function (r) { return r.json(); })
                .then(function (d) {
                    var posts = d.posts || [];
                    posts.sort(function (a, b) {
                        var ca = slugCanonico(a), cb = slugCanonico(b);
                        var oa = (ca && orden[ca] !== undefined) ? orden[ca] : Infinity;
                        var ob = (cb && orden[cb] !== undefined) ? orden[cb] : Infinity;
                        if (oa !== ob) return oa - ob;
                        return new Date(b.published_at) - new Date(a.published_at);
                    });
                    return posts;
                });

            return fetchPromise.then(function (posts) {

                    var i18n = {
                        es: { texts: 'textos', eyebrow: 'Esta semana', title: 'Rutas de lectura', sub: 'Si esta es tu primera vez en 421 ac\u00e1 ten\u00e9s un camino por d\u00F3nde empezar a leer.', cta: 'Explorar las {n} rutas', href: '/es/rutas/' },
                        en: { texts: 'texts', eyebrow: 'This week', title: 'Reading routes', sub: 'If this is your first time at 421, here\u2019s a path to start reading.', cta: 'Explore all {n} routes', href: '/en/routes/' },
                        pt: { texts: 'textos', eyebrow: 'Esta semana', title: 'Rotas de leitura', sub: 'Se \u00e9 a sua primeira vez no 421, aqui est\u00e1 um caminho para come\u00e7ar.', cta: 'Explorar as {n} rotas', href: '/pt/rutas/' },
                        fr: { texts: 'textes', eyebrow: 'Cette semaine', title: 'Parcours de lecture', sub: 'Si c\u2019est votre premi\u00e8re visite au 421, voici un chemin pour commencer.', cta: 'Explorer les {n} parcours', href: '/fr/rutas/' },
                        zh: { texts: '\u7bc7', eyebrow: '\u672c\u5468', title: '\u9605\u8bfb\u8def\u7ebf', sub: '\u5982\u679c\u4f60\u662f\u7b2c\u4e00\u6b21\u6765\u5230421\uff0c\u8fd9\u91cc\u6709\u4e00\u6761\u5f00\u59cb\u9605\u8bfb\u7684\u8def\u5f84\u3002', cta: '\u63a2\u7d22\u5168\u90e8{n}\u6761\u8def\u7ebf', href: '/zh/rutas/' },
                        ja: { texts: '\u8a18\u4e8b', eyebrow: '\u4eca\u9031', title: '\u8aad\u66f8\u30eb\u30fc\u30c8', sub: '421\u304c\u521d\u3081\u3066\u306a\u3089\u3001\u3053\u3053\u304b\u3089\u8aad\u307f\u59cb\u3081\u307e\u3057\u3087\u3046\u3002', cta: '{n}\u3064\u306e\u30eb\u30fc\u30c8\u3092\u63a2\u7d22', href: '/ja/rutas/' },
                        ko: { texts: '\uae00', eyebrow: '\uc774\ubc88 \uc8fc', title: '\ub9ac\ub529 \ub8e8\ud2b8', sub: '421\uc774 \ucc98\uc74c\uc774\ub77c\uba74, \uc5ec\uae30\uc11c \uc77d\uae30 \uc2dc\uc791\ud558\uc138\uc694.', cta: '{n}\uac1c \ub8e8\ud2b8 \ud0d0\uc0c9', href: '/ko/rutas/' },
                        tr: { texts: 'yaz\u0131', eyebrow: 'Bu hafta', title: 'Okuma rotalar\u0131', sub: '421\u2019e ilk kez geliyorsan\u0131z, i\u015fte ba\u015flamak i\u00e7in bir yol.', cta: '{n} rotay\u0131 ke\u015ffet', href: '/tr/rutas/' }
                    };
                    var t = i18n[lang] || i18n.en;
                    var labelTexts = t.texts;
                    var sectionEyebrow = t.eyebrow;
                    var sectionTitle = t.title;
                    var sectionSub = t.sub;
                    // El numero de rutas sale del JSON, no del copy: dejarlo escrito a
                    // mano ya dejo los 8 idiomas anunciando "7 rutas" cuando pasaron a 8.
                    var ctaText = t.cta.replace('{n}', rutas.length);
                    var ctaHref = t.href;

                    var html = '<div class="home-ruta-header">';
                    html += '<div class="home-ruta-header-main">';
                    html += '<div class="home-ruta-eyebrow">' + sectionEyebrow + '</div>';
                    html += '<h2 class="home-ruta-title"><a href="' + ctaHref + '" class="section-title-link">' + sectionTitle + '</a></h2>';
                    html += '<div class="home-ruta-meta">' + esc(ruta.nombre) + ' \u00B7 ' + posts.length + ' ' + labelTexts + '</div>';
                    html += '</div>';
                    html += '<p class="home-ruta-tesis">' + sectionSub + '</p>';
                    // Rediseño C: el botón va en la cabecera, a la derecha (como en el mockup), no en una fila aparte.
                    html += '<div class="home-ruta-cta"><a href="' + ctaHref + '">' + ctaText + '</a></div>';
                    html += '</div>';

                    html += '<div class="post-grid w-dyn-list"><div class="post-cols w-dyn-items">';
                    posts.slice(0, 4).forEach(function (post) {
                        html += window.renderCard(post);
                    });
                    html += '</div></div>';

                    container.innerHTML = html;
                });
        })
        .catch(function () {});

    function esc(s) { return window.escHtml(s); }
})();
