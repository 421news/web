// Menú de cuenta de la barra (rediseño C). El ícono de cuenta (.nav-cuenta):
//   sin sesión: lleva a la landing de acceso (Mi cuenta, ver acceso.js) con ?volver= la página actual;
//   con sesión: abre un desplegable con inicial, nombre, email y plan; Suscribite si es registrado;
//   Mis lecturas, Mi cuenta, Salir.
// El href del ícono queda como respaldo sin JS. Se cierra con Esc, click afuera o al scrollear (c:cerrar-menus).
(function () {
  var m = location.pathname.match(/^\/([a-z]{2})\//);
  var lang = m ? m[1] : 'es';
  var es = lang === 'es';
  var T = es ? {
    suscribite: 'Suscribite', lecturas: 'Mis lecturas',
    cuenta: 'Mi cuenta', salir: 'Salir', paga: 'Suscripción activa', gratis: 'Cuenta gratis'
  } : {
    suscribite: 'Subscribe', lecturas: 'My reading',
    cuenta: 'My account', salir: 'Sign out', paga: 'Active subscription', gratis: 'Free account'
  };
  var URL_ = es
    ? { cuenta: '/es/mi-suscripcion/', lecturas: '/es/mis-lecturas/', sub: '/es/suscribite/' }
    : { cuenta: '/en/my-subscription/', lecturas: '/en/my-reading/', sub: lang === 'en' ? '/en/subscribe/' : '/' + lang + '/subscribe/' };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };

  var miembro;  // undefined = sin consultar, null = sin sesión
  var pedido = fetch('/members/api/member/', { credentials: 'same-origin' })
    .then(function (r) { return r.ok && r.status !== 204 ? r.json() : null; })
    .catch(function () { return null; })
    .then(function (x) { miembro = x; return x; });

  var panel = null, boton = null;
  function cerrar(foco) {
    if (!panel) return;
    panel.remove(); panel = null;
    if (boton) { boton.setAttribute('aria-expanded', 'false'); if (foco) boton.focus(); }
  }
  function html() {
    var nombre = miembro.name || miembro.email || '';
    var paga = miembro.status === 'paid' || miembro.status === 'comped';
    return '<div class="pc-quien"><span class="pc-inicial" aria-hidden="true">' + esc((nombre.trim().charAt(0) || '?').toUpperCase()) + '</span>' +
      '<div><b>' + esc(miembro.name || '') + '</b><small>' + esc(miembro.email || '') + '</small><em>' + (paga ? T.paga : T.gratis) + '</em></div></div>' +
      (paga ? '' : '<a class="c-btn lleno pc-sub" href="' + URL_.sub + '">' + T.suscribite + '</a>') +
      '<a class="pc-link" href="' + URL_.lecturas + '">' + T.lecturas + '</a>' +
      '<a class="pc-link" href="' + URL_.cuenta + '">' + T.cuenta + '</a>' +
      '<button type="button" class="pc-link pc-salir">' + T.salir + '</button>';
  }
  function ubicar() {
    var r = boton.getBoundingClientRect();
    panel.style.top = Math.round(r.bottom + 10) + 'px';
    panel.style.right = Math.max(12, Math.round(window.innerWidth - r.right)) + 'px';
  }
  function abrir(btn) {
    if (!miembro) { if (window.acceso421) window.acceso421.ir('signin'); else location.href = URL_.cuenta; return; }
    if (panel) { var era = boton === btn; cerrar(false); if (era) return; }
    // Cerrar los otros menús (Más+, idioma, Compartir, ruta): el click no les llega porque se corta acá.
    document.dispatchEvent(new CustomEvent('c:cerrar-otros'));
    document.dispatchEvent(new CustomEvent('c:cerrar-menus'));
    boton = btn;
    panel = document.createElement('div');
    panel.className = 'panel-cuenta-c';
    panel.id = 'panel-cuenta';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', T.cuenta);
    panel.innerHTML = html();
    document.body.appendChild(panel);
    ubicar();
    btn.setAttribute('aria-expanded', 'true');
    var f = panel.querySelector('input, a, button'); if (f) f.focus();
  }

  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('.nav-cuenta');
    if (btn) {
      e.preventDefault(); e.stopPropagation();
      btn.setAttribute('aria-haspopup', 'dialog'); btn.setAttribute('aria-controls', 'panel-cuenta');
      if (miembro === undefined) pedido.then(function () { abrir(btn); }); else abrir(btn);
      return;
    }
    if (panel && e.target.closest && e.target.closest('.pc-salir')) {
      fetch('/members/api/session', { method: 'DELETE', credentials: 'same-origin' }).then(function () { location.reload(); });
      return;
    }
    if (panel && !panel.contains(e.target)) cerrar(false);
  }, true);
  document.addEventListener('keydown', function (e) { if (panel && e.key === 'Escape') cerrar(true); });
  document.addEventListener('c:cerrar-menus', function () { cerrar(false); });
  // Al redimensionar se reubica, no se cierra.
  window.addEventListener('resize', function () { if (panel && boton) ubicar(); });
})();
