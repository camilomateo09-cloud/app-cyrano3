"""Servicio de impresión de etiquetas en la Zebra ZD230 usando ZPL sobre TCP.

La impresora Zebra escucha ZPL crudo en un socket TCP (puerto 9100 por defecto).
La IP y el puerto son CONFIGURABLES por variable de entorno, no van fijos en el código:

    ZEBRA_IP      -> IP de la impresora (ej. 192.168.1.50)
    ZEBRA_PORT    -> puerto TCP (por defecto 9100)
    ZEBRA_TIMEOUT -> timeout de conexión en segundos (por defecto 5)

Tamaño de la etiqueta (v3): ZEBRA_ANCHO_MM y ZEBRA_ALTO_MM (por defecto 101,6 × 50,8 mm = 4 × 2").

Modo de prueba: el endpoint puede devolver el ZPL sin enviarlo, para pegarlo en un
visor como https://labelary.com/viewer.html y validar el diseño sin hardware.
"""

import os
import socket


def _config() -> tuple[str, int, float]:
    """Lee la configuración de la impresora en cada llamada (permite cambiarla sin reiniciar)."""
    ip = os.getenv("ZEBRA_IP", "192.168.1.100")
    port = int(os.getenv("ZEBRA_PORT", "9100"))
    timeout = float(os.getenv("ZEBRA_TIMEOUT", "5"))
    return ip, port, timeout


def printer_info() -> dict[str, object]:
    """Devuelve la configuración actual de la impresora (para mostrar en la UI)."""
    ip, port, timeout = _config()
    return {"ip": ip, "port": port, "timeout": timeout}


def _zpl_sanitize(texto: object) -> str:
    """Neutraliza los caracteres de control de ZPL (^ y ~) dentro del texto de la etiqueta."""
    if texto is None:
        return ""
    return str(texto).replace("^", " ").replace("~", " ").strip()


# ---------- Tamaño de la etiqueta (v3) ----------
# Zebra ZD230: 203 dpi (8 puntos por mm), ancho máximo de impresión 104 mm, rollo de 25,4 a 112 mm
# de ancho, etiqueta de 25,4 a 991 mm de largo (ficha técnica de Zebra).
# Por defecto la etiqueta es de 4 × 2 pulgadas (101,6 × 50,8 mm), un tamaño de rollo común.
# Si el rollo de Cyrano es otro, se cambia con ZEBRA_ANCHO_MM y ZEBRA_ALTO_MM.
ANCHO_MAX_MM = 104.0
ALTO_MIN_MM, ALTO_MAX_MM = 25.4, 991.0
_BASE_ANCHO, _BASE_ALTO = 812, 406  # el diseño está hecho para 4 × 2" y se escala al tamaño real


def label_size() -> dict[str, float | int]:
    """Tamaño de la etiqueta en mm y en puntos, dentro de lo que imprime la ZD230."""
    try:
        ancho = float(os.getenv("ZEBRA_ANCHO_MM", "101.6"))
        alto = float(os.getenv("ZEBRA_ALTO_MM", "50.8"))
    except ValueError:
        ancho, alto = 101.6, 50.8
    ancho = min(max(ancho, 25.4), ANCHO_MAX_MM)
    alto = min(max(alto, ALTO_MIN_MM), ALTO_MAX_MM)
    return {"ancho_mm": round(ancho, 1), "alto_mm": round(alto, 1),
            "ancho_puntos": round(ancho / 25.4 * 203), "alto_puntos": round(alto / 25.4 * 203),
            "dpi": 203, "impresora": "Zebra ZD230"}


def build_label_zpl(
    codigo: str,
    nombre: str,
    lote: str,
    fecha_caducidad: str,
    cantidad: int = 1,
    aviso: str = "",
) -> str:
    """Genera el ZPL de una etiqueta del tamaño del rollo: nombre (hasta 2 líneas), código,
    lote, caducidad, código de barras Code 128 del código Cyrano y, si hay, el aviso de cuarentena.
    `cantidad` controla cuántas copias imprime la Zebra (^PQ).
    """
    tam = label_size()
    w, h = int(tam["ancho_puntos"]), int(tam["alto_puntos"])
    sx, sy = w / _BASE_ANCHO, h / _BASE_ALTO
    sf = min(sx, sy)
    X = lambda v: round(v * sx)  # noqa: E731
    Y = lambda v: round(v * sy)  # noqa: E731
    F = lambda v: max(14, round(v * sf))  # noqa: E731

    codigo_txt = _zpl_sanitize(codigo)
    nombre_txt = _zpl_sanitize(nombre)[:90]
    lote_txt = _zpl_sanitize(lote)
    fecha_txt = _zpl_sanitize(fecha_caducidad)
    copias = max(1, min(50, int(cantidad or 1)))
    aviso_txt = _zpl_sanitize(aviso)[:30]
    margen, util = X(20), w - 2 * X(20)
    modulo = 3 if sf >= 0.9 else 2
    lineas = [
        "^XA",
        "^CI28",                       # UTF-8 (acentos)
        f"^PW{w}",                     # ancho de impresión en puntos
        f"^LL{h}",                     # largo de la etiqueta en puntos
        "^LH0,0",
        f"^FO{margen},{Y(18)}^FB{util},2,0,L^A0N,{F(30)},{F(30)}^FD{nombre_txt}^FS",
        f"^FO{margen},{Y(88)}^A0N,{F(30)},{F(30)}^FDCodigo: {codigo_txt}^FS",
        f"^FO{X(430)},{Y(88)}^A0N,{F(30)},{F(30)}^FDLote: {lote_txt}^FS",
        f"^FO{margen},{Y(126)}^A0N,{F(28)},{F(28)}^FDVence: {fecha_txt}^FS",
        f"^FO{margen},{Y(170)}^BY{modulo}^BCN,{Y(100 if not aviso_txt else 90)},Y,N,N^FD{codigo_txt}^FS",
    ]
    if aviso_txt:  # P16: franja en negativo al pie, a todo el ancho
        lineas.append(f"^FO{margen},{Y(345)}^GB{util},{Y(56)},{Y(56)}^FS")
        lineas.append(f"^FO{margen},{Y(357)}^FB{util},1,0,C^A0N,{F(38)},{F(38)}^FR^FD{aviso_txt}^FS")
    lineas += [f"^PQ{copias}", "^XZ"]
    return "\n".join(lineas) + "\n"


def send_zpl(zpl: str) -> dict[str, object]:
    """Envía el ZPL a la Zebra por socket TCP. Lanza OSError si no puede conectar."""
    ip, port, timeout = _config()
    with socket.create_connection((ip, port), timeout=timeout) as sock:
        sock.sendall(zpl.encode("utf-8"))
    return {"ip": ip, "port": port}
