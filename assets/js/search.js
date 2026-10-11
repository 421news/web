// Lightweight language-filtered search (replaces Sodo Search)
(function () {
  var API_KEY = '420da6f85b5cc903b347de9e33';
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


  var langMatch = location.pathname.match(/^\/([a-z]{2})\//);
  var lang = langMatch ? langMatch[1] : 'es';
  var tagMap = { es: 'hash-es', en: 'hash-en', zh: 'hash-zh', ja: 'hash-ja', ko: 'hash-ko', tr: 'hash-tr', pt: 'hash-pt', fr: 'hash-fr' };
  var langTag = tagMap[lang] || 'hash-es';

  var i18n = {
    es: { placeholder: 'Buscar...', close: 'Cerrar', noResults: 'No se encontraron resultados', author: 'autor' },
    en: { placeholder: 'Search...', close: 'Close', noResults: 'No results found', author: 'author' },
    pt: { placeholder: 'Pesquisar...', close: 'Fechar', noResults: 'Nenhum resultado encontrado', author: 'autor' },
    fr: { placeholder: 'Rechercher...', close: 'Fermer', noResults: 'Aucun résultat', author: 'auteur' },
    zh: { placeholder: '\u641c\u7d22...', close: '\u5173\u95ed', noResults: '\u672a\u627e\u5230\u7ed3\u679c', author: '\u4f5c\u8005' },
    ja: { placeholder: '\u691c\u7d22...', close: '\u9589\u3058\u308b', noResults: '\u7d50\u679c\u304c\u898b\u3064\u304b\u308a\u307e\u305b\u3093', author: '\u8457\u8005' },
    ko: { placeholder: '\uac80\uc0c9...', close: '\ub2eb\uae30', noResults: '\uacb0\uacfc\uac00 \uc5c6\uc2b5\ub2c8\ub2e4', author: '\uc800\uc790' },
    tr: { placeholder: 'Ara...', close: 'Kapat', noResults: 'Sonu\u00e7 bulunamad\u0131', author: 'yazar' }
  };
  var t = i18n[lang] || i18n.es;

  var postsCache = null;
  var authorsCache = null;
  var modal = null;
  var input = null;
  var results = null;
  var selIndex = -1; // keyboard-selected result (-1 = none)

  function createModal() {
    modal = document.createElement('div');
    modal.id = 'search-modal';
    modal.innerHTML =
      '<div class="search-overlay"></div>' +
      '<div class="search-box">' +
        '<input type="text" class="search-input" placeholder="' + t.placeholder + '" />' +
        '<div class="search-results"></div>' +
        '<div class="search-close">' + t.close + ' \u00b7 ESC</div>' +
      '</div>';
    document.body.appendChild(modal);

    input = modal.querySelector('.search-input');
    results = modal.querySelector('.search-results');

    modal.querySelector('.search-overlay').addEventListener('click', closeSearch);
    modal.querySelector('.search-close').addEventListener('click', closeSearch);
    input.addEventListener('input', debounce(doSearch, 150));

    // ↑/↓ navigate results, Enter opens the selected one
    input.addEventListener('keydown', function (e) {
      var list = results.querySelectorAll('.search-result, .search-author');
      if (!list.length) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        selIndex = selIndex + 1 >= list.length ? 0 : selIndex + 1;
        highlightSel(list);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        selIndex = selIndex <= 0 ? list.length - 1 : selIndex - 1;
        highlightSel(list);
      } else if (e.key === 'Enter') {
        var pick = selIndex >= 0 ? list[selIndex] : list[0]; // Enter opens selected, or the top result
        if (pick) { e.preventDefault(); pick.click(); }
      }
    });

    var style = document.createElement('style');
    style.textContent =
      '#search-modal { display:none; position:fixed; inset:0; z-index:99999; }' +
      '#search-modal.open { display:block; }' +
      '.search-overlay { position:absolute; inset:0; background:rgba(0,0,0,0.7); backdrop-filter:blur(4px); }' +
      '.search-box { position:relative; max-width:620px; margin:10vh auto 0; background:var(--negro,#121212); border:1px solid rgba(255,255,255,0.15); border-radius:12px; overflow:hidden; }' +
      '.search-input { width:100%; padding:16px 20px; background:transparent; border:none; border-bottom:1px solid rgba(255,255,255,0.1); color:var(--crema,#eae6e1); font-size:18px; font-family:inherit; outline:none; }' +
      '.search-input::placeholder { color:rgba(234,230,225,0.4); }' +
      '.search-results { max-height:60vh; overflow-y:auto; padding:0; }' +
      '.search-results:empty::after { content:""; display:none; }' +
      '.search-result { display:flex; gap:14px; padding:14px 20px; text-decoration:none; color:var(--crema,#eae6e1); border-bottom:1px solid rgba(255,255,255,0.05); transition:background 0.15s; align-items:center; }' +
      '.search-result:hover { background:rgba(255,255,255,0.06); }' +
      '.search-result-img { width:64px; height:44px; border-radius:6px; object-fit:cover; flex-shrink:0; }' +
      '.search-result-text { flex:1; min-width:0; }' +
      '.search-result-title { font-weight:700; font-size:15px; margin:0 0 2px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }' +
      '.search-result-excerpt { font-size:13px; color:rgba(234,230,225,0.5); margin:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }' +
      '.search-no-results { padding:20px; text-align:center; color:rgba(234,230,225,0.4); font-style:italic; }' +
      '.search-close { padding:10px 20px; text-align:center; font-size:12px; color:rgba(234,230,225,0.3); cursor:pointer; border-top:1px solid rgba(255,255,255,0.05); }' +
      '.search-close:hover { color:var(--crema,#eae6e1); }' +
      '.search-author { display:flex; gap:14px; padding:14px 20px; text-decoration:none; color:var(--crema,#eae6e1); border-bottom:1px solid rgba(255,255,255,0.05); transition:background 0.15s; align-items:center; }' +
      '.search-author:hover { background:rgba(255,255,255,0.06); }' +
      '.search-result.is-selected, .search-author.is-selected { background:rgba(252,210,33,0.13); box-shadow:inset 3px 0 0 var(--amarillo,#fcd221); }' +
      '.search-author-img { width:40px; height:40px; border-radius:50%; object-fit:cover; flex-shrink:0; }' +
      '.search-author-text { flex:1; min-width:0; }' +
      '.search-author-name { font-weight:700; font-size:15px; margin:0 0 2px; }' +
      '.search-author-bio { font-size:13px; color:rgba(234,230,225,0.5); margin:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }' +
      '.search-author-label { font-size:11px; color:var(--amarillo,#fcd221); text-transform:uppercase; letter-spacing:0.5px; margin-left:8px; font-weight:600; }' +
      '.search-section-label { padding:10px 20px 4px; font-size:11px; color:rgba(234,230,225,0.3); text-transform:uppercase; letter-spacing:1px; font-weight:600; }' +
      '@media(max-width:768px) { .search-box { margin:5vh 12px 0; } .search-result-img { width:48px; height:33px; } .search-author-img { width:34px; height:34px; } }';
    document.head.appendChild(style);
  }

  function debounce(fn, ms) {
    var t; return function () { clearTimeout(t); t = setTimeout(fn, ms); };
  }

  function fetchPosts() {
    if (postsCache) return Promise.resolve(postsCache);
    var base = '/ghost/api/content/posts/?key=' + API_KEY +
      '&filter=tag:' + langTag +
      '&fields=title,url,excerpt,feature_image' +
      '&limit=100&order=published_at desc';
    postsCache = [];
    function addItem(p) {
      postsCache.push({
        title: p.title,
        url: p.url,
        excerpt: (p.excerpt || '').substring(0, 150),
        img: window.ghostImg(p.feature_image, 300),
        _lower: (p.title + ' ' + (p.excerpt || '')).toLowerCase()
      });
    }
    function fetchPage(page) {
      return fetch(base + '&page=' + page).then(function (r) { return r.json(); }).then(function (data) {
        (data.posts || []).forEach(addItem);
        var meta = data.meta && data.meta.pagination;
        if (meta && meta.next) return fetchPage(meta.next);
        return postsCache;
      });
    }
    return fetchPage(1).then(function () {
      // Also fetch pages so they appear in search
      return fetch('/ghost/api/content/pages/?key=' + API_KEY +
        '&fields=title,url,excerpt,feature_image&limit=all')
        .then(function (r) { return r.json(); })
        .then(function (data) { (data.pages || []).forEach(addItem); })
        .catch(function () {});
    }).then(function () { return postsCache; });
  }

  function fetchAuthors() {
    if (authorsCache) return Promise.resolve(authorsCache);
    // `limit=all` NO trae todos: la Content API lo recorta en 100 y lo dice en
    // meta.pagination. Con 149 autores eso dejaba 49 fuera del buscador. Se
    // pagina igual que fetchPosts(), siguiendo meta.next.
    var base = '/ghost/api/content/authors/?key=' + API_KEY +
      '&fields=name,slug,profile_image,bio&limit=100';
    authorsCache = [];
    function addAuthor(a) {
      authorsCache.push({
        name: a.name,
        url: '/author/' + a.slug + '/',
        bio: (a.bio || '').substring(0, 120),
        img: window.ghostImg(a.profile_image, 300),
        _lower: (a.name + ' ' + (a.bio || '')).toLowerCase()
      });
    }
    function fetchPage(page) {
      return fetch(base + '&page=' + page).then(function (r) { return r.json(); }).then(function (data) {
        (data.authors || []).forEach(addAuthor);
        var meta = data.meta && data.meta.pagination;
        if (meta && meta.next) return fetchPage(meta.next);
        return authorsCache;
      });
    }
    return fetchPage(1).catch(function () { return authorsCache; });
  }

  function highlightSel(list) {
    for (var i = 0; i < list.length; i++) list[i].classList.toggle('is-selected', i === selIndex);
    if (selIndex >= 0 && list[selIndex]) list[selIndex].scrollIntoView({ block: 'nearest' });
  }

  function doSearch() {
    selIndex = -1; // reset selection on every new query
    var q = input.value.trim().toLowerCase();
    if (q.length < 2) { results.innerHTML = ''; return; }

    Promise.all([fetchPosts(), fetchAuthors()]).then(function (res) {
      var posts = res[0];
      var authors = res[1];
      var terms = q.split(/\s+/);

      var matchedAuthors = authors.filter(function (a) {
        return terms.every(function (t) { return a._lower.indexOf(t) !== -1; });
      }).slice(0, 4);

      var matchedPosts = posts.filter(function (p) {
        return terms.every(function (t) { return p._lower.indexOf(t) !== -1; });
      }).slice(0, matchedAuthors.length > 0 ? 10 : 12);

      if (matchedAuthors.length === 0 && matchedPosts.length === 0) {
        results.innerHTML = '<div class="search-no-results">' + t.noResults + '</div>';
        return;
      }

      var html = '';

      if (matchedAuthors.length > 0) {
        html += matchedAuthors.map(function (a) {
          var imgHtml = a.img
            ? '<img src="' + a.img + '" class="search-author-img" loading="lazy" alt="" />'
            : '<div class="search-author-img" style="background:var(--verde,#17a583);display:flex;align-items:center;justify-content:center;font-weight:700;font-size:16px;">' + escHtml(a.name.charAt(0)) + '</div>';
          return '<a href="' + a.url + '" class="search-author">' +
            imgHtml +
            '<div class="search-author-text">' +
            '<p class="search-author-name">' + escHtml(a.name) + '<span class="search-author-label">' + t.author + '</span></p>' +
            (a.bio ? '<p class="search-author-bio">' + escHtml(a.bio) + '</p>' : '') +
            '</div></a>';
        }).join('');
      }

      if (matchedPosts.length > 0) {
        html += matchedPosts.map(function (p) {
          var imgHtml = p.img
            ? '<img src="' + p.img + '" class="search-result-img" loading="lazy" alt="" />'
            : '';
          return '<a href="' + p.url + '" class="search-result">' +
            imgHtml +
            '<div class="search-result-text">' +
            '<p class="search-result-title">' + escHtml(p.title) + '</p>' +
            '<p class="search-result-excerpt">' + escHtml(p.excerpt) + '</p>' +
            '</div></a>';
        }).join('');
      }

      results.innerHTML = html;
    });
  }

  function escHtml(s) {
    if (!s) return '';
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function openSearch(e) {
    e.preventDefault();
    e.stopPropagation();
    if (!modal) createModal();
    modal.classList.add('open');
    input.value = '';
    results.innerHTML = '';
    selIndex = -1;
    input.focus();
    fetchPosts(); fetchAuthors(); // pre-fetch
  }

  function closeSearch() {
    if (modal) modal.classList.remove('open');
  }

  // Lupas del theme. Usan data-buscar-421 y no data-ghost-search: desde Sodo Search 1.9 (oct 2026)
  // el buscador de Ghost escucha esos clics en la misma fase que este y abría su modal encima del
  // nuestro. Sin ningún [data-ghost-search] en la página, Sodo tampoco toma el Cmd/Ctrl+K.
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-buscar-421]');
    if (btn) openSearch(e);
  }, true);

  // ESC to close
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && modal && modal.classList.contains('open')) closeSearch();
  });

  // Ctrl/Cmd + K shortcut
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
      e.preventDefault();
      openSearch(e);
    }
  });
})();
