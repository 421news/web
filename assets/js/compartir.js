// Compartir y Descargar en la nota (rediseño C).
//   Compartir: en el celular, la hoja nativa del teléfono (navigator.share); en la compu, un menú con
//   copiar link, X, WhatsApp y email. Toma todos los a[href="#/share"] (cabecera de la nota y caja del
//   autor), que antes abrían la ventana de compartir de Ghost Portal.
//   Descargar: PDF (la vista de impresión, print.css), EPUB y Word. Los tres para registrados; sin
//   sesión, candado y "Registrate gratis". EPUB y Word los arma el webhook (GET /api/nota/:formato).
(function () {
  var WEBHOOK = 'https://webhook-hreflang.onrender.com';
  var m = location.pathname.match(/^\/([a-z]{2})\//);
  var lang = m ? m[1] : 'es';
  var T = {
    es: { copiar: 'Copiar link', copiado: 'Link copiado', x: 'Publicar con el título', wa: 'Mandar a un chat', mail: 'Mandar por mail',
          pdf: 'Para imprimir o guardar', epub: 'Para e-readers y el celular', docx: 'Para editar o citar', bloq: 'Registrate gratis para bajarla',
          bajando: 'Preparando…', error: 'No se pudo bajar. Probá de nuevo.', navegador: 'Abrí la nota en Chrome o Safari para guardarla' },
    en: { copiar: 'Copy link', copiado: 'Link copied', x: 'Post with the title', wa: 'Send to a chat', mail: 'Send by email',
          pdf: 'To print or save', epub: 'For e-readers and phones', docx: 'To edit or quote', bloq: 'Sign up for free to download it',
          bajando: 'Preparing…', error: 'Couldn’t download. Try again.', navegador: 'Open this article in Chrome or Safari to save it' }
  };
  var t = T[lang] || T.en;
  var svg = function (d) { return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>'; };
  var I = {
    link: svg('<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>'),
    x: svg('<path d="M4 4l16 16M20 4L4 20"/>'),
    wa: svg('<path d="M4 20l1.3-4A8 8 0 1 1 8 18.7z"/>'),
    mail: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>'),
    candado: svg('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>')
  };
  function track(accion, metodo) { if (typeof gtag === 'function') gtag('event', accion, { method: metodo, content_type: 'article', item_id: location.pathname }); }
  function titulo() { var h = document.querySelector('.nota-cab h1, h1'); return (h && h.textContent.trim()) || document.title; }
  function url() { var c = document.querySelector('link[rel="canonical"]'); return (c && c.href) || location.href.split('#')[0]; }

  var abierto = null;
  function cerrar(devolverFoco) {
    if (!abierto) return;
    abierto.menu.remove(); abierto.btn.setAttribute('aria-expanded', 'false');
    if (devolverFoco) abierto.btn.focus();
    abierto = null;
  }
  function abrir(btn, html) {
    var ya = abierto && abierto.btn === btn; cerrar(false); if (ya) return;
    var menu = document.createElement('div');
    menu.className = 'c-menu'; menu.setAttribute('role', 'menu'); menu.innerHTML = html;
    btn.insertAdjacentElement('afterend', menu);
    var padre = menu.offsetParent || document.body;
    if (getComputedStyle(btn.parentNode).position === 'static') btn.parentNode.style.position = 'relative';
    menu.style.left = Math.max(0, Math.min(btn.offsetLeft, btn.parentNode.clientWidth - menu.offsetWidth)) + 'px';
    menu.style.top = (btn.offsetTop + btn.offsetHeight + 8) + 'px';
    btn.setAttribute('aria-expanded', 'true');
    abierto = { btn: btn, menu: menu };
    var f = menu.querySelector('[role="menuitem"]'); if (f) f.focus();
  }
  function item(ic, nombre, desc, attrs) {
    return '<a role="menuitem" class="c-menu-item" ' + attrs + '><b>' + ic + nombre + '</b><small>' + desc + '</small></a>';
  }

  function menuCompartir() {
    var u = encodeURIComponent(url()), ti = encodeURIComponent(titulo());
    return item(I.link, t.copiar, url().replace(/^https?:\/\/(www\.)?/, ''), 'href="#" data-compartir="copiar"') +
      item(I.x, 'X', t.x, 'href="https://x.com/intent/post?text=' + ti + '&url=' + u + '" target="_blank" rel="noopener" data-compartir="x"') +
      item(I.wa, 'WhatsApp', t.wa, 'href="https://wa.me/?text=' + ti + '%20' + u + '" target="_blank" rel="noopener" data-compartir="whatsapp"') +
      item(I.mail, 'Email', t.mail, 'href="mailto:?subject=' + ti + '&body=' + u + '" data-compartir="email"');
  }
  var conSesion = null;
  var sesionLista;   // promesa: el menú de Descargar espera a saber si hay sesión (si no, un registrado veía el candado)
  function menuDescargar() {
    var f = [['pdf', 'PDF', t.pdf], ['epub', 'EPUB', t.epub], ['docx', 'Word (.docx)', t.docx]];
    return f.map(function (x) {
      return conSesion
        ? item('', x[1], x[2], 'href="#" data-descargar="' + x[0] + '"')
        : item(I.candado, x[1], t.bloq, 'href="#/portal/signup" class="bloq" data-acceso-modal data-descargar-bloq="' + x[0] + '"');
    }).join('');
  }

  // Las imágenes diferidas que nadie llegó a ver salían en blanco en el PDF: se piden todas y se esperan (3 s como mucho).
  function imagenesListas() {
    var faltan = [].slice.call(document.querySelectorAll('.nota-cab-img img, .featured-post-image img, .rich-text img'))
      .filter(function (i) { i.loading = 'eager'; return !i.complete; });
    return Promise.race([
      Promise.all(faltan.map(function (i) { return new Promise(function (ok) { i.addEventListener('load', ok); i.addEventListener('error', ok); }); })),
      new Promise(function (ok) { setTimeout(ok, 3000); })
    ]);
  }

  function bajar(formato, a) {
    track('download', formato);
    var chico = a.querySelector('small'), antes = chico.textContent;
    // Los navegadores de adentro de Instagram, Facebook o X no saben imprimir: window.print() no hace nada.
    if (formato === 'pdf' && /Instagram|FBAN|FBAV|Twitter|; wv\)/.test(navigator.userAgent)) { chico.textContent = t.navegador; return; }
    chico.textContent = t.bajando;
    if (formato === 'pdf') { imagenesListas().then(function () { cerrar(false); setTimeout(function () { window.print(); }, 50); }); return; }
    var slug = decodeURIComponent(location.pathname.replace(/\/+$/, '').split('/').pop());
    fetch('/members/api/session', { credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.text() : Promise.reject(); })
      .then(function (token) {
        return fetch(WEBHOOK + '/api/nota/' + formato + '?slug=' + encodeURIComponent(slug), { headers: { Authorization: 'Bearer ' + token.trim() } });
      })
      .then(function (r) { if (!r.ok) throw 0; return r.blob(); })
      .then(function (blob) {
        var link = document.createElement('a');
        link.href = URL.createObjectURL(blob); link.download = slug + '.' + formato;
        document.body.appendChild(link); link.click(); link.remove();
        setTimeout(function () { URL.revokeObjectURL(link.href); }, 4000);
        chico.textContent = antes; cerrar(false);
      })
      .catch(function () { chico.textContent = t.error; });
  }

  document.addEventListener('click', function (e) {
    var share = e.target.closest && e.target.closest('a[href="#/share"], [data-abrir-compartir]');
    if (share) {
      e.preventDefault(); e.stopPropagation();
      if (navigator.share && window.matchMedia('(pointer: coarse)').matches) {
        navigator.share({ title: titulo(), url: url() }).then(function () { track('share', 'nativo'); }).catch(function () {});
        return;
      }
      share.setAttribute('aria-haspopup', 'true');
      abrir(share, menuCompartir());
      return;
    }
    var desc = e.target.closest && e.target.closest('[data-abrir-descargar]');
    if (desc) { e.preventDefault(); e.stopPropagation(); sesionLista.then(function () { abrir(desc, menuDescargar()); }); return; }
    var op = e.target.closest && e.target.closest('[data-compartir]');
    if (op) {
      track('share', op.getAttribute('data-compartir'));
      if (op.getAttribute('data-compartir') === 'copiar') {
        e.preventDefault();
        var listo = function () { op.querySelector('small').textContent = t.copiado; setTimeout(function () { cerrar(true); }, 900); };
        if (navigator.clipboard) navigator.clipboard.writeText(url()).then(listo, listo); else listo();
      } else { setTimeout(function () { cerrar(false); }, 50); }
      return;
    }
    var d = e.target.closest && e.target.closest('[data-descargar]');
    if (d) { e.preventDefault(); bajar(d.getAttribute('data-descargar'), d); return; }
    if (e.target.closest && e.target.closest('[data-descargar-bloq]')) { cerrar(false); return; }
    if (abierto && !abierto.menu.contains(e.target)) cerrar(false);
  });
  document.addEventListener('c:cerrar-menus', function () { cerrar(false); });
  document.addEventListener('keydown', function (e) {
    if (!abierto) return;
    if (e.key === 'Escape') { cerrar(true); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      var items = [].slice.call(abierto.menu.querySelectorAll('[role="menuitem"]'));
      var i = items.indexOf(document.activeElement);
      items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
      e.preventDefault();
    }
  });

  // Botón Descargar en la cabecera: se agrega al lado de Compartir. La sesión define si se ve el candado.
  function ponerDescargar() {
    var comp = document.querySelector('.nota-cab-compartir');
    if (!comp || document.querySelector('[data-abrir-descargar]')) return;
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'btn neutro nota-cab-descargar'; b.setAttribute('data-abrir-descargar', '');
    b.setAttribute('aria-haspopup', 'true'); b.setAttribute('aria-expanded', 'false');
    b.innerHTML = svg('<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>') + '<span>' + (lang === 'es' ? 'Descargar' : 'Download') + '</span>';
    comp.insertAdjacentElement('afterend', b);
  }
  sesionLista = fetch('/members/api/member/', { credentials: 'same-origin' })
    .then(function (r) { return r.ok && r.status !== 204 ? r.json() : null; })
    .then(function (mem) { conSesion = !!mem; })
    .catch(function () { conSesion = false; });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ponerDescargar); else ponerDescargar();
})();
