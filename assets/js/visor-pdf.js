// Visor de PDF sobre la página (escritorio). Lo usan Velociraptors y la Revista 421
// (markup en partials/visor-pdf.hbs). Cualquier a.vr-leer abre su href en el visor.
// En celular, o si el navegador no tiene <dialog>, el link sigue de largo y abre el PDF
// en otra pestaña: los visores de PDF embebidos andan mal en pantallas chicas.
// window.visorPdf queda para abrir desde JS un PDF que no es un link (el número gateado
// de la revista llega como blob); visorPdf.disponible() dice si hay visor en esta pantalla.
(function () {
  var visor = document.getElementById('vr-visor');
  var escritorio = window.matchMedia('(min-width: 1024px)');
  var hayVisor = !!(visor && typeof visor.showModal === 'function');
  window.visorPdf = {
    disponible: function () { return hayVisor && escritorio.matches; },
    abrir: function () {}
  };
  if (!hayVisor) return;
  var pdf = document.getElementById('vr-visor-pdf');
  var titulo = document.getElementById('vr-visor-titulo');
  var abrir = document.getElementById('vr-visor-abrir');

  function abrirPdf(url, texto) {
    titulo.textContent = texto || '';
    abrir.href = url;
    pdf.src = url;
    visor.showModal();
  }
  window.visorPdf.abrir = abrirPdf;

  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a.vr-leer');
    if (!a || !escritorio.matches || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    abrirPdf(a.href, a.getAttribute('data-titulo'));
  });

  document.getElementById('vr-visor-cerrar').addEventListener('click', function () { visor.close(); });
  // Click en el fondo (fuera de la caja) también cierra.
  visor.addEventListener('click', function (e) { if (e.target === visor) visor.close(); });
  // Al cerrar se vacía el iframe: libera el PDF (13-18 MB) y frena la descarga si seguía.
  // Si era un blob (número gateado), además se libera la memoria.
  visor.addEventListener('close', function () {
    var src = pdf.getAttribute('src') || '';
    pdf.removeAttribute('src');
    if (src.indexOf('blob:') === 0) URL.revokeObjectURL(src);
  });
})();
