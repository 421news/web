(function () {
  var container = document.getElementById('revista-container');
  if (!container) return;

  var CONTENT_KEY = '420da6f85b5cc903b347de9e33';
  var PAGE_SLUG = 'revista-421';
  var PROXY = 'https://webhook-hreflang.onrender.com';

  var isMember = false;
  var isPaid = false;
  var gatedNum = null;   // número que todavía no se liberó (adelanto de suscriptores)
  // Números que tienen EPUB. A diferencia del PDF, el EPUB NO se libera nunca:
  // es un beneficio de la suscripción. La URL del archivo no viaja al navegador,
  // se pide al server con el JWT del member, igual que el PDF del mes.
  var epubNums = [];

  // --- i18n ---------------------------------------------------------------
  // La página en inglés (/en/magazine/) lee EXACTAMENTE la misma página de Ghost
  // que /es/revista-421/. No se duplica en un segundo post a propósito: el gate
  // del número nuevo depende de que su file card exista en un solo lugar, y una
  // copia en inglés volvería a publicar la URL del PDF que el gate saca del HTML.
  // Por eso lo que se traduce es la CAPA de presentación, no la fuente.
  var LANG = window.location.pathname.indexOf('/en/') === 0 ? 'en' : 'es';
  var T = {
    es: {
      badgeAdelanto: 'Adelanto suscriptores', descargar: 'Descargar PDF', leer: 'Leer',
      suscribite: 'Suscribite para leerlo ya', registrate: 'Registrate para descargar',
      verTapa: 'Ver tapa', preparando: 'Preparando...', falloDescarga: 'No se pudo, reintentá',
      epub: 'Bajar EPUB', epubLocked: 'Registrate para el EPUB',
      menu: 'Descargar', pdfDesc: 'Para leer en la compu o imprimir', epubDesc: 'Para e-readers y el celular',
      soloSuscriptores: 'Para suscriptores', soloRegistrados: 'Registrate gratis para bajarla',
      nombre: 'Revista 421', subscribeUrl: '/es/suscribite/',
      etiqueta: 'Revista 421 · archivo', anteriores: 'Números anteriores', numeros: 'números',
      nuevo: 'Último número · para suscriptores',
      dek: 'Una revista digital que reunió parte de lo que salió en 421, con diseñadores, fotógrafos e ilustradores invitados. Ya no se publica: acá queda el archivo completo.',
      epubTodos: 'Con tu cuenta gratis descargás todos los números en PDF y en EPUB, para leer en e-readers.'
    },
    en: {
      badgeAdelanto: 'Subscriber early access', descargar: 'Download PDF', leer: 'Read',
      suscribite: 'Subscribe to read it now', registrate: 'Sign up to download',
      verTapa: 'View cover', preparando: 'Preparing...', falloDescarga: 'Failed, try again',
      epub: 'Download EPUB', epubLocked: 'Sign up for the EPUB',
      menu: 'Download', pdfDesc: 'To read on a computer or print', epubDesc: 'For e-readers and phones',
      soloSuscriptores: 'For subscribers', soloRegistrados: 'Sign up for free to download it',
      nombre: '421 Magazine', subscribeUrl: '/en/subscribe/',
      etiqueta: '421 Magazine · archive', anteriores: 'Past issues', numeros: 'issues',
      nuevo: 'Last issue · for subscribers',
      dek: 'A digital magazine that collected some of the best of 421, with guest designers, photographers and illustrators. It is no longer published: this is the full archive. The magazine is in Spanish.',
      epubTodos: 'With a free account you can download every issue in PDF and in EPUB, for e-readers.'
    }
  }[LANG];

  var MESES = {
    'enero': 'January', 'febrero': 'February', 'marzo': 'March', 'abril': 'April',
    'mayo': 'May', 'junio': 'June', 'julio': 'July', 'agosto': 'August',
    'septiembre': 'September', 'setiembre': 'September', 'octubre': 'October',
    'noviembre': 'November', 'diciembre': 'December'
  };

  // Los títulos de cada número viven en los h2 de la página de Ghost, en castellano.
  // Traducirlos acá es la contrapartida de no duplicar la página: cuando sale un
  // número nuevo hay que agregar una línea. Si falta, cae al título en castellano
  // en vez de romperse — un título sin traducir es mejor que una tarjeta vacía.
  var TITULOS_EN = {
    // 21 y 22 no llevan título en la página, sólo la fecha.
    20: 'Anime',
    19: 'Autonomy #2',
    18: 'Land, Yarvin, Sloterdijk',
    17: 'How to start writing',
    16: 'Behind the veil',
    15: 'Digital ruins',
    14: 'Artificial intelligence',
    13: 'Isometric perspective',
    12: 'Manga / Anime',
    11: 'Autonomy',
    10: 'Video games',
    9: 'Gadgets',
    8: 'Rock & Roll',
    7: 'Technology',
    6: 'Magic: The Gathering',
    5: 'Warhammer 40K',
    4: 'Vol. 4', 3: 'Vol. 3', 2: 'Vol. 2', 1: 'Vol. 1'
  };

  var ROLES_EN = {
    'portada': 'Cover', 'portada y diagramación': 'Cover and layout',
    'diseño': 'Design', 'diagramación': 'Layout',
    'ilustraciones': 'Illustrations', 'ilustración': 'Illustration',
    'ilustración de portada': 'Cover illustration',
    'ilustración interna': 'Interior illustration',
    'ilustraciones internas': 'Interior illustrations',
    'ilustraciones con ia': 'AI illustrations',
    'fotografía': 'Photography', 'fotos': 'Photos',
    'fotos de consolas': 'Console photos', 'crédito': 'Credit'
  };

  function traducirFecha(fecha) {
    if (LANG !== 'en') return fecha;
    return fecha.replace(/([A-Za-zÁÉÍÓÚáéíóú]+)\s+(\d{4})/, function (_, mes, anio) {
      return (MESES[mes.toLowerCase()] || mes) + ' ' + anio;
    });
  }
  function traducirTitulo(numero, titulo) {
    if (LANG !== 'en') return titulo;
    return TITULOS_EN[numero] || titulo;
  }
  function traducirRol(rol) {
    if (LANG !== 'en') return rol;
    return ROLES_EN[String(rol).toLowerCase().trim()] || rol;
  }

  var svgDownload = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';
  var svgExpand = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="M21 3l-7 7"/><path d="M3 21l7-7"/></svg>';
  var svgLock = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>';

  // El segmento va en el NOMBRE del evento (revista_download_wizard / _free), no en un
  // parámetro: GA4 reporta eventName sin configurar nada, mientras que desglosar por un
  // parámetro custom exige registrar una custom dimension en el Admin — que además no es
  // retroactiva. Con tres nombres la cardinalidad no es un problema.
  function track(base, numero, segmentoForzado) {
    if (typeof gtag !== 'function') return;
    var seg = segmentoForzado || (isPaid ? 'wizard' : (isMember ? 'free' : 'anon'));
    var name = base === 'revista_download' ? base + '_' + seg : base;
    gtag('event', name, {
      event_category: 'revista',
      event_label: 'issue-' + numero,
      value: numero
    });
  }

  function parseIssues(html) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var headings = doc.querySelectorAll('h2');
    var issues = [];

    headings.forEach(function (h2) {
      var text = h2.textContent.trim();
      var match = text.match(/#(\d+)\s*-\s*([^-]+?)(?:\s*-\s*(.+))?$/);
      if (!match) return;

      var numero = parseInt(match[1], 10);
      var fecha = match[2].trim();
      var titulo = match[3] ? match[3].trim() : T.nombre + ' #' + numero;

      var cover = '';
      var creditos = [];
      var figure = h2.nextElementSibling;
      // Un h2 vacío (queda fácil en el editor de Ghost) no corta la edición.
      var esCorte = function (el) { return el.matches('h2') && el.textContent.trim() !== ''; };
      while (figure && !figure.matches('figure.kg-image-card') && !esCorte(figure)) {
        figure = figure.nextElementSibling;
      }
      if (figure && figure.matches('figure.kg-image-card')) {
        var img = figure.querySelector('img.kg-image');
        if (img) cover = img.src;

        var caption = figure.querySelector('figcaption');
        if (caption) {
          var nodes = caption.childNodes;
          var currentRol = '';
          for (var i = 0; i < nodes.length; i++) {
            var node = nodes[i];
            if (node.nodeType === 1) {
              var tag = node.tagName.toLowerCase();
              if ((tag === 'b' || tag === 'strong') && !node.querySelector('a')) {
                var rolText = node.textContent.trim().replace(/:$/, '');
                if (rolText) currentRol = rolText;
              }
              if (tag === 'a') {
                creditos.push({ rol: currentRol || 'Crédito', nombre: node.textContent.trim(), url: node.href });
                currentRol = '';
              }
              if ((tag === 'b' || tag === 'strong') && node.querySelector('a')) {
                var innerLink = node.querySelector('a');
                if (innerLink) {
                  var allText = node.textContent.trim();
                  var linkText = innerLink.textContent.trim();
                  if (allText !== linkText) {
                    currentRol = allText.replace(linkText, '').replace(/:$/, '').trim();
                  }
                  creditos.push({ rol: currentRol || 'Crédito', nombre: linkText, url: innerLink.href });
                  currentRol = '';
                }
              }
            }
          }
        }
      }

      var pdf = '';
      var size = '';
      var fileCard = figure ? figure.nextElementSibling : h2.nextElementSibling;
      while (fileCard && !fileCard.matches('.kg-file-card') && !esCorte(fileCard)) {
        fileCard = fileCard.nextElementSibling;
      }
      if (fileCard && fileCard.matches('.kg-file-card')) {
        var link = fileCard.querySelector('a.kg-file-card-container');
        if (link) pdf = link.href;
        var sizeEl = fileCard.querySelector('.kg-file-card-filesize');
        if (sizeEl) size = sizeEl.textContent.trim();
      }

      if (cover) {
        issues.push({ numero: numero, titulo: titulo, fecha: fecha, cover: cover, pdf: pdf, size: size, creditos: creditos });
      }
    });

    return issues;
  }

  // Qué botones corresponden a cada número según la sesión (gateado, PDF liberado, EPUB).
  // La misma lógica alimenta la cabecera del último número y la grilla de los anteriores.
  function botones(issue, corto) {
    // corto: en la grilla de anteriores los botones dicen sólo PDF / EPUB (el texto completo va en title).
    var L = function (largo, breve) { return corto ? breve : largo; };
    // El número gateado no trae PDF en el HTML a propósito: su URL vive solo en el server.
    var esGateado = !issue.pdf && issue.numero === gatedNum;
    var downloadBtn = '';
    if (esGateado) {
      downloadBtn = isPaid
        ? '<a href="#" class="revista-btn-download revista-btn-gated" data-gated="' + issue.numero + '" title="' + T.descargar + '">' + svgDownload + ' ' + L(T.descargar, 'PDF') + '</a>'
        : '<a href="' + T.subscribeUrl + '" class="revista-btn-download revista-btn-locked" data-locked="' + issue.numero + '" title="' + T.suscribite + '">' + svgLock + ' ' + L(T.suscribite, 'PDF') + '</a>';
    } else if (issue.pdf) {
      downloadBtn = isMember
        ? '<a href="' + issue.pdf + '" class="revista-btn-download" data-issue="' + issue.numero + '" download title="' + T.descargar + '">' + svgDownload + ' ' + L(T.descargar + (issue.size ? ' (' + issue.size + ')' : ''), 'PDF') + '</a>'
        : '<a href="#" class="revista-btn-download revista-btn-locked" data-signup="1" title="' + T.registrate + '">' + svgLock + ' ' + L(T.registrate, 'PDF') + '</a>';
    }
    // El EPUB es para cualquier registrado (hasta el 2026-12-27, sólo para los que pagaban).
    var epubBtn = '';
    if (epubNums.indexOf(issue.numero) !== -1) {
      epubBtn = isMember
        ? '<a href="#" class="revista-btn-epub" data-epub="' + issue.numero + '" title="' + T.epub + '">' + svgDownload + ' ' + L(T.epub, 'EPUB') + '</a>'
        : '<a href="#" class="revista-btn-epub revista-btn-epub-locked" data-signup="1" title="' + T.epubLocked + '">' + svgLock + ' ' + L(T.epubLocked, 'EPUB') + '</a>';
    }
    // Leer: abre el PDF en el visor (partials/visor-pdf.hbs) con las mismas reglas que la
    // descarga. La tapa hace lo mismo que Leer; si no se puede leer, lleva a registrarse
    // o a suscribirse, igual que el botón bloqueado.
    var nombre = T.nombre + ' #' + issue.numero;
    var leerBtn = '';
    var tapa = '';     // atributos del link de la tapa
    var tapaCls = '';  // su clase, aparte: la grilla le suma rev-item-img
    if (esGateado && isPaid) {
      leerBtn = '<a href="#" class="revista-btn-leer" data-leer-gated="' + issue.numero + '" data-titulo="' + nombre + '">' + T.leer + '</a>';
      tapa = 'href="#" data-leer-gated="' + issue.numero + '" data-titulo="' + nombre + '"';
    } else if (esGateado) {
      tapa = 'href="' + T.subscribeUrl + '" data-locked="' + issue.numero + '"';
      tapaCls = 'revista-btn-locked';
    } else if (issue.pdf && isMember) {
      leerBtn = '<a href="' + issue.pdf + '" target="_blank" rel="noopener" class="revista-btn-leer vr-leer" data-leer="' + issue.numero + '" data-titulo="' + nombre + '">' + T.leer + '</a>';
      tapaCls = 'vr-leer';
      tapa = 'href="' + issue.pdf + '" target="_blank" rel="noopener" data-leer="' + issue.numero + '" data-titulo="' + nombre + '"';
    } else if (issue.pdf) {
      tapa = 'href="#" data-signup="1"';
      tapaCls = 'revista-btn-locked';
    } else {
      tapa = 'href="' + issue.cover + '" target="_blank" rel="noopener"';
    }
    return { esGateado: esGateado, leer: leerBtn, tapa: tapa, tapaCls: tapaCls, pdf: downloadBtn, epub: epubBtn };
  }
  function creditos(issue) {
    return issue.creditos.map(function (c) {
      var nameHtml = c.url ? '<a href="' + c.url + '" target="_blank" rel="noopener">' + c.nombre + '</a>' : c.nombre;
      return '<span><span class="revista-credit-rol">' + traducirRol(c.rol) + ':</span> ' + nameHtml + '</span>';
    }).join(' · ');
  }

  // Rediseño C: el último número, bien destacado (tapa grande, título, créditos, bajada y botones).
  function renderHero(issue, total) {
    var b = botones(issue);
    return '<section class="rev-hero' + (b.esGateado ? ' rev-hero-gated' : '') + '">' +
      '<figure class="rev-tapa"><a class="' + b.tapaCls + '" ' + b.tapa + '><img src="' + issue.cover + '" alt="' + T.nombre + ' #' + issue.numero + '"></a></figure>' +
      '<div class="rev-txt">' +
        '<span class="c-fino">' + T.etiqueta + '</span>' +
        '<h2 class="rev-titulo">#' + issue.numero + ' · ' + traducirTitulo(issue.numero, issue.titulo) + '</h2>' +
        '<p class="rev-meta">' + traducirFecha(issue.fecha) + (issue.creditos.length ? ' · ' + creditos(issue) : '') + '</p>' +
        '<p class="c-dek rev-dek">' + T.dek + '</p>' +
        (b.esGateado && !isPaid ? '<span class="rev-candado">' + svgLock + ' ' + T.nuevo + '</span>' : '') +
        '<div class="rev-acciones">' + b.leer + b.pdf + b.epub + '</div>' +
        (epubNums.length ? '<p class="rev-nota">' + T.epubTodos + '</p>' : '') +
      '</div>' +
    '</section>';
  }
  // Menú "Descargar ▾" de la grilla de anteriores (2026-10-16, pedido del usuario): un solo botón que
  // despliega PDF y EPUB con el estilo del menú de la nota (.c-menu de compartir.js). Sin "Leer": la tapa
  // ya abre la revista. Las reglas de acceso son las mismas de botones(); los ítems llevan los mismos
  // data-* que leen los manejadores de clic de abajo.
  function menuItem(nombre, desc, attrs, bloq) {
    return '<a role="menuitem" class="c-menu-item' + (bloq ? ' bloq' : '') + '" ' + attrs + '><b>' + (bloq ? svgLock : '') + nombre + '</b><small>' + desc + '</small></a>';
  }
  function menuDescargas(issue) {
    var esGateado = !issue.pdf && issue.numero === gatedNum;
    var items = '';
    if (esGateado) {
      items += isPaid
        ? menuItem('PDF', T.pdfDesc, 'href="#" data-gated="' + issue.numero + '"')
        : menuItem('PDF', T.soloSuscriptores, 'href="' + T.subscribeUrl + '" data-locked="' + issue.numero + '"', true);
    } else if (issue.pdf) {
      items += isMember
        ? menuItem('PDF', T.pdfDesc + (issue.size ? ' · ' + issue.size : ''), 'href="' + issue.pdf + '" download data-issue="' + issue.numero + '"')
        : menuItem('PDF', T.soloRegistrados, 'href="#" data-signup="1"', true);
    }
    if (epubNums.indexOf(issue.numero) !== -1) {
      items += isMember
        ? menuItem('EPUB', T.epubDesc, 'href="#" data-epub="' + issue.numero + '"')
        : menuItem('EPUB', T.soloRegistrados, 'href="#" data-signup="1"', true);
    }
    if (!items) return '';
    return '<span class="rev-dls">' +
      '<button type="button" class="rev-dl-btn" data-rev-menu aria-haspopup="true" aria-expanded="false">' + svgDownload + ' ' + T.menu +
        ' <svg class="rev-dl-flecha" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button>' +
      '<span class="c-menu rev-menu" role="menu" hidden>' + items + '</span>' +
    '</span>';
  }
  // Los números anteriores: grilla de tapas con su menú de descargas.
  function renderTapa(issue) {
    var b = botones(issue, true);
    return '<figure class="rev-item">' +
      '<a class="rev-item-img ' + b.tapaCls + '" ' + b.tapa + '><img src="' + issue.cover + '" alt="' + T.nombre + ' #' + issue.numero + '" loading="lazy"></a>' +
      '<figcaption><b>#' + issue.numero + ' · ' + traducirTitulo(issue.numero, issue.titulo) + '</b>' +
        '<span class="rev-item-fecha">' + traducirFecha(issue.fecha) + '</span>' +
        menuDescargas(issue) +
      '</figcaption>' +
    '</figure>';
  }

  // Archivo protegido (PDF gateado o EPUB): lo sirve el server con el JWT del member.
  function pedirProtegido(ruta, numero) {
    return fetch('/members/api/session', { credentials: 'same-origin' })
      .then(function (r) { return r.text(); })
      .then(function (token) {
        return fetch(PROXY + ruta + numero, {
          headers: { 'Authorization': 'Bearer ' + token.trim() }
        });
      })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.blob();
      });
  }

  // Desde el menú, el "Preparando..." se muestra en el botón Descargar (el menú se cierra al elegir).
  function avisoEn(el) {
    var caja = el.closest('.rev-menu') && el.closest('.rev-dls');
    return (caja && caja.querySelector('[data-rev-menu]')) || el;
  }
  function descargarProtegido(ruta, numero, btn, ext, evento) {
    var original = btn.innerHTML;
    btn.innerHTML = svgDownload + ' ' + T.preparando;
    pedirProtegido(ruta, numero)
      .then(function (blob) {
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = T.nombre + ' #' + numero + '.' + ext;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
        track(evento, numero, 'wizard');
        btn.innerHTML = original;
      })
      .catch(function () {
        btn.innerHTML = svgLock + ' ' + T.falloDescarga;
        setTimeout(function () { btn.innerHTML = original; }, 3000);
      });
  }

  // Leer el número gateado (sólo los que pagan): llega como blob y se abre en el visor.
  // Sin visor (celular) se descarga, como el botón de PDF.
  function leerProtegido(numero, btn) {
    if (!window.visorPdf || !window.visorPdf.disponible()) {
      // Si vino de la tapa, el "Preparando..." no puede pisar la imagen.
      var destino = btn.classList.contains('revista-btn-leer') ? btn : document.createElement('span');
      descargarProtegido('/api/revista/descarga/', numero, destino, 'pdf', 'revista_download');
      return;
    }
    var original = btn.innerHTML;
    if (btn.classList.contains('revista-btn-leer')) btn.innerHTML = T.preparando;
    pedirProtegido('/api/revista/descarga/', numero)
      .then(function (blob) {
        var url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
        window.visorPdf.abrir(url, btn.getAttribute('data-titulo'));
        track('revista_leer', numero, 'wizard');
        btn.innerHTML = original;
      })
      .catch(function () {
        if (!btn.classList.contains('revista-btn-leer')) return;
        btn.innerHTML = T.falloDescarga;
        setTimeout(function () { btn.innerHTML = original; }, 3000);
      });
  }

  // Menú "Descargar ▾": abre uno a la vez; se cierra al elegir, con un clic afuera o con Escape.
  var menuAbierto = null;
  function cerrarMenu(devolverFoco) {
    if (!menuAbierto) return;
    menuAbierto.menu.hidden = true;
    menuAbierto.btn.setAttribute('aria-expanded', 'false');
    if (devolverFoco) menuAbierto.btn.focus();
    menuAbierto = null;
  }
  document.addEventListener('click', function (e) {
    if (menuAbierto && !menuAbierto.btn.parentNode.contains(e.target)) cerrarMenu(false);
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') cerrarMenu(true); });

  container.addEventListener('click', function (e) {
    var abrirMenu = e.target.closest('[data-rev-menu]');
    if (abrirMenu) {
      e.preventDefault();
      var yaAbierto = menuAbierto && menuAbierto.btn === abrirMenu;
      cerrarMenu(false);
      if (yaAbierto) return;
      var menu = abrirMenu.nextElementSibling;
      menu.hidden = false;
      // Si no entra a la derecha (columna derecha en el celular), se abre hacia la izquierda.
      menu.style.left = ''; menu.style.right = '';
      if (menu.getBoundingClientRect().right > document.documentElement.clientWidth - 8) { menu.style.left = 'auto'; menu.style.right = '0'; }
      abrirMenu.setAttribute('aria-expanded', 'true');
      menuAbierto = { btn: abrirMenu, menu: menu };
      var primero = menu.querySelector('[role="menuitem"]'); if (primero) primero.focus();
      return;
    }
    // Elegir una opción del menú cierra el menú (la descarga sigue su curso abajo).
    if (menuAbierto && menuAbierto.menu.contains(e.target)) setTimeout(function () { cerrarMenu(false); }, 0);

    var leerGated = e.target.closest('[data-leer-gated]');
    if (leerGated) {
      e.preventDefault();
      leerProtegido(parseInt(leerGated.getAttribute('data-leer-gated'), 10), leerGated);
      return;
    }

    // Los PDF liberados los abre visor-pdf.js (a.vr-leer); acá sólo se registra.
    var leer = e.target.closest('[data-leer]');
    if (leer) {
      track('revista_leer', parseInt(leer.getAttribute('data-leer'), 10));
      return;
    }

    var gated = e.target.closest('.revista-btn-gated, .rev-menu [data-gated]');
    if (gated) {
      e.preventDefault();
      descargarProtegido('/api/revista/descarga/', parseInt(gated.getAttribute('data-gated'), 10), avisoEn(gated), 'pdf', 'revista_download');
      return;
    }

    var epub = e.target.closest('.revista-btn-epub, .rev-menu [data-epub]');
    if (epub && !epub.classList.contains('revista-btn-epub-locked')) {
      e.preventDefault();
      descargarProtegido('/api/revista/epub/', parseInt(epub.getAttribute('data-epub'), 10), avisoEn(epub), 'epub', 'revista_epub_download');
      return;
    }

    var locked = e.target.closest('.revista-btn-locked, .revista-btn-epub-locked, .rev-menu [data-locked], .rev-menu [data-signup]');
    if (locked) {
      if (locked.hasAttribute('data-signup')) {
        e.preventDefault();
        // Modal y no la landing: la persona quiere esta revista, que no pierda la página (acceso.js).
        if (window.acceso421) window.acceso421.abrir('signup'); else window.location.hash = '#/portal/signup/free';
        return;
      }
      // El del mes: deja pasar el click a la pagina de suscripcion, solo lo registra.
      track('revista_locked_click', parseInt(locked.getAttribute('data-locked'), 10));
      return;
    }

    var dl = e.target.closest('.revista-btn-download[data-issue], .rev-menu [data-issue]');
    if (dl) track('revista_download', parseInt(dl.getAttribute('data-issue'), 10));
  });

  // Estado del member. Normalización igual a comments.js: comped llega como paid:true,
  // y son 216 de los ~225 que pagan — con status==='paid' a secas quedarían afuera.
  var memberPromise = fetch('/members/api/member/', { credentials: 'same-origin' })
    .then(function (res) { return (!res.ok || res.status === 204) ? null : res.json(); })
    .then(function (member) {
      if (member && member.email) {
        isMember = true;
        isPaid = member.paid === true ||
          member.status === 'paid' || member.status === 'comped' ||
          !!(member.subscriptions && member.subscriptions.length);
        // Plan Apoyo (US$3): paga, pero no abre lo cerrado (mismo criterio que revista-gate.js).
        if ((member.subscriptions || []).length > 0 && member.subscriptions.every(function (s) { return s.tier && s.tier.slug === 'apoyo'; })) isPaid = false;
      }
    })
    .catch(function () {});

  // Qué número está gateado. Si el server no contesta, caemos a "el más nuevo sin PDF",
  // que es la misma conclusión por otro camino.
  var gatedPromise = fetch(PROXY + '/api/revista/estado')
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (d) {
      if (!d) return;
      if (typeof d.gated === 'number') gatedNum = d.gated;
      if (Array.isArray(d.epubs)) epubNums = d.epubs;
    })
    .catch(function () {});

  Promise.all([memberPromise, gatedPromise])
    .then(function () {
      return fetch('/ghost/api/content/pages/slug/' + PAGE_SLUG + '/?key=' + CONTENT_KEY + '&formats=html', { headers: { 'Accept-Version': 'v5.0' } });
    })
    .then(function (res) { return res.json(); })
    .then(function (data) {
      var page = data.pages && data.pages[0];
      if (!page || !page.html) return;

      var issues = parseIssues(page.html);
      if (!issues.length) return;

      if (gatedNum === null) {
        var newest = issues.reduce(function (a, b) { return b.numero > a.numero ? b : a; });
        if (!newest.pdf) gatedNum = newest.numero;
      }

      var orden = issues.slice().sort(function (a, b) { return b.numero - a.numero; });
      var html = renderHero(orden[0], orden.length);
      if (orden.length > 1) {
        html += '<section class="rev-anteriores"><div class="c-sec-head"><h2>' + T.anteriores + '</h2><span class="c-fino">' + (orden.length - 1) + ' ' + T.numeros + '</span></div>' +
          '<div class="rev-grilla">' + orden.slice(1).map(renderTapa).join('') + '</div></section>';
      }
      container.innerHTML = html;
    });
})();
