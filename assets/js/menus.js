// Accesibilidad de menús y capas (rediseño C). Teclado y lectores de pantalla:
//   - Más+/More+: botón real; abre con click, Enter o Espacio; cierra con Esc, click afuera o al salir con Tab.
//   - Idioma y menú del celular: aria-expanded al día (los abre/cierra su propio script).
//   - Popup de suscripción: diálogo modal; el foco entra, queda atrapado y vuelve al cerrar; Esc cierra.
(function () {
  function listo(fn) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn); else fn(); }
  listo(function () {
    var cierres = [];
    document.querySelectorAll('.nav-dropdown').forEach(function (dd, i) {
      var t = dd.querySelector('.nav-link'), m = dd.querySelector('.nav-dropdown-menu');
      if (!t || !m) return;
      if (!m.id) m.id = 'menu-mas-' + i;
      t.setAttribute('aria-haspopup', 'true'); t.setAttribute('aria-expanded', 'false'); t.setAttribute('aria-controls', m.id);
      function abrir(v) { dd.classList.toggle('abierto', v); if (v) dd.classList.remove('sin-hover'); t.setAttribute('aria-expanded', v ? 'true' : 'false'); }
      t.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); abrir(!dd.classList.contains('abierto')); });
      t.addEventListener('keydown', function (e) {
        if (e.key !== 'ArrowDown') return;
        e.preventDefault(); abrir(true); var a = m.querySelector('a'); if (a) a.focus();
      });
      dd.addEventListener('focusout', function (e) { if (!dd.contains(e.relatedTarget)) abrir(false); });
      dd.addEventListener('keydown', function (e) { if (e.key === 'Escape' && dd.classList.contains('abierto')) { abrir(false); t.focus(); } });
      document.addEventListener('click', function (e) { if (!dd.contains(e.target)) abrir(false); });
      cierres.push(function () {
        abrir(false);
        // También se abre con :hover: queda bloqueado hasta que el mouse salga del menú.
        dd.classList.add('sin-hover');
        dd.addEventListener('mouseleave', function fuera() { dd.classList.remove('sin-hover'); dd.removeEventListener('mouseleave', fuera); });
        // :focus-within también lo mantiene abierto: se saca el foco si quedó adentro.
        if (dd.contains(document.activeElement)) document.activeElement.blur();
      });
    });

    function espejo(btn, abierto, nodo, attrs) {
      if (!btn || !nodo) return;
      var sync = function () { btn.setAttribute('aria-expanded', abierto() ? 'true' : 'false'); };
      sync(); new MutationObserver(sync).observe(nodo, { attributes: true, attributeFilter: attrs });
    }
    document.querySelectorAll('.lang-selector').forEach(function (s) {
      var t = s.querySelector('.lang-selector-toggle');
      if (t) t.setAttribute('aria-haspopup', 'true');
      espejo(t, function () { return s.classList.contains('is-open'); }, s, ['class']);
    });
    var mt = document.getElementById('nav-mobile-trigger'), mm = document.getElementById('nav-mobile');
    if (mt && mm) {
      mt.setAttribute('aria-controls', 'nav-mobile');
      espejo(mt, function () { return mm.style.display === 'flex'; }, mm, ['style']);
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && mm.style.display === 'flex') { mm.style.display = 'none'; mt.classList.remove('is-open'); mt.focus(); }
      });
    }

    // Al scrollear con un menú abierto, se cierran todos (antes quedaban flotando o se desarmaban
    // mientras la barra se escondía). Compartir/Descargar y el panel de la ruta escuchan c:cerrar-menus.
    document.querySelectorAll('.lang-selector').forEach(function (s) { cierres.push(function () { s.classList.remove('is-open'); }); });
    if (mt && mm) cierres.push(function () { if (mm.style.display === 'flex') { mm.style.display = 'none'; mt.classList.remove('is-open'); } });
    function hayAbierto() {
      return !!document.querySelector('.nav-dropdown.abierto, .nav-dropdown:focus-within, .nav-dropdown:not(.sin-hover):hover, .lang-selector.is-open, .c-menu, .panel-cuenta-c, .r421-panel:not([hidden])') ||
        !!(mm && mm.style.display === 'flex');
    }
    var desde = null;
    // cuenta.js corta la propagación del click (fase de captura): avisa con este evento para que se cierren los demás.
    document.addEventListener('c:cerrar-otros', function () { cierres.forEach(function (f) { f(); }); });
    window.addEventListener('scroll', function () {
      if (!hayAbierto()) { desde = null; return; }
      // Escribiendo en un campo de un panel (p. ej. el email del menú de cuenta): en el celular el teclado
      // mueve la ventana y eso no tiene que cerrarlo.
      var act = document.activeElement;
      if (act && /^(INPUT|TEXTAREA)$/.test(act.tagName) && act.closest('.panel-cuenta-c, .r421-panel, .c-menu')) { desde = window.scrollY; return; }
      if (desde === null) { desde = window.scrollY; return; }
      if (Math.abs(window.scrollY - desde) > 30) {
        cierres.forEach(function (f) { f(); });
        document.dispatchEvent(new CustomEvent('c:cerrar-menus'));
        desde = null;
      }
    }, { passive: true });

    var pop = document.getElementById('sub-popup');
    if (pop) {
      var card = pop.querySelector('.sub-popup-card'), titulo = pop.querySelector('.sub-popup-title'), antes = null;
      if (titulo && !titulo.id) titulo.id = 'sub-popup-titulo';
      if (card) { card.setAttribute('role', 'dialog'); card.setAttribute('aria-modal', 'true'); if (titulo) card.setAttribute('aria-labelledby', titulo.id); }
      var visible = function () { return pop.style.display && pop.style.display !== 'none'; };
      var estaba = visible();
      new MutationObserver(function () {
        var v = visible();
        if (v && !estaba) { antes = document.activeElement; var f = pop.querySelector('.sub-popup-btn, button, a'); if (f) setTimeout(function () { f.focus(); }, 30); }
        if (!v && estaba && antes && antes.focus) antes.focus();
        estaba = v;
      }).observe(pop, { attributes: true, attributeFilter: ['style'] });
      document.addEventListener('keydown', function (e) {
        if (!visible()) return;
        if (e.key === 'Escape') { var c = pop.querySelector('.sub-popup-close'); if (c) c.click(); return; }
        if (e.key !== 'Tab') return;
        var focos = [].slice.call(pop.querySelectorAll('a[href], button')).filter(function (x) { return x.offsetParent !== null; });
        if (!focos.length) return;
        var primero = focos[0], ultimo = focos[focos.length - 1];
        if (e.shiftKey && document.activeElement === primero) { e.preventDefault(); ultimo.focus(); }
        else if (!e.shiftKey && document.activeElement === ultimo) { e.preventDefault(); primero.focus(); }
      });
    }

    // Videos y embebidos sin título: el lector de pantalla anuncia "frame" sin más.
    document.querySelectorAll('iframe:not([title])').forEach(function (f) {
      var src = f.getAttribute('src') || '';
      f.setAttribute('title', /youtu/.test(src) ? 'Video de YouTube' : /spotify/.test(src) ? 'Audio de Spotify' : /vimeo/.test(src) ? 'Video de Vimeo' : 'Contenido embebido');
    });
  });
})();
