#!/usr/bin/env python3
"""
Revista 421: PDF (InDesign) → EPUB reflowable.

Por qué existe: el PDF es una pieza diseñada a página fija, ilegible en un
e-reader o en un teléfono. El EPUB es el mismo contenido en texto que se
reacomoda al ancho de la pantalla. NO reemplaza al PDF: se ofrece al lado.

Lo que hace, y por qué cada cosa:
  · Orden de lectura por columnas. La revista es a dos columnas y ordenar los
    bloques por coordenada Y mezcla las dos. Se separan por mitad de página y
    se leen primero los bloques a lo ancho, después la columna izquierda y
    después la derecha.
  · Jerarquía por tamaño de fuente, no por adivinanza: ≥25pt = título de nota,
    19-24pt = antetítulo/bajada, 14-18pt en ExtraLight = cita destacada
    (va como blockquote), 10pt = cuerpo.
  · Une las palabras cortadas con guion al final de renglón (el PDF las parte).
  · Saca la morralla de página: números sueltos y los rótulos de sección.
  · Imágenes: la tapa va como portada del EPUB; el resto se embeben donde
    aparecen, salvo las minúsculas (íconos, filetes).

Uso:
    python3 contenido/revista/pdf-a-epub.py Revista-421--17-julio.pdf
    python3 contenido/revista/pdf-a-epub.py x.pdf --numero 17 --titulo "..." \
        --fecha "Julio 2026" --salida /tmp/revista-17.epub

Necesita pymupdf:  pip install --user pymupdf
"""
import argparse, hashlib, html, io, os, re, sys, zipfile, unicodedata
from datetime import datetime, timezone

try:
    import pymupdf
except ImportError:
    sys.exit("Falta pymupdf. Instalalo con: pip install --user pymupdf")

# --- Umbrales de tipografía (medidos sobre los números 15 a 18) ---
TITULO_PT = 25      # título de nota
SUBTITULO_PT = 18.5 # antetítulo, bajada, "Episodio I"
CITA_PT = 13.5      # cita destacada: va como blockquote, no como cuerpo
MIN_IMG_PX = 140    # menos que esto es un ícono o un filete, no una ilustración
MAX_IMG_PX = 1400   # a más ancho que esto no le sirve a ningún lector, y pesa
# Una imagen que tapa media página o más es una portada de artículo o un fondo a
# sangre: en el PDF lleva el título encima y en el EPUB, suelta, no se entiende.
MAX_COBERTURA = 0.40
# Una página sin texto (o casi) es publicidad, arte a página completa o la
# contratapa: en un EPUB queda como una imagen colgada sin contexto.
MIN_PALABRAS_PAGINA = 12
# Una imagen que llega al borde lateral está a sangre o es media doble página:
# en un Kindle se ve cortada al medio y no se entiende.
MARGEN_BORDE = 8
# Y una puesta a menos de 80pt es un adorno (el "421" entre secciones), no una foto.
MIN_PT_COLOCADA = 80
# Menos texto que esto no da para una página propia en el lector.
MIN_PALABRAS_CAPITULO = 25

# Morralla de página: folios, filetes y el pie de la revista, que se cuela como
# párrafo suelto en cada nota.
BASURA = re.compile(r'^(#?\d{1,3}|[·—\-–|]+|www\.421\.news|421\.news'
                    r'|(421\.?\s*news\s*)?broadcasting network'
                    r'|421 broadcasting network)$', re.I)
# El staff está suelto al lado del editorial; va a su propia sección al final.
# Con dos puntos o sin ellos, pero siempre como rótulo: "Diseño: Fulano" es
# crédito y "corrección de lo que escribiste" no, aunque empiece parecido.
CREDITO = re.compile(r'^(portada|ilustraci[óo]n(es)?( de portada| con IA)?|dise[ñn]o|edici[óo]n|'
                     r'correcci[óo]n|fotograf[íi]a|redacci[óo]n)\s*:'
                     r'|^a[ñn]o \d{4}\b|^buenos aires\b|^leenos en\b|^por inquietudes\b'
                     r'|[\w.+-]+@[\w.-]+\.\w+'
                     , re.I)
FECHA_EJEMPLAR = re.compile(r'^[A-Za-zÁÉÍÓÚÑáéíóúñ]+\s+\d{4}\s*#\s*\d{1,3}$')
SECCIONES = {'juegos', 'tecnologia', 'tecnología', 'cultura', 'vida real'}


def normalizar(t):
    """Los títulos vienen con espaciado entre letras ('C U LT U R A')."""
    t = t.replace('­', '').strip()
    t = re.sub(r'\s+', ' ', t)
    tokens = t.split(' ')
    sueltas = [x for x in tokens if len(x) == 1 and x.isalpha()]
    hay_tracking = len(sueltas) >= max(3, len(tokens) * 0.6)
    if hay_tracking and t.upper() == t:
        # Rótulos de tapa y de sección ("J U E G O S — C U LT U R A"): no son
        # contenido, y reconstruir dónde iba cada espacio es adivinar.
        return ''
    if hay_tracking:
        # Viene con tracking ("C U LT U R A"): se pegan las letras sueltas entre sí,
        # pero se respeta el espacio contra un token que ya es palabra ("VIDA REAL").
        salida, buffer = [], ''
        for x in tokens:
            if len(x) == 1 and x.isalpha():
                buffer += x
            else:
                if buffer:
                    salida.append(buffer); buffer = ''
                salida.append(x)
        if buffer:
            salida.append(buffer)
        t = ' '.join(salida)
    return t.strip()


def es_seccion(t):
    plano = unicodedata.normalize('NFD', t.lower()).encode('ascii', 'ignore').decode()
    return plano.strip(' —-·') in {unicodedata.normalize('NFD', s).encode('ascii', 'ignore').decode() for s in SECCIONES}


def bloques_ordenados(pagina):
    """Bloques de texto en orden de lectura, resolviendo las dos columnas."""
    ancho = pagina.rect.width
    medio = ancho / 2
    completos, izq, der = [], [], []
    for b in pagina.get_text('dict')['blocks']:
        if b['type'] != 0:
            continue
        x0, y0, x1, y1 = b['bbox']
        if (x1 - x0) > ancho * 0.6:
            completos.append(b)
        elif (x0 + x1) / 2 < medio:
            izq.append(b)
        else:
            der.append(b)
    clave = lambda b: b['bbox'][1]
    completos.sort(key=clave); izq.sort(key=clave); der.sort(key=clave)
    if not izq and not der:
        return completos
    # Los bloques a lo ancho que están ARRIBA de las columnas (título, bajada)
    # van primero; los de abajo, al final.
    arranque = min([b['bbox'][1] for b in izq + der], default=0)
    arriba = [b for b in completos if b['bbox'][1] <= arranque]
    abajo = [b for b in completos if b['bbox'][1] > arranque]
    return arriba + izq + der + abajo


def lineas_de(bloque):
    for l in bloque.get('lines', []):
        spans = [s for s in l['spans'] if s['text'].strip()]
        if not spans:
            continue
        texto = ''.join(s['text'] for s in l['spans'])
        yield texto, max(s['size'] for s in spans), spans[0]['font']


def extraer(doc):
    """PDF → lista de elementos {tipo, texto|img} en orden de lectura."""
    elementos = []
    tapa = []             # la imagen de la tapa, aparte del flujo
    parrafo = []          # líneas del párrafo en curso
    cita = []

    def cerrar():
        # La morralla también se filtra sobre el párrafo YA ARMADO: el pie de la
        # revista viene partido en dos renglones ("BROADCASTING" / "NETWORK") y
        # ninguno de los dos, por separado, se parece a basura.
        nonlocal parrafo, cita
        if parrafo:
            t = unir(parrafo)
            if t and not BASURA.match(t):
                elementos.append({'tipo': 'p', 'texto': t})
            parrafo = []
        if cita:
            t = unir(cita)
            if t and not BASURA.match(t):
                elementos.append({'tipo': 'cita', 'texto': t})
            cita = []

    def unir(lineas):
        out = ''
        for ln in lineas:
            ln = ln.rstrip()
            if out.endswith('-') and not out.endswith('--'):
                out = out[:-1] + ln.lstrip()        # palabra cortada por el renglón
            elif out:
                out += ' ' + ln.strip()
            else:
                out = ln.strip()
        return re.sub(r'\s+', ' ', out).strip()

    vistas_img = set()
    for n, pagina in enumerate(doc):
        if n > 0 and len(pagina.get_text().split()) < MIN_PALABRAS_PAGINA:
            continue                      # publicidad, arte a página completa o contratapa
        # Una página donde CASI TODO está en cuerpo de título no es la apertura de
        # una nota: es una cita a página completa. El título de una apertura es una
        # quinta parte de sus palabras; la cita, todas.
        palabras_pagina = len(pagina.get_text().split())
        grandes = sum(len(t.split()) for b in pagina.get_text('dict')['blocks']
                      for t, sz, _ in lineas_de(b) if sz >= TITULO_PT)
        es_cita_pagina = palabras_pagina < 60 and grandes >= palabras_pagina * 0.7
        # Un título vive en la apertura de la nota, donde casi no hay texto. En una
        # página cargada, lo único que aparece en cuerpo grande y LARGO es una cita
        # destacada; un título ahí es corto ("Editorial").
        pagina_cargada = palabras_pagina > 150

        imagenes = imagenes_de(doc, pagina, n, vistas_img)
        if n == 0:
            # La tapa se usa como portada del EPUB; si además entra acá, sale dos veces.
            tapa.extend(imagenes)
            imagenes = []
        for b in bloques_ordenados(pagina):
            entero = normalizar(' '.join(t for t, _, _ in lineas_de(b)))
            grande = max([sz for _, sz, _ in lineas_de(b)] or [0])
            if entero and len(entero) < 120 and CREDITO.search(entero) and grande < SUBTITULO_PT:
                cerrar(); elementos.append({'tipo': 'credito', 'texto': entero})
                continue
            for texto, size, fuente in lineas_de(b):
                t = normalizar(texto)
                if not t or BASURA.match(t):
                    continue
                if FECHA_EJEMPLAR.match(t):
                    cerrar(); elementos.append({'tipo': 'credito', 'texto': t}); continue
                if size >= TITULO_PT and (es_cita_pagina or (pagina_cargada and len(entero.split()) > 6)):
                    if parrafo:
                        cerrar()
                    cita.append(t)
                elif size >= TITULO_PT:
                    if not any(c.isalpha() for c in t):
                        continue          # comillas sueltas, filetes tipográficos
                    cerrar(); elementos.append({'tipo': 'h1', 'texto': t})
                elif size >= SUBTITULO_PT:
                    if es_seccion(t):
                        continue
                    cerrar(); elementos.append({'tipo': 'h2', 'texto': t})
                elif size >= CITA_PT:
                    if parrafo:
                        cerrar()
                    cita.append(t)
                else:
                    if cita:
                        cerrar()
                    # Un renglón que termina sin puntuación sigue el párrafo;
                    # el corte real de párrafo lo marca el bloque, no el renglón.
                    parrafo.append(t)
            cerrar()
        for img in imagenes:
            elementos.append({'tipo': 'img', 'img': img})
    cerrar()
    return elementos, tapa


def achicar(datos, ext):
    """Las imágenes vienen a resolución de imprenta y hacen un EPUB de 26 MB.

    A 1400px de ancho ya no se nota la diferencia en pantalla. Si algo falla,
    se devuelve la original: un EPUB pesado es mejor que uno sin imágenes.
    """
    try:
        from PIL import Image
        img = Image.open(io.BytesIO(datos))
        if img.width <= MAX_IMG_PX and len(datos) < 400_000:
            return datos, ext
        if img.width > MAX_IMG_PX:
            img = img.resize((MAX_IMG_PX, round(img.height * MAX_IMG_PX / img.width)), Image.LANCZOS)
        buf = io.BytesIO()
        img.convert('RGB').save(buf, 'JPEG', quality=82, optimize=True)
        return (buf.getvalue(), 'jpg') if buf.tell() < len(datos) else (datos, ext)
    except Exception:
        return datos, ext


def imagenes_de(doc, pagina, n, vistas):
    """Ilustraciones de la página. Se saltean tres cosas:

    los íconos y filetes (chicos), los fondos a sangre completa —que en la
    revista llevan texto encima y en el EPUB quedarían como una mancha— y las
    repetidas, que son las placas de diseño que se reusan número a número.
    """
    fuera = []
    area_pagina = pagina.rect.width * pagina.rect.height
    for i, info in enumerate(pagina.get_images(full=True)):
        xref = info[0]
        try:
            base = doc.extract_image(xref)
        except Exception:
            continue
        if base['width'] < MIN_IMG_PX or base['height'] < MIN_IMG_PX:
            continue
        if n > 0:  # la tapa es la excepción: ocupa la página entera y va como portada
            cajas = pagina.get_image_rects(xref)
            r = cajas[0] if cajas else None
            if r:
                if (r.width * r.height) > area_pagina * MAX_COBERTURA:
                    continue
                if r.x0 < MARGEN_BORDE or r.x1 > pagina.rect.width - MARGEN_BORDE:
                    continue        # a sangre o mitad de una doble página
                if r.width < MIN_PT_COLOCADA or r.height < MIN_PT_COLOCADA:
                    continue        # adorno
        firma = hashlib.sha1(base['image']).hexdigest()
        if firma in vistas:
            continue
        vistas.add(firma)
        datos, ext = achicar(base['image'], base['ext'])
        fuera.append({'nombre': f'img-{n+1:02d}-{i}.{ext}', 'bytes': datos, 'ext': ext})
    return fuera


def unir_titulos(elementos):
    """Un título ocupa varios renglones y el PDF los entrega sueltos: se juntan.

    Y el título de la nota suele estar dos veces (el grande de apertura y el
    del encabezado corriente): repetido y seguido, se deja uno.
    """
    out = []
    for e in elementos:
        # Una cita destacada cruza varios bloques del PDF y volvía partida en
        # tres o cuatro blockquotes seguidos: es una sola.
        if out and e['tipo'] == 'cita' and out[-1]['tipo'] == 'cita':
            out[-1]['texto'] = (out[-1]['texto'] + ' ' + e['texto']).strip()
            continue
        if out and e['tipo'] in ('h1', 'h2') and out[-1]['tipo'] == e['tipo']:
            if e['texto'].lower() == out[-1]['texto'].lower():
                continue
            out[-1]['texto'] = (out[-1]['texto'] + ' ' + e['texto']).strip()
        elif out and e['tipo'] in ('h1', 'h2') and out[-1]['tipo'] in ('h1', 'h2') \
                and e['texto'].lower() == out[-1]['texto'].lower():
            continue
        elif out and e['tipo'] == 'p' and out[-1]['tipo'] in ('h1', 'h2') \
                and e['texto'].lower() == out[-1]['texto'].lower():
            continue                      # el encabezado corriente repite el título
        else:
            out.append(dict(e))
    return out


EPISODIO = re.compile(r'\s*(Episodio\s+[IVXLC]+)\s*:?\s*$', re.I)


def acomodar_episodio(t):
    """En el PDF "Episodio II:" cae debajo del nombre y queda al final: se pasa al frente."""
    m = EPISODIO.search(t)
    if m and m.start() > 0:
        return f'{m.group(1)}: ' + t[:m.start()].strip(' :')
    return t


def capitulos(elementos):
    """Corta en capítulos por título de nota; lo anterior al primero es la portadilla.

    El título de una serie se repite en la apertura de cada entrega ("Entrevistas a
    escritores" x5), así que cuando se repite, el capítulo se nombra con su bajada
    ("Episodio I: Cuentos, con Luciano Lamberti"): si no, el índice es inservible.
    """
    creditos = [e for e in elementos if e['tipo'] == 'credito']
    elementos = [e for e in elementos if e['tipo'] != 'credito']
    caps, actual = [], {'titulo': 'Apertura', 'h1': None, 'elementos': []}
    for e in elementos:
        if e['tipo'] == 'h1' and actual['elementos']:
            caps.append(actual); actual = {'titulo': e['texto'], 'h1': e['texto'], 'elementos': [e]}
        else:
            if e['tipo'] == 'h1':
                actual['titulo'] = actual['h1'] = e['texto']
            elif e['tipo'] == 'h2' and actual['h1'] and actual['titulo'] == actual['h1']:
                previos = [c['h1'] for c in caps]
                if actual['h1'] in previos:
                    actual['titulo'] = acomodar_episodio(e['texto'])
            actual['elementos'].append(e)
    if actual['elementos']:
        caps.append(actual)
    caps = [c for c in caps if any(e['tipo'] in ('p', 'cita', 'img') for e in c['elementos'])]

    # Un capítulo de tres palabras no es un capítulo: es un pedazo de título que
    # el PDF partió entre dos páginas. Se pega al anterior en vez de abrir una
    # página suelta con una frase colgada.
    def palabras(c):
        return sum(len(e.get('texto', '').split()) for e in c['elementos'] if e['tipo'] in ('p', 'cita'))
    fusionados = []
    for c in caps:
        if fusionados and palabras(c) < MIN_PALABRAS_CAPITULO and not any(e['tipo'] == 'img' for e in c['elementos']):
            for e in c['elementos']:
                fusionados[-1]['elementos'].append({'tipo': 'p', 'texto': e['texto']} if e['tipo'] in ('h1', 'h2') else e)
        else:
            fusionados.append(c)
    caps = fusionados
    if creditos:
        # Aparte del editorial y ADELANTE, como en la revista: tapa, equipo, contenido.
        vistos = set()
        unicos = [c for c in creditos if not (c['texto'].lower() in vistos or vistos.add(c['texto'].lower()))]
        caps.insert(0, {'titulo': 'Quiénes hacen este número', 'h1': None,
                        'elementos': [{'tipo': 'h1', 'texto': 'Quiénes hacen este número'}] + unicos})
    # Si dos capítulos seguidos quedaron con el mismo nombre, se numeran.
    vistos = {}
    for c in caps:
        vistos[c['titulo']] = vistos.get(c['titulo'], 0) + 1
        if vistos[c['titulo']] > 1:
            c['titulo'] = f"{c['titulo']} ({vistos[c['titulo']]})"
    return caps


CSS = """html,body{margin:0;padding:0}
body{font-family:Georgia,serif;line-height:1.55;padding:0 1em;color:#121212}
h1{font-size:1.6em;line-height:1.2;margin:1.4em 0 .2em;font-style:italic}
h2{font-size:1.05em;margin:.6em 0 .8em;font-weight:normal;opacity:.75}
p{margin:0 0 .85em;text-align:justify;hyphens:auto}
blockquote{margin:1.2em 0;padding-left:.9em;border-left:3px solid #fcd221;font-size:1.05em;font-style:italic}
img{max-width:100%;height:auto;margin:1em auto;display:block}
.tapa{padding:0;margin:0;text-align:center}
.credito{margin:.15em 0;text-align:left;font-size:.95em;opacity:.85}
"""


def xhtml(titulo, cuerpo):
    return ('<?xml version="1.0" encoding="utf-8"?>\n'
            '<!DOCTYPE html>\n'
            '<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="es" lang="es">\n'
            f'<head><meta charset="utf-8"/><title>{html.escape(titulo)}</title>'
            '<link rel="stylesheet" type="text/css" href="estilo.css"/></head>\n'
            f'<body>\n{cuerpo}\n</body>\n</html>\n')


def armar_epub(caps, imagenes, meta, salida):
    ident = f"urn:421news:revista:{meta['numero']}"
    # Los lectores viejos leen la portada de este meta, no de properties="cover-image".
    cover_legacy = '<meta name="cover" content="img0"/>' if meta.get('tapa') else ''
    ahora = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
    archivos_cap = []
    with zipfile.ZipFile(salida, 'w') as z:
        z.writestr('mimetype', 'application/epub+zip', zipfile.ZIP_STORED)
        z.writestr('META-INF/container.xml',
                   '<?xml version="1.0"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
                   '<rootfiles><rootfile full-path="OEBPS/contenido.opf" media-type="application/oebps-package+xml"/></rootfiles></container>')
        z.writestr('OEBPS/estilo.css', CSS)

        for img in imagenes:
            z.writestr('OEBPS/' + img['nombre'], img['bytes'])

        for i, cap in enumerate(caps):
            partes = []
            for e in cap['elementos']:
                if e['tipo'] == 'h1':
                    partes.append(f'<h1>{html.escape(e["texto"])}</h1>')
                elif e['tipo'] == 'h2':
                    partes.append(f'<h2>{html.escape(acomodar_episodio(e["texto"]))}</h2>')
                elif e['tipo'] == 'credito':
                    partes.append(f'<p class="credito">{html.escape(e["texto"])}</p>')
                elif e['tipo'] == 'cita':
                    partes.append(f'<blockquote><p>{html.escape(e["texto"])}</p></blockquote>')
                elif e['tipo'] == 'img':
                    partes.append(f'<img src="{e["img"]["nombre"]}" alt=""/>')
                elif e['texto']:
                    partes.append(f'<p>{html.escape(e["texto"])}</p>')
            nombre = f'cap-{i:02d}.xhtml'
            archivos_cap.append((nombre, cap['titulo']))
            z.writestr('OEBPS/' + nombre, xhtml(cap['titulo'], '\n'.join(partes)))

        manifest = ['<item id="css" href="estilo.css" media-type="text/css"/>',
                    '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>']
        spine = []
        for j, img in enumerate(imagenes):
            props = ' properties="cover-image"' if img['nombre'] == meta.get('tapa') else ''
            tipo = 'image/jpeg' if img['ext'] in ('jpg', 'jpeg') else f'image/{img["ext"]}'
            manifest.append(f'<item id="img{j}" href="{img["nombre"]}" media-type="{tipo}"{props}/>')
        for j, (nombre, _) in enumerate(archivos_cap):
            manifest.append(f'<item id="c{j}" href="{nombre}" media-type="application/xhtml+xml"/>')
            spine.append(f'<itemref idref="c{j}"/>')

        z.writestr('OEBPS/nav.xhtml', xhtml('Contenido', '<nav epub:type="toc" xmlns:epub="http://www.idpf.org/2007/ops"><h1>Contenido</h1><ol>'
                   + ''.join(f'<li><a href="{n}">{html.escape(t)}</a></li>' for n, t in archivos_cap) + '</ol></nav>'))

        z.writestr('OEBPS/contenido.opf', f'''<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id" xml:lang="es">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    {cover_legacy}
    <dc:identifier id="pub-id">{ident}</dc:identifier>
    <dc:title>{html.escape(meta['titulo'])}</dc:title>
    <dc:language>es</dc:language>
    <dc:creator>421</dc:creator>
    <dc:publisher>421 Broadcasting Network</dc:publisher>
    <dc:date>{meta.get('fecha_iso', ahora[:10])}</dc:date>
    <dc:rights>© 421. Ejemplar para suscriptores.</dc:rights>
    <meta property="dcterms:modified">{ahora}</meta>
  </metadata>
  <manifest>
    {chr(10).join('    ' + m for m in manifest)}
  </manifest>
  <spine>
    <itemref idref="nav"/>
    {chr(10).join('    ' + s for s in spine)}
  </spine>
</package>''')
    return salida


def main():
    ap = argparse.ArgumentParser(description='Revista 421: PDF → EPUB')
    ap.add_argument('pdf')
    ap.add_argument('--numero', type=int)
    ap.add_argument('--titulo')
    ap.add_argument('--fecha')
    ap.add_argument('--salida')
    a = ap.parse_args()

    doc = pymupdf.open(a.pdf)
    base = os.path.basename(a.pdf)
    numero = a.numero or int(re.search(r'(\d+)', base).group(1))
    fecha = a.fecha or ''
    titulo = a.titulo or f'Revista 421 · #{numero}' + (f' · {fecha}' if fecha else '')
    salida = a.salida or re.sub(r'\.pdf$', '', a.pdf, flags=re.I) + '.epub'

    crudos, tapa = extraer(doc)
    elementos = unir_titulos(crudos)
    imagenes, vistas = list(tapa[:1]), {t['nombre'] for t in tapa[:1]}
    for e in elementos:
        if e['tipo'] == 'img' and e['img']['nombre'] not in vistas:
            vistas.add(e['img']['nombre']); imagenes.append(e['img'])
    meta = {'numero': numero, 'titulo': titulo, 'fecha': fecha,
            'tapa': tapa[0]['nombre'] if tapa else None}
    caps = capitulos(elementos)
    armar_epub(caps, imagenes, meta, salida)

    palabras = sum(len(e.get('texto', '').split()) for e in elementos)
    print(f'{salida}\n  {len(caps)} capítulos · {palabras} palabras · {len(imagenes)} imágenes · '
          f'{os.path.getsize(salida)/1024:.0f} KB (el PDF pesa {os.path.getsize(a.pdf)/1024:.0f} KB)')
    for c in caps:
        print(f'   – {c["titulo"][:70]}')


if __name__ == '__main__':
    main()
