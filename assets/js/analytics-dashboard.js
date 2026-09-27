(function() {
  'use strict';

  var chartMonthly = null;
  var chartChannel = null;
  var chartDevice = null;
  var DATA = null;
  var ALL_MONTHS = [];
  var EVENT_MAP = {};

  // Subscribe CTA entry points (GA4 event → label)
  var CTA_EVENTS = [
    { ev: 'popup_cta_click', label: 'Popup' },
    { ev: 'sticky_subscribe_click', label: 'Barra fija (mobile)' },
    { ev: 'nav_subscribe_click', label: 'Nav' },
    { ev: 'post_subscribe_click', label: 'Post (header)' },
    { ev: 'midpost_subscribe_click', label: 'Post (mitad)' },
    { ev: 'home_banner_subscribe_click', label: 'Home (banner)' },
    { ev: 'revista_wizard_cta_click', label: 'Revista' }
  ];
  // Conversion funnel (ordered steps)
  var FUNNEL_STEPS = [
    { ev: 'sign_up_intent', label: 'Intención de registro' },
    { ev: 'begin_checkout', label: 'Checkout iniciado' },
    { ev: 'payment_method_selected', label: 'Método de pago' },
    { ev: 'purchase_initiated', label: 'Compra iniciada' },
    { ev: 'sign_up', label: 'Registro completado' }
  ];
  // Device category → { label, color }
  var DEVICE_META = {
    'mobile': { label: 'Mobile', color: '#17a583' },
    'desktop': { label: 'Desktop', color: '#fcd221' },
    'tablet': { label: 'Tablet', color: '#e07c24' },
    'smart tv': { label: 'Smart TV', color: '#6c5ce7' }
  };

  // Central state
  var state = {
    monthFrom: null,
    monthTo: null,
    granularity: 'month', // 'day' | 'week' | 'month'
    tab: 'articles',
    lang: 'all',
    search: '',
    sort: 'pv',
    sortDir: 'desc',
    page: 1,
    perPage: 25
  };

  var MES_ABBR = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];

  Promise.all([
    window.__ga4Data,
    new Promise(function(r) {
      if (document.readyState !== 'loading') r();
      else document.addEventListener('DOMContentLoaded', r);
    })
  ]).then(function(res) {
    DATA = res[0];
    if (!DATA) return;
    ALL_MONTHS = DATA.monthly.map(function(m) { return m.month; });
    state.monthFrom = 0;
    state.monthTo = ALL_MONTHS.length - 1;
    init();
  });

  // === Formatting ===
  function fmt(n) { return n.toLocaleString('es-AR'); }
  function fmtDuration(seconds) {
    var m = Math.floor(seconds / 60);
    var s = Math.round(seconds % 60);
    return m + 'm ' + (s < 10 ? '0' : '') + s + 's';
  }
  function fmtPct(decimal) { return (decimal * 100).toFixed(1) + '%'; }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function parseYMD(s) { return new Date(parseInt(s.slice(0, 4)), parseInt(s.slice(4, 6)) - 1, parseInt(s.slice(6, 8))); }
  function fmtDayLabel(s) { var d = parseYMD(s); return d.getDate() + ' ' + MES_ABBR[d.getMonth()]; }
  function hasDaily() { return DATA && DATA.daily && DATA.daily.length > 0; }

  // === Traffic series by granularity (day / week / month) ===
  // Returns array of { label, pv, s, u, d, b } bounded by the selected month range.
  // Pageviews de mtg.421.news (ya incluidas en pv, misma propiedad GA4) y de txt.421.news (aparte:
  // sin GA4) para una clave de mes 'YYYYMM' o de día 'YYYYMMDD'. Ver DATA.alcance en el webhook.
  function sitios(clave) {
    var a = DATA.alcance && (clave.length === 6 ? DATA.alcance.meses : DATA.alcance.dias);
    var x = a && a[clave];
    return { mtg: x && x.mtg ? x.mtg.pv : 0, txt: x && x.txt ? x.txt.pv : 0 };
  }
  function conSitios(p, clave) {
    var st = sitios(clave);
    p.mtg = st.mtg; p.txt = st.txt; p.pv421 = p.pv - st.mtg;
    return p;
  }

  function getTrafficSeries() {
    if (state.granularity === 'month' || !hasDaily()) {
      return DATA.monthly.slice(state.monthFrom, state.monthTo + 1).map(function(m) {
        return conSitios({ label: m.label, pv: m.pv, s: m.s, u: m.u, d: m.d, b: m.b }, m.month);
      });
    }
    var fromYM = ALL_MONTHS[state.monthFrom];
    var toYM = ALL_MONTHS[state.monthTo];
    var days = DATA.daily.filter(function(d) { var ym = d.date.slice(0, 6); return ym >= fromYM && ym <= toYM; });

    if (state.granularity === 'day') {
      return days.map(function(d) {
        return conSitios({ label: fmtDayLabel(d.date), pv: d.pv, s: d.s, u: d.u, d: d.d, b: d.b }, d.date);
      });
    }

    // Weekly: bucket by ISO Monday. Duration weighted by pv, bounce weighted by sessions.
    var buckets = {};
    days.forEach(function(d) {
      var dt = parseYMD(d.date);
      var dow = (dt.getDay() + 6) % 7; // Monday = 0
      var monday = new Date(dt);
      monday.setDate(dt.getDate() - dow);
      var key = monday.getFullYear() + pad2(monday.getMonth() + 1) + pad2(monday.getDate());
      if (!buckets[key]) buckets[key] = { date: key, pv: 0, s: 0, u: 0, dw: 0, bw: 0, mtg: 0, txt: 0 };
      var bk = buckets[key];
      var st = sitios(d.date);
      bk.pv += d.pv; bk.s += d.s; bk.u += d.u; bk.mtg += st.mtg; bk.txt += st.txt;
      bk.dw += (d.d || 0) * d.pv; bk.bw += (d.b || 0) * d.s;
    });
    return Object.keys(buckets).sort().map(function(k) {
      var bk = buckets[k];
      return {
        label: 'Sem ' + fmtDayLabel(bk.date),
        pv: bk.pv, s: bk.s, u: bk.u, mtg: bk.mtg, txt: bk.txt, pv421: bk.pv - bk.mtg,
        d: bk.pv ? Math.round(bk.dw / bk.pv) : 0,
        b: bk.s ? bk.bw / bk.s : 0
      };
    });
  }

  // === Aggregation ===
  function aggregateItem(item) {
    var from = ALL_MONTHS[state.monthFrom];
    var to = ALL_MONTHS[state.monthTo];
    var pv = 0, u = 0, dWeighted = 0;
    for (var ym in item.m) {
      if (ym >= from && ym <= to) {
        var md = item.m[ym];
        pv += md.pv;
        u += md.u;
        dWeighted += (md.d || 0) * md.pv;
      }
    }
    return { pv: pv, u: u, d: pv > 0 ? Math.round(dWeighted / pv) : 0 };
  }

  function aggregateChannel(ch) {
    var from = ALL_MONTHS[state.monthFrom];
    var to = ALL_MONTHS[state.monthTo];
    var s = 0, u = 0;
    for (var ym in ch.m) {
      if (ym >= from && ym <= to) {
        s += ch.m[ym].s;
        u += ch.m[ym].u;
      }
    }
    return { s: s, u: u };
  }

  function eventTotal(name) {
    var e = EVENT_MAP[name];
    if (!e) return 0;
    var from = ALL_MONTHS[state.monthFrom];
    var to = ALL_MONTHS[state.monthTo];
    var t = 0;
    for (var ym in e.m) { if (ym >= from && ym <= to) t += e.m[ym].c; }
    return t;
  }

  function sumMonthlyRange(key) {
    var total = 0;
    for (var i = state.monthFrom; i <= state.monthTo; i++) total += DATA.monthly[i][key];
    return total;
  }
  function avgMonthlyRange(key) {
    var total = 0;
    for (var i = state.monthFrom; i <= state.monthTo; i++) total += DATA.monthly[i][key];
    return total / (state.monthTo - state.monthFrom + 1);
  }

  // === Filtering ===
  function getFilteredItems() {
    var items = state.tab === 'articles' ? DATA.articles : DATA.pages;
    // Language filter
    if (state.lang === 'es') {
      items = items.filter(function(a) { return !a.en; });
    } else if (state.lang === 'en') {
      items = items.filter(function(a) { return a.en; });
    }
    // Search filter
    if (state.search) {
      var q = state.search.toLowerCase();
      items = items.filter(function(a) {
        var text = (a.title || a.path || a.slug || '').toLowerCase();
        return text.indexOf(q) !== -1;
      });
    }
    // Aggregate and sort
    var aggregated = items.map(function(a) {
      var agg = aggregateItem(a);
      return { item: a, pv: agg.pv, u: agg.u, d: agg.d };
    });
    // Filter out zero PV in selected range
    aggregated = aggregated.filter(function(a) { return a.pv > 0; });
    // Sort
    var key = state.sort;
    var dir = state.sortDir === 'desc' ? -1 : 1;
    // dir = -1 es de mayor a menor. Antes decía (b - a) * dir y quedaba al revés: la tabla
    // arrancaba por la nota menos leída.
    aggregated.sort(function(a, b) { return (a[key] - b[key]) * dir; });
    return aggregated;
  }

  // === Init ===
  function init() {
    document.getElementById('analytics-range').textContent =
      DATA.range.start + ' al ' + DATA.range.end;
    document.getElementById('analytics-generated').textContent = DATA.generated;

    // Build event lookup; hide Part-2 sections if their data isn't in the payload yet
    EVENT_MAP = {};
    (DATA.events || []).forEach(function(e) { EVENT_MAP[e.name] = e; });
    hideIfMissing('conversions-section', DATA.events);
    hideIfMissing('geo-section', DATA.devices || DATA.geo);

    renderMonthFilters();
    setupGranularity();
    setupCollapsibles();
    setupTabs();
    setupLangSelector();
    setupSearch();
    setupSortHeaders();
    onFilterChange();
    renderPza();
  }

  // === Piezas y CTAs medidos por nosotros ===
  // Va aparte del resto del dashboard a propósito: no sale de ga4-data.json sino
  // del contador propio del webhook, que cuenta lo que GA4 no ve (ver
  // scripts/webhook-hreflang/promo-tracking.js). Si el endpoint no responde, la
  // sección se esconde sola: es información extra, no puede romper el dashboard.
  var PZA_ENDPOINT = 'https://webhook-hreflang.onrender.com/api/pza/reporte?dias=90';
  var PZA_NOMBRES = {
    'rebord-2026-10': 'Publicidad · Rebord vuelve (home)'
  };
  // Los CTA de suscripción se siguen midiendo, pero acá no se listan: ya están
  // arriba, en el desglose de Conversiones. Se reconocen por el prefijo `sub-`,
  // así que cualquier CTA nuevo queda fuera solo.
  function esPublicidad(id) { return !/^sub-/.test(id); }

  function renderPza() {
    var sec = document.getElementById('pza-section');
    if (!sec) return;
    var ctrl = new AbortController();
    var timer = setTimeout(function() { ctrl.abort(); }, 6000);
    fetch(PZA_ENDPOINT, { signal: ctrl.signal })
      .then(function(r) { clearTimeout(timer); return r.json(); })
      .then(function(d) {
        var ids = Object.keys(d.campanas || {}).filter(esPublicidad);
        if (!ids.length) { sec.style.display = 'none'; return; }
        var filas = '';
        ids.forEach(function(id) {
          var c = d.campanas[id];
          filas += fila(PZA_NOMBRES[id] || id, c.periodo, true);
          Object.keys(c.ubicacion || {}).forEach(function(u) {
            filas += fila('&nbsp;&nbsp;↳ ' + u, c.ubicacion[u], false);
          });
          filas += fila('&nbsp;&nbsp;↳ mobile', c.dispositivo.mobile, false);
          filas += fila('&nbsp;&nbsp;↳ desktop', c.dispositivo.desktop, false);
        });
        document.getElementById('pza-table-wrap').innerHTML =
          '<table class="analytics-table"><thead><tr>' +
          '<th>Pieza</th><th>Impresiones</th><th>Clicks</th><th>CTR</th><th>Alcance</th>' +
          '</tr></thead><tbody>' + filas + '</tbody></table>';
      })
      .catch(function() { clearTimeout(timer); sec.style.display = 'none'; });
  }

  function fila(label, v, fuerte) {
    if (!v) return '';
    var imp = v.impresiones != null ? v.impresiones : 0;
    var cl = v.clicks != null ? v.clicks : 0;
    // El alcance sólo lo tiene el total de la campaña: por ubicación y por
    // dispositivo no deduplicamos personas, y un número a medias miente.
    var alc = v.alcance != null ? fmt(v.alcance) : '—';
    return '<tr' + (fuerte ? ' style="font-weight:700"' : '') + '><td>' + label + '</td>' +
      '<td>' + fmt(imp) + '</td><td>' + fmt(cl) + '</td>' +
      '<td>' + (v.ctr != null ? v.ctr : 0) + '%</td><td>' + alc + '</td></tr>';
  }

  // === Granularity toggle (día / semana / mes) ===
  function setupGranularity() {
    var el = document.getElementById('granularity-toggle');
    if (!el) return;
    // Daily/weekly only offered when the JSON includes daily data
    var grans = hasDaily() ? [['day', 'Día'], ['week', 'Semana'], ['month', 'Mes']] : [['month', 'Mes']];
    el.innerHTML = grans.map(function(g) {
      return '<button class="analytics-gran an-pill' + (g[0] === state.granularity ? ' active' : '') + '" data-gran="' + g[0] + '">' + g[1] + '</button>';
    }).join('');
    var btns = el.querySelectorAll('.analytics-gran');
    for (var i = 0; i < btns.length; i++) {
      btns[i].addEventListener('click', function() {
        state.granularity = this.getAttribute('data-gran');
        for (var j = 0; j < btns.length; j++) btns[j].classList.remove('active');
        this.classList.add('active');
        renderMonthlyChart();
        renderMonthlyTable();
      });
    }
  }

  // === Collapsible sections (generic) ===

  // Los controles de una sección (tabs Artículos/Páginas, filtro de idioma, buscador,
  // granularidad Día/Semana/Mes) viven en el header, que es HERMANO del body que se
  // colapsa — no hijo. Por eso quedaban flotando solos con la sección cerrada. Se ocultan
  // junto con los datos: un buscador sin tabla abajo no filtra nada.
  // Genérico a propósito: aplica a cualquier sección que sume controles en el futuro.
  function syncSectionControls(btn, collapsed) {
    var header = btn.closest && btn.closest('.analytics-section-header');
    if (!header) return; // los colapsables internos (ej. "Tabla detallada") no tienen header
    for (var j = 0; j < header.children.length; j++) {
      var el = header.children[j];
      if (el.classList.contains('analytics-section-titlerow')) continue; // título y botón se quedan
      el.classList.toggle('analytics-collapsed', collapsed);
    }
  }

  function setupCollapsibles() {
    var toggles = document.querySelectorAll('[data-collapse]');
    for (var i = 0; i < toggles.length; i++) {
      // Las que arrancan cerradas (is-collapsed en el markup) también tienen que arrancar
      // con sus controles ocultos, o el estado inicial queda incoherente.
      syncSectionControls(toggles[i], toggles[i].classList.contains('is-collapsed'));
      toggles[i].addEventListener('click', function() {
        var target = document.getElementById(this.getAttribute('data-collapse'));
        if (!target) return;
        var collapsed = target.classList.toggle('analytics-collapsed');
        this.classList.toggle('is-collapsed', collapsed);
        syncSectionControls(this, collapsed);
      });
    }
  }

  // === Render all ===
  function onFilterChange() {
    renderCards();
    renderMonthlyChart();
    renderMonthlyTable();
    renderChannelDonut();
    renderChannelLegend();
    renderConversions();
    renderDevices();
    renderGeo();
    renderContentTable();
  }

  function hideIfMissing(sectionId, data) {
    var el = document.getElementById(sectionId);
    if (el && (!data || (data.length === 0))) el.style.display = 'none';
  }

  // === Cards ===
  // Alcance total: GA4 (421 + mtg.421.news, misma propiedad) + txt.421.news, que no tiene GA4 y
  // cuenta sus visitas en su propio servidor (DATA.alcance, lo arma el webhook). Sesiones y
  // duración son solo de GA4: txt no las mide.
  function alcanceRango() {
    var meses = DATA.alcance && DATA.alcance.meses;
    if (!meses) return null;
    var r = { mtg: { pv: 0, u: 0 }, txt: { pv: 0, u: 0, estimado: false } };
    for (var i = state.monthFrom; i <= state.monthTo; i++) {
      var m = meses[DATA.monthly[i].month];
      if (!m) continue;
      if (m.mtg) { r.mtg.pv += m.mtg.pv; r.mtg.u += m.mtg.u; }
      if (m.txt) { r.txt.pv += m.txt.pv; r.txt.u += m.txt.u; if (m.txt.estimado) r.txt.estimado = true; }
    }
    return r;
  }

  function renderCards() {
    var pv = sumMonthlyRange('pv');
    var sess = sumMonthlyRange('s');
    var users = sumMonthlyRange('u');
    var dur = avgMonthlyRange('d');
    var a = alcanceRango();
    var conSitios = a && (a.mtg.pv || a.txt.pv);
    var desglose = function(total421, mtg, txt, aprox) {
      return '421: ' + fmt(total421) + ' \u00b7 mtg: ' + fmt(mtg) + ' \u00b7 txt: ' + (aprox ? '~' : '') + fmt(txt);
    };
    var cards = [
      { label: 'Pageviews', value: fmt(pv + (conSitios ? a.txt.pv : 0)),
        sub: conSitios ? desglose(pv - a.mtg.pv, a.mtg.pv, a.txt.pv, a.txt.estimado) : '' },
      { label: 'Sesiones', value: fmt(sess), sub: conSitios ? '421 y mtg (txt no mide sesiones)' : '' },
      { label: 'Usuarios', value: fmt(users + (conSitios ? a.txt.u : 0)),
        sub: conSitios ? desglose(users - a.mtg.u, a.mtg.u, a.txt.u, true) : '',
        nota: conSitios && a.txt.u ? 'txt: visitantes \u00fanicos por d\u00eda sumados (cuenta de m\u00e1s a quien vuelve varios d\u00edas)' : '' },
      { label: 'Duraci\u00f3n promedio', value: fmtDuration(dur), sub: conSitios ? '421 y mtg' : '' }
    ];
    document.getElementById('analytics-cards').innerHTML = cards.map(function(c) {
      return '<div class="analytics-card"' + (c.nota ? ' title="' + c.nota + '"' : '') + '><div class="analytics-card-value">' + c.value + '</div><div class="analytics-card-label">' + c.label + '</div>' +
        (c.sub ? '<div class="analytics-card-sub">' + c.sub + '</div>' : '') + '</div>';
    }).join('');
  }

  // === Month Filters ===
  function renderMonthFilters() {
    var container = document.getElementById('month-filters');
    var options = function(prefijo) {
      return DATA.monthly.map(function(m, i) {
        return '<option value="' + i + '">' + prefijo + ' ' + m.label + '</option>';
      }).join('');
    };
    container.innerHTML =
      '<select id="filter-from" class="an-pill" aria-label="Desde">' + options('Desde') + '</select>' +
      '<select id="filter-to" class="an-pill" aria-label="Hasta">' + options('Hasta') + '</select>';
    document.getElementById('filter-from').value = state.monthFrom;
    document.getElementById('filter-to').value = state.monthTo;
    document.getElementById('filter-from').addEventListener('change', function() {
      var f = parseInt(this.value);
      var t = parseInt(document.getElementById('filter-to').value);
      if (f > t) { document.getElementById('filter-to').value = f; state.monthTo = f; }
      state.monthFrom = f;
      state.page = 1;
      marcarRango(null);
      onFilterChange();
    });
    document.getElementById('filter-to').addEventListener('change', function() {
      var f = parseInt(document.getElementById('filter-from').value);
      var t = parseInt(this.value);
      if (t < f) { document.getElementById('filter-from').value = t; state.monthFrom = t; }
      state.monthTo = t;
      state.page = 1;
      marcarRango(null);
      onFilterChange();
    });
    setupRangePresets();
  }

  // Atajos de período (Este mes, 3 meses, 12 meses, Todo): mueven los dos selectores de mes.
  function marcarRango(boton) {
    var bs = document.querySelectorAll('#range-presets [data-rango]');
    for (var i = 0; i < bs.length; i++) bs[i].removeAttribute('aria-pressed');
    if (boton) boton.setAttribute('aria-pressed', 'true');
  }
  function setupRangePresets() {
    var bs = document.querySelectorAll('#range-presets [data-rango]');
    for (var i = 0; i < bs.length; i++) {
      bs[i].addEventListener('click', function() {
        var n = parseInt(this.getAttribute('data-rango'), 10);
        var ultimo = DATA.monthly.length - 1;
        state.monthTo = ultimo;
        state.monthFrom = n ? Math.max(0, ultimo - n + 1) : 0;
        document.getElementById('filter-from').value = state.monthFrom;
        document.getElementById('filter-to').value = state.monthTo;
        state.page = 1;
        marcarRango(this);
        onFilterChange();
      });
    }
  }

  // === Tabs ===
  function setupTabs() {
    var tabs = document.querySelectorAll('.analytics-tab');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].addEventListener('click', function() {
        for (var j = 0; j < tabs.length; j++) tabs[j].classList.remove('active');
        this.classList.add('active');
        state.tab = this.getAttribute('data-tab');
        state.page = 1;
        // Update column header
        document.getElementById('col-title').textContent = state.tab === 'articles' ? 'Art\u00edculo' : 'P\u00e1gina';
        renderContentTable();
      });
    }
  }

  // === Lang selector ===
  function setupLangSelector() {
    var btns = document.querySelectorAll('.analytics-lang');
    for (var i = 0; i < btns.length; i++) {
      btns[i].addEventListener('click', function() {
        for (var j = 0; j < btns.length; j++) btns[j].classList.remove('active');
        this.classList.add('active');
        state.lang = this.getAttribute('data-lang');
        state.page = 1;
        renderContentTable();
      });
    }
  }

  // === Search ===
  function setupSearch() {
    document.getElementById('content-search').addEventListener('input', function() {
      state.search = this.value;
      state.page = 1;
      renderContentTable();
    });
  }

  // === Sort headers ===
  function setupSortHeaders() {
    var headers = document.querySelectorAll('.analytics-sortable');
    for (var i = 0; i < headers.length; i++) {
      headers[i].addEventListener('click', function() {
        var key = this.getAttribute('data-sort');
        if (state.sort === key) {
          state.sortDir = state.sortDir === 'desc' ? 'asc' : 'desc';
        } else {
          state.sort = key;
          state.sortDir = 'desc';
        }
        state.page = 1;
        // Update arrows
        var all = document.querySelectorAll('.analytics-sortable');
        for (var j = 0; j < all.length; j++) {
          var arrow = all[j].querySelector('.analytics-sort-arrow');
          if (arrow) arrow.textContent = '';
          all[j].classList.remove('analytics-sort-active');
        }
        var myArrow = this.querySelector('.analytics-sort-arrow');
        if (myArrow) myArrow.textContent = state.sortDir === 'desc' ? '\u25BC' : '\u25B2';
        this.classList.add('analytics-sort-active');
        renderContentTable();
      });
    }
  }

  // === Monthly Chart ===
  // Dos gráficos (rediseño 2026-09-27): páginas vistas por sitio en uno, sesiones y usuarios
  // en otro. Antes iban juntos con dos ejes y dos escalas en el mismo cuadro.
  var chartSesiones = null;
  function opcionesLinea() {
    var k = function(v) { return v >= 1000 ? (v / 1000) + 'k' : v; };
    return {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { labels: { color: '#eae6e1', usePointStyle: true, boxWidth: 8, padding: 16 } },
        tooltip: {
          backgroundColor: '#1a1a1a', titleColor: '#eae6e1', bodyColor: '#eae6e1',
          borderColor: 'rgba(234,230,225,0.2)', borderWidth: 1,
          callbacks: { label: function(item) { return item.dataset.label + ': ' + item.parsed.y.toLocaleString('es-AR'); } }
        }
      },
      scales: {
        x: { ticks: { color: '#a9a39b', maxRotation: 0, autoSkip: true, maxTicksLimit: 12 }, grid: { display: false } },
        y: { beginAtZero: true, ticks: { color: '#a9a39b', callback: k }, grid: { color: 'rgba(234,230,225,0.08)' } }
      }
    };
  }
  function linea(label, data, color, extra) {
    var d = { label: label, data: data, borderColor: color, backgroundColor: 'transparent', borderWidth: 2, tension: 0.3, pointRadius: 2.5, pointHoverRadius: 5 };
    for (var k in (extra || {})) d[k] = extra[k];
    return d;
  }

  function renderMonthlyChart() {
    var series = getTrafficSeries();
    var labels = series.map(function(m) { return m.label; });
    var sitios = [
      linea('421', series.map(function(m) { return m.pv421; }), '#fcd221', { fill: true, backgroundColor: 'rgba(252,210,33,0.07)' }),
      linea('txt', series.map(function(m) { return m.txt; }), '#5cd6ff'),
      linea('mtg', series.map(function(m) { return m.mtg; }), '#b48cff'),
      linea('Total', series.map(function(m) { return m.pv + m.txt; }), '#eae6e1', { borderDash: [3, 4], pointRadius: 0 })
    ];
    var ses = [
      linea('Sesiones', series.map(function(m) { return m.s; }), '#17a583'),
      linea('Usuarios', series.map(function(m) { return m.u; }), '#e07c24')
    ];
    if (chartMonthly) {
      chartMonthly.data.labels = labels;
      sitios.forEach(function(d, i) { chartMonthly.data.datasets[i].data = d.data; });
      chartMonthly.update();
      chartSesiones.data.labels = labels;
      ses.forEach(function(d, i) { chartSesiones.data.datasets[i].data = d.data; });
      chartSesiones.update();
      return;
    }
    chartMonthly = new Chart(document.getElementById('monthly-chart'), { type: 'line', data: { labels: labels, datasets: sitios }, options: opcionesLinea() });
    chartSesiones = new Chart(document.getElementById('sessions-chart'), { type: 'line', data: { labels: labels, datasets: ses }, options: opcionesLinea() });
  }

  // === Monthly Table ===
  function renderMonthlyTable() {
    var months = getTrafficSeries();
    var wrap = document.getElementById('monthly-table-wrap');
    var firstCol = state.granularity === 'day' ? 'Día' : (state.granularity === 'week' ? 'Semana' : 'Mes');
    var totalPV = 0, totalSess = 0, totalUsers = 0, totalDur = 0, total421 = 0, totalMtg = 0, totalTxt = 0;
    months.forEach(function(m) {
      totalPV += m.pv + m.txt; totalSess += m.s; totalUsers += m.u; totalDur += m.d;
      total421 += m.pv421; totalMtg += m.mtg; totalTxt += m.txt;
    });
    var avgDur = months.length ? totalDur / months.length : 0;
    var rows = months.map(function(m) {
      return '<tr><td>' + m.label + '</td>' +
        '<td class="analytics-num">' + fmt(m.pv421) + '</td>' +
        '<td class="analytics-num">' + fmt(m.txt) + '</td>' +
        '<td class="analytics-num">' + fmt(m.mtg) + '</td>' +
        '<td class="analytics-num">' + fmt(m.pv + m.txt) + '</td>' +
        '<td class="analytics-num">' + fmt(m.s) + '</td>' +
        '<td class="analytics-num">' + fmt(m.u) + '</td>' +
        '<td class="analytics-num">' + fmtDuration(m.d) + '</td>' +
        '<td class="analytics-num">' + fmtPct(m.b) + '</td></tr>';
    }).join('');
    wrap.innerHTML = '<div class="analytics-table-scroll"><table class="analytics-table">' +
      '<thead><tr><th>' + firstCol + '</th><th class="analytics-num">PV 421</th><th class="analytics-num">PV txt</th><th class="analytics-num">PV mtg</th><th class="analytics-num">PV total</th><th class="analytics-num">Sesiones</th><th class="analytics-num">Usuarios</th><th class="analytics-num">Duraci\u00f3n</th><th class="analytics-num">Bounce</th></tr></thead>' +
      '<tbody>' + rows + '</tbody>' +
      '<tfoot><tr class="analytics-total-row"><td><strong>Total / Prom.</strong></td>' +
        '<td class="analytics-num"><strong>' + fmt(total421) + '</strong></td>' +
        '<td class="analytics-num"><strong>' + fmt(totalTxt) + '</strong></td>' +
        '<td class="analytics-num"><strong>' + fmt(totalMtg) + '</strong></td>' +
        '<td class="analytics-num"><strong>' + fmt(totalPV) + '</strong></td>' +
        '<td class="analytics-num"><strong>' + fmt(totalSess) + '</strong></td>' +
        '<td class="analytics-num"><strong>' + fmt(totalUsers) + '</strong></td>' +
        '<td class="analytics-num"><strong>' + fmtDuration(avgDur) + '</strong></td>' +
        '<td class="analytics-num">\u2014</td></tr></tfoot></table></div>';
  }

  // === Channel Donut ===
  function renderChannelDonut() {
    var chData = DATA.channels.map(function(c) {
      var agg = aggregateChannel(c);
      return { name: c.name, color: c.color, s: agg.s, u: agg.u };
    }).filter(function(c) { return c.s > 0; });

    if (chartChannel) {
      chartChannel.data.labels = chData.map(function(c) { return c.name; });
      chartChannel.data.datasets[0].data = chData.map(function(c) { return c.s; });
      chartChannel.data.datasets[0].backgroundColor = chData.map(function(c) { return c.color; });
      chartChannel.update();
      return;
    }

    chartChannel = new Chart(document.getElementById('channel-chart'), {
      type: 'doughnut',
      data: {
        labels: chData.map(function(c) { return c.name; }),
        datasets: [{
          data: chData.map(function(c) { return c.s; }),
          backgroundColor: chData.map(function(c) { return c.color; }),
          borderColor: '#121212', borderWidth: 2, hoverBorderColor: '#eae6e1'
        }]
      },
      options: {
        responsive: true, maintainAspectRatio: false, cutout: '60%',
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: '#1a1a1a', titleColor: '#eae6e1', bodyColor: '#eae6e1',
            borderColor: 'rgba(234,230,225,0.2)', borderWidth: 1,
            callbacks: {
              label: function(item) {
                var total = item.dataset.data.reduce(function(a, b) { return a + b; }, 0);
                return item.label + ': ' + item.parsed.toLocaleString('es-AR') + ' (' + ((item.parsed / total) * 100).toFixed(1) + '%)';
              }
            }
          }
        }
      }
    });
  }

  // === Channel Legend ===
  function renderChannelLegend() {
    var chData = DATA.channels.map(function(c) {
      var agg = aggregateChannel(c);
      return { name: c.name, color: c.color, s: agg.s, u: agg.u };
    }).filter(function(c) { return c.s > 0; });
    var total = chData.reduce(function(sum, c) { return sum + c.s; }, 0);
    document.getElementById('channel-legend').innerHTML = chData.map(function(c) {
      var pct = ((c.s / total) * 100).toFixed(1);
      return '<div class="analytics-channel-item">' +
        '<div class="analytics-channel-dot" style="background:' + c.color + '"></div>' +
        '<div class="analytics-channel-info">' +
          '<div class="analytics-channel-name">' + c.name + '</div>' +
          '<div class="analytics-channel-stats">' + fmt(c.s) + ' sesiones \u00b7 ' + fmt(c.u) + ' usuarios \u00b7 ' + pct + '%</div>' +
        '</div></div>';
    }).join('');
  }

  // === Conversions: CTA breakdown + funnel ===
  function renderConversions() {
    if (!DATA.events) return;

    // CTA entry points
    var ctas = CTA_EVENTS.map(function(c) { return { label: c.label, n: eventTotal(c.ev) }; })
      .sort(function(a, b) { return b.n - a.n; });
    var ctaTotal = ctas.reduce(function(s, c) { return s + c.n; }, 0);
    var maxCta = ctas.length ? Math.max.apply(null, ctas.map(function(c) { return c.n; })) : 0;
    document.getElementById('cta-breakdown').innerHTML = ctaTotal === 0
      ? '<div class="analytics-empty">Sin clicks en el rango</div>'
      : ctas.map(function(c) {
          var pct = ctaTotal ? ((c.n / ctaTotal) * 100).toFixed(1) : '0.0';
          var w = maxCta ? Math.round((c.n / maxCta) * 100) : 0;
          return '<div class="analytics-cta-item">' +
            '<div class="analytics-cta-row"><span class="analytics-cta-label">' + c.label + '</span>' +
            '<span class="analytics-cta-val">' + fmt(c.n) + ' <span class="analytics-cta-pct">' + pct + '%</span></span></div>' +
            '<div class="analytics-bar-track"><div class="analytics-bar-fill" style="width:' + w + '%"></div></div>' +
            '</div>';
        }).join('');

    // Funnel steps (count + conversion vs previous step)
    var steps = FUNNEL_STEPS.map(function(s) { return { label: s.label, n: eventTotal(s.ev) }; });
    var first = steps.length ? steps[0].n : 0;
    document.getElementById('funnel-steps').innerHTML = steps.map(function(s, i) {
      var w = first ? Math.round((s.n / first) * 100) : 0;
      var stepPct = '';
      if (i > 0 && steps[i - 1].n > 0) {
        stepPct = '<span class="analytics-funnel-step-pct">' + ((s.n / steps[i - 1].n) * 100).toFixed(0) + '%</span>';
      }
      return '<div class="analytics-funnel-step">' +
        '<div class="analytics-funnel-step-head"><span class="analytics-funnel-step-label">' + s.label + '</span>' +
        '<span class="analytics-funnel-step-n">' + fmt(s.n) + stepPct + '</span></div>' +
        '<div class="analytics-funnel-bar"><div class="analytics-funnel-bar-fill" style="width:' + Math.max(w, 1) + '%"></div></div>' +
        '</div>';
    }).join('');
  }

  // === Devices donut ===
  function renderDevices() {
    if (!DATA.devices) return;
    var data = DATA.devices.map(function(d) {
      var agg = aggregateChannel(d);
      var meta = DEVICE_META[d.name] || { label: d.name, color: '#888' };
      return { name: meta.label, color: meta.color, s: agg.s, u: agg.u };
    }).filter(function(d) { return d.s > 0; });
    var total = data.reduce(function(s, d) { return s + d.s; }, 0);

    if (chartDevice) {
      chartDevice.data.labels = data.map(function(d) { return d.name; });
      chartDevice.data.datasets[0].data = data.map(function(d) { return d.s; });
      chartDevice.data.datasets[0].backgroundColor = data.map(function(d) { return d.color; });
      chartDevice.update();
    } else {
      chartDevice = new Chart(document.getElementById('device-chart'), {
        type: 'doughnut',
        data: {
          labels: data.map(function(d) { return d.name; }),
          datasets: [{
            data: data.map(function(d) { return d.s; }),
            backgroundColor: data.map(function(d) { return d.color; }),
            borderColor: '#121212', borderWidth: 2, hoverBorderColor: '#eae6e1'
          }]
        },
        options: {
          responsive: true, maintainAspectRatio: false, cutout: '60%',
          plugins: {
            legend: { display: false },
            tooltip: {
              backgroundColor: '#1a1a1a', titleColor: '#eae6e1', bodyColor: '#eae6e1',
              borderColor: 'rgba(234,230,225,0.2)', borderWidth: 1,
              callbacks: {
                label: function(item) {
                  var t = item.dataset.data.reduce(function(a, b) { return a + b; }, 0);
                  return item.label + ': ' + item.parsed.toLocaleString('es-AR') + ' (' + ((item.parsed / t) * 100).toFixed(1) + '%)';
                }
              }
            }
          }
        }
      });
    }

    document.getElementById('device-legend').innerHTML = data.map(function(d) {
      var pct = total ? ((d.s / total) * 100).toFixed(1) : '0.0';
      return '<div class="analytics-channel-item">' +
        '<div class="analytics-channel-dot" style="background:' + d.color + '"></div>' +
        '<div class="analytics-channel-info">' +
          '<div class="analytics-channel-name">' + d.name + '</div>' +
          '<div class="analytics-channel-stats">' + fmt(d.s) + ' sesiones · ' + pct + '%</div>' +
        '</div></div>';
    }).join('');
  }

  // === Top countries ===
  function renderGeo() {
    if (!DATA.geo) return;
    var data = DATA.geo.map(function(g) {
      var agg = aggregateChannel(g);
      return { name: g.name, s: agg.s, u: agg.u };
    }).filter(function(g) { return g.s > 0; }).sort(function(a, b) { return b.s - a.s; }).slice(0, 20);
    var total = data.reduce(function(s, g) { return s + g.s; }, 0);
    var max = data.length ? data[0].s : 1;
    document.getElementById('country-list').innerHTML = data.map(function(g) {
      var pct = total ? ((g.s / total) * 100).toFixed(1) : '0.0';
      var w = max ? Math.round((g.s / max) * 100) : 0;
      return '<div class="analytics-cta-item">' +
        '<div class="analytics-cta-row"><span class="analytics-cta-label">' + escHtml(g.name) + '</span>' +
        '<span class="analytics-cta-val">' + fmt(g.s) + ' <span class="analytics-cta-pct">' + pct + '%</span></span></div>' +
        '<div class="analytics-bar-track"><div class="analytics-bar-fill" style="width:' + w + '%"></div></div>' +
        '</div>';
    }).join('');
  }

  // === Content Table (articles or pages, paginated) ===
  function renderContentTable() {
    var filtered = getFilteredItems();
    var total = filtered.length;
    var totalPages = Math.ceil(total / state.perPage);
    if (state.page > totalPages) state.page = totalPages || 1;
    var start = (state.page - 1) * state.perPage;
    var pageItems = filtered.slice(start, start + state.perPage);
    var maxPV = filtered.length > 0 ? filtered[0].pv : 1;

    var tbody = document.getElementById('content-tbody');
    var isArticle = state.tab === 'articles';

    tbody.innerHTML = pageItems.map(function(a, i) {
      var pos = start + i + 1;
      var barWidth = Math.round((a.pv / maxPV) * 100);
      var item = a.item;
      var title = isArticle ? (item.title || item.slug) : (item.path || item.title);
      var langBadge = item.en ? ' <span class="analytics-lang-badge">EN</span>' : '';
      var mergeNote = item.merge ? ' <span class="analytics-merge-note" title="' + escAttr(item.merge) + '">\u2295</span>' : '';
      var typeBadge = !isArticle && item.type ? ' <span class="analytics-type-badge analytics-type-' + item.type + '">' + item.type + '</span>' : '';
      var subtitle = isArticle && item.slug ? '<div class="analytics-article-slug">/es/' + escHtml(item.slug) + '/</div>' : '';

      return '<tr>' +
        '<td class="analytics-num analytics-pos">' + pos + '</td>' +
        '<td class="analytics-article-cell">' +
          '<div class="analytics-article-title">' + escHtml(title) + langBadge + mergeNote + typeBadge + '</div>' +
          subtitle +
          '<div class="analytics-bar-track"><div class="analytics-bar-fill" style="width:' + barWidth + '%"></div></div>' +
        '</td>' +
        '<td class="analytics-num"><strong>' + fmt(a.pv) + '</strong></td>' +
        '<td class="analytics-num">' + fmt(a.u) + '</td>' +
        '<td class="analytics-num">' + fmtDuration(a.d) + '</td></tr>';
    }).join('');

    renderPagination(total, totalPages);
  }

  function escHtml(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function escAttr(s) {
    return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  }

  // === Pagination ===
  function renderPagination(total, totalPages) {
    var container = document.getElementById('content-pagination');
    if (totalPages <= 1) { container.innerHTML = ''; return; }
    var html = '<span class="analytics-page-info">' + total + ' resultados</span>';
    if (state.page > 1) {
      html += '<button class="analytics-page-btn" data-page="' + (state.page - 1) + '">&laquo;</button>';
    }
    var startPage = Math.max(1, state.page - 2);
    var endPage = Math.min(totalPages, state.page + 2);
    for (var p = startPage; p <= endPage; p++) {
      html += '<button class="analytics-page-btn' + (p === state.page ? ' active' : '') + '" data-page="' + p + '">' + p + '</button>';
    }
    if (state.page < totalPages) {
      html += '<button class="analytics-page-btn" data-page="' + (state.page + 1) + '">&raquo;</button>';
    }
    container.innerHTML = html;
    var btns = container.querySelectorAll('.analytics-page-btn');
    for (var i = 0; i < btns.length; i++) {
      btns[i].addEventListener('click', function() {
        state.page = parseInt(this.getAttribute('data-page'));
        renderContentTable();
        // Scroll to content section
        document.getElementById('content-table').scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }

})();
