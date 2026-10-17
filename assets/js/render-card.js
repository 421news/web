// Shared post card rendering utilities + event delegation for hover + lazy texture
// Rediseño C: una sola tarjeta (.pc); canon y rutas llevan una chapa sobre la foto
(function () {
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



    window.escHtml = function (s) {
        if (!s) return '';
        return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    };

    window.formatPostDate = function (iso) {
        if (!iso) return '';
        var d = new Date(iso);
        return d.getDate() + '/' + (d.getMonth() + 1) + '/' + d.getFullYear();
    };

    // El idioma de una nota vive en su tag interno #{lang}. Antes esto era
    // `isEn ? 'en' : 'es'`, asi que TODA tarjeta intl (pt/fr/zh/ja/ko/tr) se
    // renderizaba como si fuera española: el chip de tag linkeaba a /es/tag/... y
    // el badge a /es/canon/, sacando al lector de su idioma de un click.
    var CARD_LANGS = ['en', 'pt', 'fr', 'zh', 'ja', 'ko', 'tr'];
    window.postLang = function (tags) {
        for (var i = 0; i < (tags || []).length; i++) {
            var idx = CARD_LANGS.indexOf(String(tags[i].slug).replace('hash-', ''));
            if (idx !== -1) return CARD_LANGS[idx];
        }
        return 'es';
    };

    // La seccion de rutas es /en/routes/ en ingles y /{lang}/rutas/ en el resto.
    // Con la URL generica salia /en/rutas/, que es un 404.
    window.rutasUrl = function (lang) {
        return lang === 'en' ? '/en/routes/' : '/' + lang + '/rutas/';
    };

    var CT_LABELS = {
        es: { ensayo: 'ensayo', guia: 'guía', resena: 'reseña', cronica: 'crónica', entrevista: 'entrevista', novedades: 'novedades', ruta: 'ruta' },
        en: { ensayo: 'essay', guia: 'guide', resena: 'review', cronica: 'reportage', entrevista: 'interview', novedades: 'news', ruta: 'path' },
        pt: { ensayo: 'ensaio', guia: 'guia', resena: 'resenha', cronica: 'crônica', entrevista: 'entrevista', novedades: 'novidades', ruta: 'rota' },
        fr: { ensayo: 'essai', guia: 'guide', resena: 'critique', cronica: 'chronique', entrevista: 'entretien', novedades: 'actualités', ruta: 'parcours' },
        zh: { ensayo: '随笔', guia: '指南', resena: '评论', cronica: '纪实', entrevista: '访谈', novedades: '新闻', ruta: '路线' },
        ja: { ensayo: 'エッセイ', guia: 'ガイド', resena: 'レビュー', cronica: 'ルポ', entrevista: 'インタビュー', novedades: 'ニュース', ruta: 'ルート' },
        ko: { ensayo: '에세이', guia: '가이드', resena: '리뷰', cronica: '르포', entrevista: '인터뷰', novedades: '소식', ruta: '루트' },
        tr: { ensayo: 'deneme', guia: 'rehber', resena: 'inceleme', cronica: 'anlatı', entrevista: 'söyleşi', novedades: 'haberler', ruta: 'rota' }
    };
    window.cardLabel = function (lang, clave) {
        return (CT_LABELS[lang] || CT_LABELS.es)[clave] || '';
    };

    // Las 4 secciones intl se llaman en inglés en Ghost (culture, tech…): en las tarjetas va el nombre del idioma.
    var SECCIONES = {
        pt: { culture: 'Cultura', tech: 'Tecnologia', games: 'Jogos', 'real-life': 'Vida real' },
        fr: { culture: 'Culture', tech: 'Technologie', games: 'Jeux', 'real-life': 'Vie réelle' },
        zh: { culture: '文化', tech: '科技', games: '游戏', 'real-life': '现实' },
        ja: { culture: 'カルチャー', tech: 'テック', games: 'ゲーム', 'real-life': 'リアル' },
        ko: { culture: '문화', tech: '기술', games: '게임', 'real-life': '현실' },
        tr: { culture: 'Kültür', tech: 'Teknoloji', games: 'Oyunlar', 'real-life': 'Gerçek hayat' }
    };
    window.nombreSeccion = function (lang, slug) {
        return (SECCIONES[lang] || {})[slug] || '';
    };

    window.getContentType = function (tags, lang) {
        if (!tags) return '';
        var claves = ['ensayo', 'guia', 'resena', 'cronica', 'entrevista', 'novedades'];
        lang = lang || window.postLang(tags);
        for (var i = 0; i < tags.length; i++) {
            var c = String(tags[i].slug).replace('hash-', '');
            if (claves.indexOf(c) !== -1) return window.cardLabel(lang, c);
        }
        return '';
    };

    // Todos los autores, unidos con la conjunción del idioma (misma regla que partials/autores.hbs).
    window.nombresAutores = window.nombresAutores || function (post, lang) {
        var lista = (post.authors && post.authors.length) ? post.authors : (post.primary_author ? [post.primary_author] : []);
        var sep = { en: ' and ', pt: ' e ', fr: ' et ', tr: ' ve ', zh: '、', ja: '、', ko: ', ' }[lang] || ' y ';
        return lista.map(function (a) { return a.name || ''; }).filter(Boolean).join(sep);
    };

    window.renderCard = function (post, opts) {
        opts = opts || {};
        var tag = post.primary_tag || {};
        var author = post.primary_author || {};
        var tags = post.tags || [];
        // El tag #canon ya no lleva chapa: la landing del Canon se sacó (2026-10-15).
        var isRuta = tags.some(function (t) { return (t.slug || '').indexOf('hash-ruta-') === 0; });
        var featured = isRuta;
        var lang = window.postLang(tags);

        var ct = window.getContentType(tags, lang);
        var ctHtml = ct ? '<span class="pc__type"> · ' + window.escHtml(ct) + '</span>' : '';
        // En los idiomas intl sólo existen las 4 secciones como página de tag: el resto sería un 404.
        var SECCIONES_INTL = ['culture', 'tech', 'games', 'real-life'];
        var tagUrl = tag.slug && (lang === 'es' || lang === 'en' || SECCIONES_INTL.indexOf(tag.slug) !== -1) ? '/' + lang + '/tag/' + tag.slug + '/' : '';
        var tagName = window.escHtml(window.nombreSeccion(lang, tag.slug) || tag.name || 'Uncategorized');
        var rt = post.reading_time ? (' <span class="pc__sep">·</span> ' + post.reading_time + ' min') : '';
        var meta = window.escHtml(window.nombresAutores(post, lang)) + rt;
        var imgRaw = post.feature_image || '';
        var title = window.escHtml(post.title);
        var tagSpan = '<span class="pc__tag"' + (tagUrl ? ' data-tag-url="' + window.escHtml(tagUrl) + '"' : '') + '>' + tagName + ctHtml + '</span>';
        var body = '<div class="pc__body">' + tagSpan +
            '<h3 class="pc__title">' + title + '</h3>' +
            '<div class="pc__meta">' + meta + '</div></div>';

        // Rediseño C: una sola tarjeta para todo. Canon y rutas se marcan con una chapa
        // sobre la foto (antes eran tarjetas "foil" con título sobre la imagen y textura).
        var chapa = '';
        if (featured) {
            chapa = '<span class="pc__badge" data-href="' + window.rutasUrl(lang) + '">' + window.cardLabel(lang, 'ruta') + '</span>';
        }
        return '<div class="w-dyn-item">' +
            '<a href="' + post.url + '" class="pc pc__link">' +
            '<div class="pc__cover">' +
            '<img src="' + window.escHtml(window.ghostImg(imgRaw, 600)) + '"' +
            ' srcset="' + window.escHtml(window.ghostImg(imgRaw, 300)) + ' 300w, ' + window.escHtml(window.ghostImg(imgRaw, 600)) + ' 600w, ' + window.escHtml(window.ghostImg(imgRaw, 1000)) + ' 1000w"' +
            ' sizes="(max-width: 767px) 96px, 400px"' +
            ' alt="' + title + '" class="pc__img" loading="lazy" width="600" height="400" />' +
            chapa + '</div>' +
            body + '</a></div>';
    };

    // Rediseño C: sin textura ni lavado verde→amarillo al pasar el mouse (textura.webp ya no se carga).

    // Event delegation: tag chip → tag page · badge → canon/rutas (inside card link)
    document.addEventListener('click', function (e) {
        var tagEl = e.target.closest('.pc__tag');
        var badgeEl = e.target.closest('.pc__badge');
        var url = (tagEl && tagEl.dataset.tagUrl) || (badgeEl && badgeEl.dataset.href);
        if (!url) return;
        e.preventDefault();
        e.stopPropagation();
        window.location.href = url;
    });

    // Equalize card heights per row (Safari fix — grid auto-rows 1fr + stretch
    // don't reliably equalize across browsers when content varies).
    function equalizeCardRows() {
        var cards = document.querySelectorAll('.pc');
        cards.forEach(function (c) { c.style.minHeight = ''; });
        if (window.innerWidth <= 600) return; // single column on mobile
        var rows = {};
        cards.forEach(function (c) {
            var top = Math.round(c.getBoundingClientRect().top + window.scrollY);
            if (!rows[top]) rows[top] = [];
            rows[top].push(c);
        });
        Object.keys(rows).forEach(function (key) {
            var group = rows[key];
            if (group.length < 2) return;
            var maxH = 0;
            group.forEach(function (c) { if (c.offsetHeight > maxH) maxH = c.offsetHeight; });
            group.forEach(function (c) { c.style.minHeight = maxH + 'px'; });
        });
    }

    var equalizeTimer = null;
    function scheduleEqualize() {
        clearTimeout(equalizeTimer);
        equalizeTimer = setTimeout(equalizeCardRows, 50);
    }

    if (document.readyState === 'complete' || document.readyState === 'interactive') {
        scheduleEqualize();
    } else {
        window.addEventListener('DOMContentLoaded', scheduleEqualize);
    }
    window.addEventListener('load', scheduleEqualize);
    window.addEventListener('resize', scheduleEqualize);

    // Re-equalize when cards are added/removed dynamically (pagination, rutas, etc.)
    new MutationObserver(function (mutations) {
        var relevant = false;
        for (var i = 0; i < mutations.length; i++) {
            var added = mutations[i].addedNodes;
            for (var j = 0; j < added.length; j++) {
                var node = added[j];
                if (node.nodeType !== 1) continue;
                if ((node.classList && node.classList.contains('pc')) ||
                    (node.querySelector && node.querySelector('.pc'))) {
                    relevant = true;
                    break;
                }
            }
            if (relevant) break;
        }
        if (relevant) scheduleEqualize();
    }).observe(document.documentElement, { childList: true, subtree: true });

    window.equalizeCardRows = equalizeCardRows;

    // Tarjetas intl que pinta el servidor (partials/post-card.hbs): los links ya salen en su idioma,
    // pero los rótulos ("ensayo", "Ruta") vienen en castellano. Se traducen acá con CT_LABELS, la
    // misma tabla de las tarjetas por JS, para no tenerla escrita dos veces.
    function traducirTarjetas() {
        var inverso = {};
        Object.keys(CT_LABELS.es).forEach(function (k) { inverso[CT_LABELS.es[k]] = k; });
        document.querySelectorAll('.w-dyn-item[data-lang]').forEach(function (it) {
            var lang = it.getAttribute('data-lang');
            if (!lang || lang === 'es' || lang === 'en' || !CT_LABELS[lang]) return;
            var tipo = it.querySelector('.pc__type');
            if (tipo) {
                var clave = inverso[tipo.textContent.replace(/^[\s·]+/, '').trim()];
                if (clave) tipo.textContent = ' · ' + window.cardLabel(lang, clave);
            }
            var tagEl = it.querySelector('.pc__tag');
            var seccion = tagEl && (tagEl.getAttribute('data-tag-url') || '').match(/\/tag\/(culture|tech|games|real-life)\/$/);
            if (seccion && tagEl.firstChild && tagEl.firstChild.nodeType === 3) tagEl.firstChild.nodeValue = window.nombreSeccion(lang, seccion[1]) || tagEl.firstChild.nodeValue;
            var chip = it.querySelector('.pc__tag[data-tag-url]');
            if (chip && !/\/tag\/(culture|tech|games|real-life)\/$/.test(chip.getAttribute('data-tag-url'))) chip.removeAttribute('data-tag-url');
            var chapa = it.querySelector('.pc__badge');
            if (chapa && chapa.textContent.trim() !== 'Canon') chapa.textContent = window.cardLabel(lang, 'ruta');
        });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', traducirTarjetas); else traducirTarjetas();
})();
