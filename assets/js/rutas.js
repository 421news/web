(function () {
    var CONTENT_KEY = '420da6f85b5cc903b347de9e33';
    var API_BASE = '/ghost/api/content';
    // Ghost genera variantes redimensionadas on-the-fly insertando /size/wN/ en la
    // ruta, pero la Content API devuelve SIEMPRE el original — que puede pesar MB.
    // Sin esto, cada card servia la imagen entera. Ver "Imagenes responsive" en CLAUDE.md.
    // Idempotente y a prueba de orden de carga: la definen los 4 scripts que la usan.
    window.ghostImg = window.ghostImg || function (url, w) {
        if (!url || url.indexOf('/content/images/') === -1) return url || '';
        if (url.indexOf('/content/images/size/') !== -1) return url;
        // El orden importa: size/wN/format/webp/ funciona, format/webp/size/wN/ da 404.
        // WebP baja el hero de la home de 2,81 MB (PNG w2000) a 84 KB. 33x.
        return url.replace('/content/images/', '/content/images/size/w' + w + '/format/webp/');
    };



    var rutasContainer = document.getElementById('rutas-container');
    var canonContainer = document.getElementById('canon-container');
    if (!rutasContainer && !canonContainer) return;

    var container = rutasContainer || canonContainer;
    var JSON_PATH = container.getAttribute('data-json') || '/assets/data/rutas.json';
    var langMatch = window.location.pathname.match(/^\/([a-z]{2})\//);
    var pageLang = langMatch ? langMatch[1] : 'es';
    var intlLangs = ['zh', 'ja', 'ko', 'tr', 'pt', 'fr'];
    var isIntl = intlLangs.indexOf(pageLang) !== -1;
    var isEN = pageLang === 'en';
    // Lang filter for tag queries: ES = exclude all lang tags, EN = include #en, intl = include #{lang}
    var LANG_HASH_TAGS = ['hash-en', 'hash-pt', 'hash-fr', 'hash-zh', 'hash-ja', 'hash-ko', 'hash-tr'];
    function appendLangFilter(tagFilter) {
        if (pageLang === 'es') {
            // Exclude all intl/EN posts (NQL: tag:-X for "NOT this tag")
            return tagFilter + '+' + LANG_HASH_TAGS.map(function (t) { return 'tag:-' + t; }).join('+');
        }
        return tagFilter + '+tag:hash-' + pageLang;
    }

    var jsonPromise = window.__rutasJson || fetch(JSON_PATH).then(function (r) { return r.json(); });

    jsonPromise
        .then(function (data) {
            var rutasKey = 'rutas';
            var canonKey = 'canon';
            if (pageLang !== 'es') {
                if (data['rutas_' + pageLang]) rutasKey = 'rutas_' + pageLang;
                if (data['canon_' + pageLang]) canonKey = 'canon_' + pageLang;
            }

            if (rutasContainer && data[rutasKey]) {
                // For rutas: pass ES (canonical) rutas for order + lang-specific for nombres/tesis
                loadRutas(data['rutas'] || [], data[rutasKey]);
            }
            if (canonContainer && data[canonKey]) {
                loadCanon(data['canon'] || [], data[canonKey]);
            }
        })
        .catch(function () {});

    // --- Fetch all posts matching an NQL filter (handles pagination) ---
    function fetchPostsByFilter(filter) {
        var url = API_BASE + '/posts/?key=' + CONTENT_KEY + '&include=tags,authors&limit=100&filter=' + encodeURIComponent(filter);
        return fetch(url + '&page=1', { headers: { 'Accept-Version': 'v5.0' } })
            .then(function (r) { return r.json(); })
            .then(function (first) {
                var posts = first.posts || [];
                var pages = (first.meta && first.meta.pagination && first.meta.pagination.pages) || 1;
                if (pages <= 1) return posts;
                var rest = [];
                for (var p = 2; p <= pages; p++) {
                    rest.push(fetch(url + '&page=' + p, { headers: { 'Accept-Version': 'v5.0' } })
                        .then(function (r) { return r.json(); })
                        .then(function (d) { return d.posts || []; })
                        .catch(function () { return []; }));
                }
                return Promise.all(rest).then(function (arrs) {
                    return posts.concat.apply(posts, arrs);
                });
            })
            .catch(function () { return []; });
    }

    // El slug ES de un post, que es la clave con la que rutas.json guarda el orden
    // y las razones del canon.
    //
    //   EN   -> meta spanish-version del codeinjection_head. Es la fuente unica del
    //           par ES<->EN (la misma que alimenta el hreflang), no una heuristica
    //           nueva. Antes esta funcion devolvia el slug INGLES, que nunca esta en
    //           rutas.json: /en/canon/ se renderizaba sin ninguna razon y las rutas
    //           de /en/routes/ salian ordenadas por fecha en vez de por la secuencia
    //           curada.
    //   intl -> prefijo de slug: la traduccion se postea con el slug del ES y Ghost
    //           la deduplica agregando -2 / -3.
    function canonicalSlug(post, knownEsSlugs) {
        // EN y las intl con slug en su idioma (desde webhook v2.21.0) traen el meta spanish-version.
        var m = /<meta\s+name="spanish-version"\s+content="([^"]+)"/.exec(post.codeinjection_head || '');
        if (isEN) return m ? m[1] : null;
        if (!isIntl) return post.slug;
        if (m) return m[1];
        for (var i = 0; i < knownEsSlugs.length; i++) {
            var es = knownEsSlugs[i];
            if (post.slug === es) return es;
            if (post.slug.indexOf(es) === 0 && /^-\d+$/.test(post.slug.slice(es.length))) return es;
        }
        return null;
    }

    // --- CANON ---
    function loadCanon(canonEs, canonLang) {
        // canonEs: [{slug, razon}, ...] in ES (order source)
        // canonLang: same shape but razones in current lang (for ES, same as canonEs)
        var orderMap = {};
        var razonMap = {};
        canonEs.forEach(function (c, i) { orderMap[c.slug] = i; });
        // canonLang[i] corresponds to canonEs[i] (same order, translated razones)
        canonEs.forEach(function (c, i) {
            var langItem = canonLang[i] || c;
            razonMap[c.slug] = langItem.razon || c.razon;
        });
        var esSlugList = canonEs.map(function (c) { return c.slug; });

        fetchPostsByFilter(appendLangFilter('tag:hash-canon'))
            .then(function (posts) {
                posts.sort(function (a, b) {
                    var ca = canonicalSlug(a, esSlugList);
                    var cb = canonicalSlug(b, esSlugList);
                    var oa = (ca && orderMap[ca] !== undefined) ? orderMap[ca] : Infinity;
                    var ob = (cb && orderMap[cb] !== undefined) ? orderMap[cb] : Infinity;
                    if (oa !== ob) return oa - ob;
                    return new Date(b.published_at) - new Date(a.published_at);
                });

                var items = posts.map(function (p) {
                    var cs = canonicalSlug(p, esSlugList);
                    return { slug: p.slug, razon: (cs && razonMap[cs]) ? razonMap[cs] : '' };
                });
                var postMap = {};
                posts.forEach(function (p) { postMap[p.slug] = p; });
                canonContainer.innerHTML = renderCanonItems(items, 0, postMap);
            });
    }

    function renderCanonItems(items, startIndex, postMap) {
        var html = startIndex === 0 ? '<div class="canon-list">' : '';
        items.forEach(function (item, i) {
            var post = postMap[item.slug];
            if (!post) return;
            var tag = post.primary_tag || {};
            var img = window.ghostImg(post.feature_image || '', 300);
            html += '<a href="' + post.url + '" class="canon-item">';
            html += '<div class="canon-number-badge">' + (startIndex + i + 1) + '</div>';
            if (img) {
                html += '<div class="canon-cover" style="background-image:url(\'' + esc(img) + '\')"></div>';
            }
            html += '<div class="canon-info">';
            if (tag.name) {
                html += '<div class="canon-tag">' + esc(tag.name) + '</div>';
            }
            html += '<h3>' + esc(post.title) + '</h3>';
            if (item.razon) html += '<p class="canon-reason">' + esc(item.razon) + '</p>';
            html += '</div></a>';
        });
        if (startIndex === 0) html += '</div>';
        return html;
    }

    // --- RUTAS ---
    function loadRutas(rutasEs, rutasLang) {
        // rutasEs: [{id, nombre, tesis, slugs}, ...] (ES, order source)
        // rutasLang: same shape but nombres/tesis translated
        // We render each ruta in the order from rutasEs, with one tag query per ruta
        // Use Promise.all to fetch all rutas' posts in parallel, then render in order

        var rutaPromises = rutasEs.map(function (ruta, idx) {
            var esSlugs = ruta.slugs || [];
            var orderMap = {};
            esSlugs.forEach(function (s, i) { orderMap[s] = i; });
            return fetchPostsByFilter(appendLangFilter('tag:hash-ruta-' + ruta.id))
                .then(function (posts) {
                    posts.sort(function (a, b) {
                        var ca = canonicalSlug(a, esSlugs);
                        var cb = canonicalSlug(b, esSlugs);
                        var oa = (ca && orderMap[ca] !== undefined) ? orderMap[ca] : Infinity;
                        var ob = (cb && orderMap[cb] !== undefined) ? orderMap[cb] : Infinity;
                        if (oa !== ob) return oa - ob;
                        return new Date(b.published_at) - new Date(a.published_at);
                    });
                    return { ruta: ruta, rutaLang: rutasLang[idx] || ruta, idx: idx, posts: posts };
                });
        });

        Promise.all(rutaPromises).then(function (results) {
            var html = '';
            results.forEach(function (r) {
                html += renderOneRuta(r.rutaLang, r.idx, r.posts, r.ruta.id);
            });
            rutasContainer.innerHTML = html;
            // El HTML básico traía las anclas (#ruta-ID) y este render las pisaba: los links de la
            // franja de rutas de las homes y los redirects del Canon (#ruta-canon-del-entretenimiento)
            // caían arriba de todo. Las secciones las repiten; acá se vuelve a saltar a la del hash.
            var destino = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
            if (destino) destino.scrollIntoView();
        });
    }

    function renderOneRuta(ruta, index, posts, idEs) {
        var routeLabels = {
            es: { route: 'Ruta', texts: 'textos' },
            en: { route: 'Path', texts: 'texts' },
            pt: { route: 'Rota', texts: 'textos' },
            fr: { route: 'Parcours', texts: 'textes' },
            zh: { route: '路线', texts: '篇' },
            ja: { route: 'ルート', texts: '記事' },
            ko: { route: '루트', texts: '글' },
            tr: { route: 'Rota', texts: 'yazı' }
        };
        var rl = routeLabels[pageLang] || routeLabels.en;
        var num = String(index + 1).length < 2 ? '0' + (index + 1) : String(index + 1);
        var html = '<div class="ruta-section" id="ruta-' + esc(idEs) + '" data-ruta="' + esc(ruta.id) + '">';
        html += '<div class="ruta-header">';
        html += '<div class="ruta-number">' + rl.route + ' ' + num + '</div>';
        if (ruta.link) {
            html += '<h2 class="ruta-nombre"><a href="' + esc(ruta.link) + '" class="gradient-link ruta-marca">' + esc(ruta.nombre) + '</a></h2>';
        } else {
            // .ruta-marca: resaltado tipo marcador (c-base.css), en línea para que acompañe cada renglón.
            html += '<h2 class="ruta-nombre"><span class="ruta-marca">' + esc(ruta.nombre) + '</span></h2>';
        }
        html += '<p class="ruta-tesis">' + esc(ruta.tesis) + '</p>';
        // Sin la cantidad de notas (decisión del usuario, 2026-10-15). El div queda vacío (oculto por CSS)
        // para que Mis lecturas escriba ahí el progreso de quien tiene sesión.
        html += '<div class="ruta-posts-count"></div>';
        html += '</div>';
        html += '<div class="ruta-cards post-cols">';
        posts.forEach(function (post) {
            html += window.renderCard(post, { full: true });
        });
        html += '</div></div>';
        return html;
    }

    function esc(s) { return window.escHtml(s); }

    // Una nota puede estar en dos rutas: al entrar desde acá, ruta-nav.js
    // muestra la ruta desde la que vino el lector y no la primera de rutas.json.
    document.addEventListener('click', function (e) {
        var sec = e.target.closest && e.target.closest('.ruta-section[data-ruta] a');
        if (!sec) return;
        try { sessionStorage.setItem('r421-ruta', sec.closest('.ruta-section').getAttribute('data-ruta')); } catch (err) {}
    });

})();
