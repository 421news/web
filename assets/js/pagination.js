// Unified pagination: auto-detects page type from URL
document.addEventListener('DOMContentLoaded', function () {
    var feed = document.querySelector('.last-posts-section');
    var btn = document.getElementById('load-more-home') || document.getElementById('load-more') || document.getElementById('load-more-author');
    if (!feed || !btn) return;

    var API_KEY = '420da6f85b5cc903b347de9e33';
    var path = location.pathname.replace(/\/+$/, '');
    var isEnglish = path.startsWith('/en');

    // El filtro puede venir declarado por la plantilla en el propio boton. Es la via
    // preferida: adivinar el tipo de pagina por la URL solo funciona mientras el
    // listado viva en /{lang}/tag/{slug}/, y se rompe callado en cualquier landing
    // con URL propia — /es/resenas/ y /en/reviews/ caian en el `else` y "Cargar mas"
    // traia TODO el sitio. Ademas el data-filter copia textualmente el filtro del
    // {{#get}} de la plantilla, asi que la pagina 2 no puede discrepar de la 1
    // (las paginas de tag filtran por primary_tag y esto filtraba por tag).
    var declarado = btn.getAttribute('data-filter');
    // Las notas #oculta no salen en ningún listado (2026-10-16): se excluyen acá para todos los botones,
    // así ningún data-filter de plantilla se olvida. La página de autor no usa data-filter (allá sí salen).
    if (declarado && declarado.indexOf('hash-oculta') === -1) declarado += '+tag:-hash-oculta';
    if (declarado) {
        arrancar(declarado, parseInt(btn.getAttribute('data-limit'), 10) || 15);
        return;
    }

    // Detect page type and configure
    var tagMatch = path.match(/\/(es|en)\/tag\/([^/]+)$/);
    var authorMatch = path.match(/\/author\/([^/]+)$/);
    var limit, filter;

    var langMatch = path.match(/^\/(zh|ja|ko|tr|pt|fr)/);

    if (authorMatch) {
        limit = 24;
        // Las notas #oculta SÍ salen acá: la página de autor es la excepción (decisión del usuario, 2026-10-16).
        var esExclude = 'tag:-hash-en+tag:-hash-zh+tag:-hash-ja+tag:-hash-ko+tag:-hash-tr+tag:-hash-pt+tag:-hash-fr';
        // `authors:`, NO `primary_author:`: este último es solo el PRIMERO de la lista, así
        // que en una nota firmada por dos, el segundo autor no la veía en su página.
        filter = esExclude + '+tag:-hash-satelite+authors:' + authorMatch[1];
    } else if (langMatch) {
        // Intl home pages use their own pagination in last-posts-intl.hbs
        return;
    } else if (tagMatch) {
        limit = 15;
        var langTag = tagMatch[1] === 'en' ? 'tag:hash-en' : 'tag:-hash-en+tag:-hash-zh+tag:-hash-ja+tag:-hash-ko+tag:-hash-tr+tag:-hash-pt+tag:-hash-fr';
        filter = 'tag:' + tagMatch[2] + '+' + langTag + '+tag:-hash-satelite+tag:-hash-oculta';
    } else {
        limit = 20;
        var esExcludeAll = 'tag:-hash-en+tag:-hash-zh+tag:-hash-ja+tag:-hash-ko+tag:-hash-tr+tag:-hash-pt+tag:-hash-fr';
        filter = isEnglish ? 'tag:hash-en+tag:-hash-satelite+tag:-hash-oculta' : esExcludeAll + '+tag:-hash-satelite+tag:-hash-oculta';
    }

    arrancar(filter, limit);

    function arrancar(filter, limit) {
    var nextPage = 2;
    var loading = false;
    var prefetched = null;

    // Modo cursor (data-cursor en el botón): en vez de "página N" pide las siguientes `limit`
    // publicadas ANTES de la última que se ve. Lo usan los listados que saltean la destacada
    // (la primera página no mide lo mismo que las demás): con páginas numeradas se repetía o se
    // salteaba una nota, y la grilla dejaba de ser múltiplo de 4.
    var cursor = btn.hasAttribute('data-cursor');
    var ultimo = null;
    var cursorListo = !cursor ? Promise.resolve() : (function () {
        var cards = feed.querySelectorAll('.pc');
        var last = cards[cards.length - 1];
        var slug = last && (last.getAttribute('href') || '').replace(/\/+$/, '').split('/').pop();
        if (!slug) return Promise.resolve();
        return fetch('/ghost/api/content/posts/slug/' + encodeURIComponent(slug) + '/?key=' + API_KEY + '&fields=published_at', { headers: { 'Accept-Version': 'v5.0' } })
            .then(function (r) { return r.json(); })
            .then(function (d) { ultimo = d.posts && d.posts[0] && d.posts[0].published_at; })
            .catch(function () {})
            // Sin fecha de referencia no hay cursor: vuelve a la paginación por número de página.
            .then(function () { if (!ultimo) cursor = false; });
    })();

    function buildURL(page) {
        var f = filter;
        // Formato de NQL ('AAAA-MM-DD HH:mm:ss', UTC). Con el ISO de la API ('…T…+00:00') la
        // comparación en SQLite es de texto y la última nota se volvía a incluir.
        // "<=" y no "<": dos notas en el mismo segundo no se pierden (la repetida la saca el dedupe de renderPosts).
        if (cursor && ultimo) f += "+published_at:<='" + new Date(ultimo).toISOString().replace('T', ' ').slice(0, 19) + "'";
        return '/ghost/api/content/posts/?key=' + API_KEY +
            '&page=' + (cursor ? 1 : page) +
            // En modo cursor se piden dos de más: con "<=" vuelve la última ya visible y, si la destacada
            // es vieja, puede caer en el lote; el dedupe saca las dos y quedan `limit`.
            '&limit=' + (cursor ? limit + 2 : limit) +
            '&include=authors,tags' +
            '&order=published_at%20desc' +
            '&filter=' + encodeURIComponent(f);
    }

    function fetchPage(page) {
        return cursorListo.then(function () { return fetch(buildURL(page), { headers: { 'Accept-Version': 'v5.0' } }); })
            .then(function (res) {
                if (!res.ok) throw new Error('HTTP ' + res.status);
                return res.json();
            });
    }

    function prefetchNext() {
        if (nextPage) prefetched = fetchPage(nextPage);
    }

    function renderPosts(posts) {
        // Por las dudas, nunca dos veces la misma nota.
        var ya = {};
        // También la destacada de la cabecera (.c-lead), que la grilla saltea.
        feed.querySelectorAll('.pc').forEach(function (c) { ya[(c.getAttribute('href') || '').replace(/^https?:\/\/[^/]+/, '')] = 1; });
        document.querySelectorAll('.c-lead a[href]').forEach(function (a) { ya[a.getAttribute('href').replace(/^https?:\/\/[^/]+/, '')] = 1; });
        posts = posts.filter(function (p) { return !ya[(p.url || '').replace(/^https?:\/\/[^/]+/, '')]; }).slice(0, limit);
        var html = posts.map(window.renderCard).join('');
        feed.insertAdjacentHTML('beforeend', html);
        return posts;
    }

    function loadMore() {
        if (loading || !nextPage) return;
        loading = true;

        var prev = btn.textContent;
        btn.disabled = true;
        var cargando = { en: 'Loading…', pt: 'Carregando…', fr: 'Chargement…', zh: '加载中…', ja: '読み込み中…', ko: '불러오는 중…', tr: 'Yükleniyor…' };
        var lm = location.pathname.match(/^\/([a-z]{2})\//);
        btn.textContent = cargando[lm && lm[1]] || 'Cargando…';

        (prefetched || fetchPage(nextPage))
            .then(function (data) {
                prefetched = null;
                var recibidas = data.posts || [];
                var posts = recibidas.length ? renderPosts(recibidas) : [];

                var next = data.meta && data.meta.pagination ? data.meta.pagination.next : null;
                if (cursor) {
                    if (posts.length) ultimo = posts[posts.length - 1].published_at;
                    // Hay más si vino alguna además de las mostradas (la de más que se pidió) o si Ghost dice que hay.
                    next = (next || recibidas.length > posts.length + 1) ? 1 : null;
                }
                nextPage = next;

                if (!nextPage || posts.length === 0) {
                    btn.remove();
                } else {
                    btn.disabled = false;
                    btn.textContent = prev;
                    prefetchNext();
                }
            })
            .catch(function () {
                prefetched = null;
                btn.disabled = false;
                btn.textContent = prev;
            })
            .then(function () { loading = false; });
    }

    btn.addEventListener('click', loadMore);
    prefetchNext();
    }
});
