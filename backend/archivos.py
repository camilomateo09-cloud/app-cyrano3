"""v3 · Archivos del catálogo: descargar como Excel, completar y volver a subir.

La app carga su catálogo desde estos archivos (carpeta insumos/):
- productos.csv            → los productos y cómo llegan (del Libro11, hoja Conversión).
- proveedores.csv          → la lista de proveedores (de MovCompras; solo nombres y número de compras).
- producto_proveedor.csv   → qué proveedores han traído cada producto (para el aviso «lo trae otro proveedor»).
- controles_calidad.csv    → qué controles de calidad pide cada familia de producto.
(usuarios.csv también, pero lleva los PIN con hash: no se descarga ni se sube desde la app.)

Para actualizar: se descarga el Excel, se agregan las filas nuevas al final y se sube completo.
Primero se revisa (errores y qué cambia) y recién al confirmar se guarda: el archivo queda en el
disco del servicio (database.carpeta_subidos) y la base se actualiza con él.
"""

from __future__ import annotations

import csv
import io
import json
import re
import unicodedata
from datetime import date, datetime
from pathlib import Path
from typing import Any

from backend.catalogo import UNIDADES_LLEGADA, UNIDADES_PLANTA, limpiar_nombre, revisar_catalogo

TAMANO_MAXIMO = 8 * 1024 * 1024  # 8 MB


ARCHIVOS: dict[str, dict[str, Any]] = {
    "productos": {
        "archivo": "productos.csv",
        "titulo": "Productos (catálogo)",
        "descripcion": "Cada fila es un producto y una forma en que llega (si llega suelto y en caja, son dos filas con el mismo código).",
        "columnas": ["id", "codigo_cyrano", "nombre_producto", "codigo_barra", "proveedor", "unidad_llega", "cantidad_asociada",
                     "unidad_planta", "factor_conversion", "cantidad_por_caja", "codigo_sap", "equivalencia_sap"],
        "obligatorias": ["codigo_cyrano", "nombre_producto", "unidad_llega", "unidad_planta", "factor_conversion", "cantidad_por_caja"],
        "texto": ["codigo_cyrano", "nombre_producto", "codigo_barra", "proveedor", "unidad_llega", "unidad_planta", "codigo_sap", "equivalencia_sap"],
        "ayuda": {
            "id": "Número de fila. En las filas nuevas se puede dejar vacío: la app pone el siguiente.",
            "codigo_cyrano": "Código del producto en Cyrano (letras y números, ej. LAC065). Las letras son la familia (LAC = lácteos).",
            "nombre_producto": "Nombre en MAYÚSCULAS, como en la factura.",
            "codigo_barra": "Código de barras de la etiqueta (solo números). Vacío si no tiene.",
            "proveedor": "Nombre del proveedor, como está en la lista de proveedores.",
            "unidad_llega": "Cómo llega a bodega: " + ", ".join(UNIDADES_LLEGADA) + ".",
            "cantidad_asociada": "Siempre 1 (se puede dejar vacío).",
            "unidad_planta": "Cómo se lleva en el inventario: kg (se pesa), l (litros), unid (se cuenta), paquete, caja o rollo.",
            "factor_conversion": "Cuánto vale 1 unidad en la unidad de planta: en kg cuánto pesa (frasco de 250 g → 0.25), en l cuántos litros; si se cuenta, 1.",
            "cantidad_por_caja": "Cuántas unidades trae cada empaque que llega (suelto = 1, caja de 24 = 24). Número entero.",
            "codigo_sap": "Código en SAP. Si es el mismo código Cyrano se puede dejar vacío.",
            "equivalencia_sap": "Se puede dejar vacío.",
        },
        "ejemplo": ["", "LAC065", "YOGUR NATURAL 1 L", "7861234567898", "VITA ALIMENTOS C.A", "caja", 1, "l", 1, 12, "", ""],
    },
    "proveedores": {
        "archivo": "proveedores.csv",
        "titulo": "Proveedores",
        "descripcion": "La lista que sale al abrir una recepción, ordenada por número de compras. Solo nombres.",
        "columnas": ["proveedor", "compras", "ultima_compra"],
        "obligatorias": ["proveedor"],
        "texto": ["proveedor"],
        "ayuda": {
            "proveedor": "Nombre del proveedor en MAYÚSCULAS, como en la factura. No se repite.",
            "compras": "Número de compras (para ordenar la lista). En un proveedor nuevo, 0 o vacío.",
            "ultima_compra": "Fecha de la última compra (AAAA-MM-DD). Se puede dejar vacío.",
        },
        "ejemplo": ["DISTRIBUIDORA ANDINA DE LACTEOS", 0, ""],
    },
    "producto_proveedor": {
        "archivo": "producto_proveedor.csv",
        "titulo": "Productos por proveedor",
        "descripcion": "Qué proveedores han traído cada producto. Sirve para avisar al recibir si el producto lo suele traer otro proveedor.",
        "columnas": ["codigo", "proveedor", "entradas", "ultima_entrada"],
        "obligatorias": ["codigo", "proveedor"],
        "texto": ["codigo", "proveedor"],
        "ayuda": {
            "codigo": "Código Cyrano del producto.",
            "proveedor": "Nombre del proveedor que lo trae, como en la lista de proveedores.",
            "entradas": "Cuántas veces lo ha traído. En uno nuevo, 0 o vacío.",
            "ultima_entrada": "Fecha de la última entrada (AAAA-MM-DD). Se puede dejar vacío.",
        },
        "ejemplo": ["LAC065", "VITA ALIMENTOS C.A", 0, ""],
    },
    "controles_calidad": {
        "archivo": "controles_calidad.csv",
        "titulo": "Controles de calidad por familia",
        "descripcion": "Qué controles se piden al recibir según la familia del producto (las letras del código). 1 = se pide, 0 = no.",
        "columnas": ["familia", "grupo", "empaque", "sin_humedad", "temperatura", "aspecto_olor", "documentacion"],
        "obligatorias": ["familia", "empaque", "sin_humedad", "temperatura", "aspecto_olor", "documentacion"],
        "texto": ["familia", "grupo"],
        "ayuda": {
            "familia": "Letras del código (ej. LAC). La fila «*» vale para las familias que no están en la lista.",
            "grupo": "Nombre del grupo que se muestra al recibir (ej. Refrigerados y congelados).",
            "empaque": "1 si se pide «Empaque OK», 0 si no.",
            "sin_humedad": "1 si se pide «Sin humedad», 0 si no.",
            "temperatura": "1 si se pide la temperatura (y su lectura en °C), 0 si no.",
            "aspecto_olor": "1 si se pide «Aspecto / olor OK», 0 si no.",
            "documentacion": "1 si se pide «Documentación proveedor OK», 0 si no.",
        },
        "ejemplo": ["MAN", "Alimentos a temperatura ambiente", 1, 1, 0, 1, 1],
    },
}
NUMERICAS = {"id", "cantidad_asociada", "factor_conversion", "cantidad_por_caja", "compras", "entradas",
             "empaque", "sin_humedad", "temperatura", "aspecto_olor", "documentacion"}


def _norm(texto: Any) -> str:
    base = unicodedata.normalize("NFKD", str(texto or ""))
    return "".join(c for c in base if not unicodedata.combining(c)).casefold().strip()


def leer_csv(ruta: Path) -> list[dict[str, str]]:
    if not ruta.exists():
        return []
    with ruta.open("r", encoding="utf-8", newline="") as handle:
        return list(csv.DictReader(handle))


def escribir_csv(ruta: Path, columnas: list[str], filas: list[dict[str, Any]]) -> None:
    ruta.parent.mkdir(parents=True, exist_ok=True)
    temporal = ruta.with_suffix(".tmp")
    with temporal.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=columnas, extrasaction="ignore")
        writer.writeheader()
        for fila in filas:
            writer.writerow({c: "" if fila.get(c) is None else fila.get(c) for c in columnas})
    temporal.replace(ruta)


# ---------- Descargar como Excel ----------
def generar_excel(clave: str, filas: list[dict[str, str]]) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill

    info = ARCHIVOS[clave]
    columnas = info["columnas"]
    libro = Workbook()
    hoja = libro.active
    hoja.title = "Datos"
    hoja.append(columnas)
    for celda in hoja[1]:
        celda.font = Font(bold=True, color="FFFFFF")
        celda.fill = PatternFill("solid", fgColor="14213D")
    for fila in filas:
        valores = []
        for c in columnas:
            v = fila.get(c, "")
            if c in NUMERICAS and v not in ("", None):
                try:
                    numero = float(str(v).replace(",", "."))
                    v = int(numero) if numero.is_integer() and c != "factor_conversion" else numero
                except ValueError:
                    pass
            valores.append(v)
        hoja.append(valores)
    # Las columnas de texto (códigos de barras, códigos) quedan como texto: Excel no les quita ceros
    # ni las pasa a notación científica, también en las filas nuevas que se escriban.
    for i, c in enumerate(columnas, start=1):
        letra = hoja.cell(row=1, column=i).column_letter
        largo = max([len(str(c))] + [len(str(f.get(c, ""))) for f in filas[:500]])
        hoja.column_dimensions[letra].width = min(max(10, largo + 2), 60)
        if c in info["texto"]:
            hoja.column_dimensions[letra].number_format = "@"  # también en las filas nuevas
            for fila in range(2, len(filas) + 2):
                hoja.cell(row=fila, column=i).number_format = "@"
    hoja.freeze_panes = "A2"

    guia = libro.create_sheet("Cómo llenar")
    guia.append([f"{info['titulo']} — cómo actualizar"])
    guia["A1"].font = Font(bold=True, size=14)
    for texto in (
        "1. Agrega lo nuevo en la hoja «Datos», en la primera fila vacía al final de la tabla.",
        "2. No borres filas ni cambies el nombre o el orden de las columnas.",
        "3. Guarda el archivo (Excel .xlsx) y súbelo completo en la app: Administración → Catálogo desde Excel → Subir.",
        "4. La app revisa el archivo y te muestra qué cambia antes de guardarlo.",
        "",
    ):
        guia.append([texto])
    guia.append(["Columna", "Qué va", "Ejemplo"])
    for celda in guia[guia.max_row]:
        celda.font = Font(bold=True)
    for c, ejemplo in zip(columnas, info["ejemplo"]):
        guia.append([c, info["ayuda"].get(c, ""), ejemplo])
    guia.column_dimensions["A"].width = 22
    guia.column_dimensions["B"].width = 95
    guia.column_dimensions["C"].width = 30
    for fila in guia.iter_rows(min_row=2):
        for celda in fila:
            celda.alignment = Alignment(wrap_text=True, vertical="top")
    salida = io.BytesIO()
    libro.save(salida)
    return salida.getvalue()


# ---------- Leer lo que se sube (Excel .xlsx o .csv) ----------
class ArchivoInvalido(ValueError):
    pass


def _texto_celda(valor: Any, columna: str) -> str:
    if valor is None:
        return ""
    if isinstance(valor, (datetime, date)):
        return valor.date().isoformat() if isinstance(valor, datetime) else valor.isoformat()
    if isinstance(valor, float) and valor.is_integer() and columna != "factor_conversion":
        return str(int(valor))
    return str(valor).strip()


def leer_subida(contenido: bytes, nombre: str, clave: str) -> list[dict[str, str]]:
    if not contenido:
        raise ArchivoInvalido("El archivo está vacío")
    if len(contenido) > TAMANO_MAXIMO:
        raise ArchivoInvalido("El archivo pesa más de 8 MB")
    columnas = ARCHIVOS[clave]["columnas"]
    es_excel = contenido[:2] == b"PK" or nombre.lower().endswith((".xlsx", ".xlsm"))
    if es_excel:
        from openpyxl import load_workbook

        try:
            libro = load_workbook(io.BytesIO(contenido), read_only=True, data_only=True)
        except Exception:
            raise ArchivoInvalido("No se pudo abrir el Excel. Guárdalo como «Libro de Excel (.xlsx)» y vuelve a subirlo")
        hoja = libro["Datos"] if "Datos" in libro.sheetnames else libro.worksheets[0]
        filas_crudas = [list(f) for f in hoja.iter_rows(values_only=True)]
    else:
        for codificacion in ("utf-8-sig", "cp1252"):
            try:
                texto = contenido.decode(codificacion)
                break
            except UnicodeDecodeError:
                continue
        primera = texto.splitlines()[0] if texto.splitlines() else ""
        separador = max([",", ";", "\t"], key=primera.count)
        filas_crudas = list(csv.reader(io.StringIO(texto), delimiter=separador))
        if separador == ";":  # Excel en español: coma decimal
            encabezado = [_norm(c) for c in (filas_crudas[0] if filas_crudas else [])]
            for fila in filas_crudas[1:]:
                for i, c in enumerate(encabezado):
                    if c in NUMERICAS and i < len(fila):
                        fila[i] = fila[i].replace(".", "").replace(",", ".") if "," in fila[i] else fila[i]

    filas_crudas = [f for f in filas_crudas if any(v not in (None, "") for v in f)]
    if not filas_crudas:
        raise ArchivoInvalido("El archivo no tiene filas")
    encabezado = [_norm(v).replace(" ", "_") for v in filas_crudas[0]]
    faltan = [c for c in columnas if c not in encabezado]
    if faltan:
        raise ArchivoInvalido(f"Faltan columnas: {', '.join(faltan)}. Usa el Excel que se descarga desde la app, sin cambiar los encabezados")
    posicion = {c: encabezado.index(c) for c in columnas}
    filas = []
    for cruda in filas_crudas[1:]:
        fila = {c: _texto_celda(cruda[i] if i < len(cruda) else None, c) for c, i in posicion.items()}
        if any(fila.values()):
            filas.append(fila)
    if not filas:
        raise ArchivoInvalido("El archivo solo tiene los encabezados")
    return filas


# ---------- Revisar: errores y qué cambia ----------
def _resumen(cambios: list[str]) -> dict[str, Any]:
    return {"cantidad": len(cambios), "muestra": cambios[:15]}


def revisar(clave: str, filas: list[dict[str, str]], actuales: list[dict[str, str]]) -> dict[str, Any]:
    return {"productos": _revisar_productos, "proveedores": _revisar_proveedores,
            "producto_proveedor": _revisar_producto_proveedor, "controles_calidad": _revisar_controles}[clave](filas, actuales)


def _numero(valor: str) -> float | None:
    try:
        return float(str(valor).replace(",", "."))
    except (TypeError, ValueError):
        return None


def _revisar_productos(filas: list[dict[str, str]], actuales: list[dict[str, str]]) -> dict[str, Any]:
    ids_usados = {int(f["id"]) for f in filas if str(f.get("id", "")).isdigit()} | {int(f["id"]) for f in actuales if str(f.get("id", "")).isdigit()}
    siguiente = max(ids_usados or {0}) + 1
    ids_actuales = {str(f.get("id", "")) for f in actuales}
    for f in filas:
        if not f.get("id"):
            f["id"] = str(siguiente)
            siguiente += 1
        f["codigo_cyrano"] = "".join((f.get("codigo_cyrano") or "").split()).upper()
        # Las filas nuevas quedan en MAYÚSCULAS como el resto; las que ya estaban no se tocan.
        nueva = f["id"] not in ids_actuales
        f["nombre_producto"] = limpiar_nombre(f.get("nombre_producto", ""))
        f["proveedor"] = limpiar_nombre(f.get("proveedor", ""))
        if nueva:
            f["nombre_producto"] = f["nombre_producto"].upper()
            f["proveedor"] = f["proveedor"].upper()
        f["codigo_barra"] = (f.get("codigo_barra") or "").strip()
        f["unidad_llega"] = (f.get("unidad_llega") or "").strip().lower()
        f["unidad_planta"] = {"unidad": "unid"}.get((f.get("unidad_planta") or "").strip().lower(), (f.get("unidad_planta") or "").strip().lower())
        f["cantidad_asociada"] = f.get("cantidad_asociada") or "1"
        f["codigo_sap"] = f.get("codigo_sap") or f["codigo_cyrano"]
        f["equivalencia_sap"] = f.get("equivalencia_sap") or "sin pareja"
        if f.get("factor_conversion"):
            f["factor_conversion"] = str(f["factor_conversion"]).replace(",", ".")
    revision = revisar_catalogo(filas)
    errores = list(revision["errores"])
    for n, f in enumerate(filas, start=2):
        if len(f["codigo_barra"]) > 60:
            errores.append(f"fila {n} ({f['codigo_cyrano']}): el código de barras es demasiado largo")
    claves = ("codigo_cyrano", "nombre_producto", "codigo_barra", "proveedor", "unidad_llega", "unidad_planta", "factor_conversion", "cantidad_por_caja")

    def comparable(f: dict[str, str]) -> tuple:
        valores = []
        for c in claves:
            v = str(f.get(c) or "").strip()
            if c in ("factor_conversion", "cantidad_por_caja"):
                n = _numero(v)
                v = n if n is not None else v
            elif c in ("unidad_llega", "unidad_planta"):
                v = {"unidad": "unid"}.get(v.lower(), v.lower()) if c == "unidad_planta" else v.lower()
            valores.append(v)
        return tuple(valores)

    antes = {f["id"]: f for f in actuales}
    ahora = {f["id"]: f for f in filas}
    nombre = lambda f: f"{f.get('codigo_cyrano', '')} {f.get('nombre_producto', '')}".strip()
    nuevos = [nombre(f) for i, f in ahora.items() if i not in antes]
    cambiados = [nombre(f) for i, f in ahora.items() if i in antes and comparable(f) != comparable(antes[i])]
    quitados = [nombre(f) for i, f in antes.items() if i not in ahora]
    return {"errores": errores, "avisos": _avisos_catalogo(revision["avisos"]), "filas": filas,
            "nuevos": _resumen(nuevos), "cambiados": _resumen(cambiados), "quitados": _resumen(quitados), "total": len(filas)}


def _avisos_catalogo(avisos: dict[str, Any]) -> list[str]:
    salida = []
    if avisos.get("digito_invalido"):
        salida.append(f"{len(avisos['digito_invalido'])} código(s) de barras con el último dígito mal (no se van a encontrar al escanear)")
    if avisos.get("barras_repetidas"):
        salida.append(f"{len(avisos['barras_repetidas'])} código(s) de barras en productos distintos")
    if avisos.get("codigos_con_dos_nombres"):
        salida.append(f"{len(avisos['codigos_con_dos_nombres'])} código(s) con dos nombres distintos")
    return salida


def _revisar_proveedores(filas: list[dict[str, str]], actuales: list[dict[str, str]]) -> dict[str, Any]:
    errores, vistos = [], {}
    existentes = {_norm(f["proveedor"]) for f in actuales}
    for n, f in enumerate(filas, start=2):
        f["proveedor"] = limpiar_nombre(f.get("proveedor", ""))
        if _norm(f["proveedor"]) not in existentes:
            f["proveedor"] = f["proveedor"].upper()  # los nuevos, en MAYÚSCULAS como la lista
        if not f["proveedor"]:
            errores.append(f"fila {n}: falta el nombre del proveedor")
            continue
        clave = _norm(f["proveedor"])
        if clave in vistos:
            errores.append(f"fila {n}: «{f['proveedor']}» está repetido (también en la fila {vistos[clave]})")
        vistos[clave] = n
        compras = _numero(f.get("compras") or "0")
        if compras is None or compras < 0 or not compras.is_integer():
            errores.append(f"fila {n} ({f['proveedor']}): las compras son un número entero")
        else:
            f["compras"] = str(int(compras))
        if f.get("ultima_compra") and not _fecha_valida(f["ultima_compra"]):
            errores.append(f"fila {n} ({f['proveedor']}): la fecha de la última compra no es válida (AAAA-MM-DD)")
    antes = {_norm(f["proveedor"]): f["proveedor"] for f in actuales}
    ahora = {_norm(f["proveedor"]): f["proveedor"] for f in filas if f["proveedor"]}
    return {"errores": errores, "avisos": [], "filas": filas, "total": len(filas),
            "nuevos": _resumen([v for k, v in ahora.items() if k not in antes]),
            "cambiados": _resumen([]),
            "quitados": _resumen([v for k, v in antes.items() if k not in ahora])}


def _revisar_producto_proveedor(filas: list[dict[str, str]], actuales: list[dict[str, str]]) -> dict[str, Any]:
    errores, vistos = [], {}
    for n, f in enumerate(filas, start=2):
        f["codigo"] = "".join((f.get("codigo") or "").split()).upper()
        f["proveedor"] = limpiar_nombre(f.get("proveedor", ""))
        if not f["codigo"] or not f["proveedor"]:
            errores.append(f"fila {n}: falta el código o el proveedor")
            continue
        clave = (f["codigo"], _norm(f["proveedor"]))
        if clave in vistos:
            errores.append(f"fila {n}: {f['codigo']} con {f['proveedor']} está repetido (también en la fila {vistos[clave]})")
        vistos[clave] = n
        entradas = _numero(f.get("entradas") or "0")
        if entradas is None or entradas < 0 or not entradas.is_integer():
            errores.append(f"fila {n} ({f['codigo']}): las entradas son un número entero")
        else:
            f["entradas"] = str(int(entradas))
        if f.get("ultima_entrada") and not _fecha_valida(f["ultima_entrada"]):
            errores.append(f"fila {n} ({f['codigo']}): la fecha de la última entrada no es válida (AAAA-MM-DD)")
    texto = lambda f: f"{f.get('codigo', '')} · {f.get('proveedor', '')}"
    antes = {(f["codigo"], _norm(f["proveedor"])): texto(f) for f in actuales}
    ahora = {(f["codigo"], _norm(f["proveedor"])): texto(f) for f in filas if f["codigo"] and f["proveedor"]}
    return {"errores": errores, "avisos": [], "filas": filas, "total": len(filas),
            "nuevos": _resumen([v for k, v in ahora.items() if k not in antes]),
            "cambiados": _resumen([]),
            "quitados": _resumen([v for k, v in antes.items() if k not in ahora])}


def _revisar_controles(filas: list[dict[str, str]], actuales: list[dict[str, str]]) -> dict[str, Any]:
    errores, vistos = [], {}
    puntos = ("empaque", "sin_humedad", "temperatura", "aspecto_olor", "documentacion")
    for n, f in enumerate(filas, start=2):
        f["familia"] = (f.get("familia") or "").strip().upper()
        if not re.fullmatch(r"[A-Z]{1,6}|\*", f["familia"]):
            errores.append(f"fila {n}: la familia son letras (ej. LAC) o «*»")
            continue
        if f["familia"] in vistos:
            errores.append(f"fila {n}: la familia {f['familia']} está repetida (también en la fila {vistos[f['familia']]})")
        vistos[f["familia"]] = n
        for p in puntos:
            v = str(f.get(p) or "").strip().lower()
            v = {"si": "1", "sí": "1", "no": "0", "1.0": "1", "0.0": "0"}.get(v, v)
            if v not in ("0", "1"):
                errores.append(f"fila {n} ({f['familia']}): en «{p}» va 1 (se pide) o 0 (no se pide)")
            f[p] = v
    if "*" not in vistos and filas:
        errores.append("Falta la fila «*» (la que vale para las familias que no están en la lista)")
    clave = lambda f: tuple(str(f.get(c, "")).strip() for c in ("grupo",) + puntos)
    antes = {f["familia"].strip().upper(): f for f in actuales}
    ahora = {f["familia"]: f for f in filas if f.get("familia")}
    return {"errores": errores, "avisos": [], "filas": filas, "total": len(filas),
            "nuevos": _resumen([k for k in ahora if k not in antes]),
            "cambiados": _resumen([k for k in ahora if k in antes and clave(ahora[k]) != clave(antes[k])]),
            "quitados": _resumen([k for k in antes if k not in ahora])}


def _fecha_valida(texto: str) -> bool:
    try:
        date.fromisoformat(str(texto)[:10])
        return True
    except ValueError:
        return False


# ---------- Registro de lo que se subió ----------
def leer_registro(carpeta: Path) -> dict[str, Any]:
    try:
        return json.loads((carpeta / "registro.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def guardar_registro(carpeta: Path, clave: str, datos: dict[str, Any]) -> None:
    registro = leer_registro(carpeta)
    registro[clave] = datos
    carpeta.mkdir(parents=True, exist_ok=True)
    (carpeta / "registro.json").write_text(json.dumps(registro, ensure_ascii=False, indent=2), encoding="utf-8")
