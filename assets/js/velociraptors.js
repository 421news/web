// Revista Velociraptors: "Leer" abre el PDF en un visor sobre la página (escritorio).
// En celular, o si el navegador no tiene <dialog>, el link sigue de largo y abre el PDF
// en otra pestaña: los visores de PDF embebidos andan mal en pantallas chicas.
(function () {
  var visor = document.getElementById('vr-visor');
  if (!visor || typeof visor.showModal !== 'function') return;
  var pdf = document.getElementById('vr-visor-pdf');
  var titulo = document.getElementById('vr-visor-titulo');
  var abrir = document.getElementById('vr-visor-abrir');
  var escritorio = window.matchMedia('(min-width: 1024px)');

  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a.vr-leer');
    if (!a || !escritorio.matches || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    titulo.textContent = a.getAttribute('data-titulo') || '';
    abrir.href = a.href;
    pdf.src = a.href;
    visor.showModal();
  });

  document.getElementById('vr-visor-cerrar').addEventListener('click', function () { visor.close(); });
  // Click en el fondo (fuera de la caja) también cierra.
  visor.addEventListener('click', function (e) { if (e.target === visor) visor.close(); });
  // Al cerrar se vacía el iframe: libera el PDF (13-18 MB) y frena la descarga si seguía.
  visor.addEventListener('close', function () { pdf.removeAttribute('src'); });
})();
