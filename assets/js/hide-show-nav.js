document.addEventListener("DOMContentLoaded", function() {
    const header = document.querySelector(".site-header");
    const mobileSubButton = document.querySelector(".hero-mobile-suscribite-button");

    // Medir el alto REAL de la barra fija y exponerlo en --nav-h, para que los
    // heros arranquen exactamente donde termina la nav (sin hueco ni tapar).
    function setNavH() {
        if (!header) return;
        const h = header.getBoundingClientRect().height;
        if (h) document.documentElement.style.setProperty("--nav-h", Math.round(h) + "px");
    }
    // Alto de la banda de suscripción de la home, para que destacada + banda ocupen la primera pantalla.
    function setBandaH() {
        if (!document.querySelector(".c-lead-home")) return;
        const banda = document.querySelector(".wizband");
        const h = banda ? banda.getBoundingClientRect().height : 0;
        document.documentElement.style.setProperty("--banda-h", Math.round(h) + "px");
    }
    function medir() { setNavH(); setBandaH(); }
    medir();
    window.addEventListener("resize", medir, { passive: true });
    window.addEventListener("load", medir);

    let lastScrollY = window.scrollY;
    let scrollThreshold = 50;
    let isScrolling = false;

    // Use matchMedia instead of window.innerWidth to avoid reflow on every scroll
    var mobileQuery = window.matchMedia("(max-width: 768px)");
    var isMobile = mobileQuery.matches;
    mobileQuery.addEventListener("change", function(e) { isMobile = e.matches; });

    // Sticky pill: oculta arriba; aparece UNA sola vez al hacer el primer scroll,
    // se muestra ~4s y se esconde para siempre (no reaparece — es molesto).
    var STICKY_SHOW_AT = 200;
    var stickyState = "idle"; // idle -> shown -> done
    // Si en pantalla ya hay otro botón de suscripción (banner, revista, recuadro en la nota), el pill
    // sobra y lo tapa: se espera a que no haya ninguno a la vista.
    function hayOtroSuscribite() {
        var links = document.querySelectorAll('a[href*="/suscribite/"], a[href*="/subscribe/"]');
        for (var i = 0; i < links.length; i++) {
            var a = links[i];
            if (a === mobileSubButton || a.closest(".site-header, .site-nav, nav, footer")) continue;
            var r = a.getBoundingClientRect();
            if (r.height && r.bottom > 0 && r.top < window.innerHeight) return true;
        }
        return false;
    }
    // Llamados en secuencia (2026-10-16): el pill espera a que se cierren la barra de publicidad
    // (promo-strip.hbs) y el cartel de suscripción (subscribe-popup.hbs), y recién sale cuando el
    // lector vuelve a bajar desde donde estaba al cerrarlos.
    var stickyBase = 0;
    function bloqueado() { return window.pz421Pendiente || window.subPopupPendiente || window.subPopupActivo; }
    document.addEventListener("pz421-cerrada", function () { stickyBase = window.scrollY; });
    document.addEventListener("sub-popup-cerrado", function () { stickyBase = window.scrollY; });
    function showStickyOnce() {
        if (!mobileSubButton || stickyState !== "idle") return;
        if (bloqueado() || window.scrollY < stickyBase + STICKY_SHOW_AT) return;
        if (hayOtroSuscribite()) return;
        stickyState = "shown";
        mobileSubButton.classList.remove("nav-hidden");
        setTimeout(function() {
            mobileSubButton.classList.add("nav-hidden");
            stickyState = "done";
        }, 4000);
    }
    if (mobileSubButton) mobileSubButton.classList.add("nav-hidden"); // estado inicial: oculta

    // auto-hide nav scroll
    function handleScroll() {
        const currentScrollY = window.scrollY;

        // only process scroll if the user moved more than a few pxs
        if (Math.abs(currentScrollY - lastScrollY) < 3) return;

        // determine scroll direction
        const scrollingDown = currentScrollY > lastScrollY;
        const scrollingUp = currentScrollY < lastScrollY;

        // --- nav fija: se esconde al bajar, vuelve al subir / arriba ---
        if (scrollingDown && currentScrollY > scrollThreshold) {
            if (header) header.classList.add("nav-hidden");
        }
        if (currentScrollY <= scrollThreshold) {
            if (header) header.classList.remove("nav-hidden");
        } else if (scrollingUp && !isMobile) {
            if (header) header.classList.remove("nav-hidden");
        }

        // --- sticky pill: aparece una sola vez al pasar el umbral ---
        if (scrollingDown && currentScrollY > STICKY_SHOW_AT) showStickyOnce();

        lastScrollY = currentScrollY;
    }

    function throttledScrollHandler() {
        if (!isScrolling) {
            requestAnimationFrame(function() {
                handleScroll();
                isScrolling = false;
            });
            isScrolling = true;
        }
    }

    window.addEventListener("scroll", throttledScrollHandler, { passive: true });
});
