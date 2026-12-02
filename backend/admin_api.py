"""v3 · Administración: ingresos por persona, productos y proveedores.

Todo lo de aquí cuelga de /api/admin/, así que el middleware de main.py ya exige
una sesión de administrador (P21). Los cambios quedan en la auditoría (P22).

- Ingresos por persona: cuántos ingresos registró cada usuario en un día, cuántos quedaron en
  cuarentena y la hora del último; el detalle de una persona, agrupado por recepción.
- Productos: buscar en el catálogo, agregar uno nuevo con sus presentaciones (cómo llega a bodega)
  y editar o quitar los agregados en la app. Los del Excel (Libro11) solo se ven: se corrigen en
  el Excel y se recarga el catálogo, porque si no la recarga los pisaría.
- Proveedores: lista con sus compras y recepciones; agregar uno nuevo (solo el nombre), avisando
  si ya hay uno igual o parecido.
"""

from __future__ import annotations

import difflib
import re
import unicodedata
from datetime import date
from typing import Any

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from backend.catalogo import UNIDADES_LLEGADA, UNIDADES_PLANTA, digito_gs1, digito_valido, gtin_del_codigo, limpiar_nombre
from backend.database import ID_INICIAL_APP, base_persistente, get_connection

router = APIRouter(prefix="/api/admin")


def _m():
    # main.py importa este archivo al final; se usa main recién al atender una petición.
    from backend import main
    return main


def _norm(texto: Any) -> str:
    base = unicodedata.normalize("NFKD", str(texto or ""))
    return "".join(c for c in base if not unicodedata.combining(c)).casefold().strip()


def _fecha(fecha: str | None) -> str:
    if not fecha:
        return _m().ahora_ec().date().isoformat()
    try:
        return date.fromisoformat(fecha).isoformat()
    except ValueError:
        raise HTTPException(status_code=422, detail="La fecha no es válida (usa AAAA-MM-DD)")


USUARIO_SQL = "COALESCE(NULLIF(i.usuario_nombre, ''), s.usuario_nombre, '')"


# ---------- Inicio ----------
@router.get("/inicio")
def admin_inicio() -> dict[str, Any]:
    conn = get_connection()
    try:
        productos = conn.execute("SELECT COUNT(DISTINCT codigo_cyrano) FROM productos").fetchone()[0]
        productos_app = conn.execute("SELECT COUNT(DISTINCT codigo_cyrano) FROM productos WHERE origen = 'app'").fetchone()[0]
        proveedores = conn.execute("SELECT COUNT(*) FROM proveedores").fetchone()[0]
        version = conn.execute("SELECT version FROM catalogo_version WHERE id = 1").fetchone()
    finally:
        conn.close()
    return {
        "fecha": _m().ahora_ec().date().isoformat(),
        "datos_guardados": base_persistente(),
        "productos": productos,
        "productos_app": productos_app,
        "proveedores": proveedores,
        "catalogo_version": version["version"] if version else None,
    }


# ---------- Ingresos por persona ----------
@router.get("/personas")
def ingresos_por_persona(fecha: str | None = Query(default=None)) -> dict[str, Any]:
    dia = _fecha(fecha)
    conn = get_connection()
    try:
        filas = conn.execute(
            f"""
            SELECT {USUARIO_SQL} AS usuario,
                   SUM(CASE WHEN i.estado_registro = 'vigente' THEN 1 ELSE 0 END) AS ingresos,
                   SUM(CASE WHEN i.estado_registro = 'vigente' AND i.estado_qc = 'cuarentena' THEN 1 ELSE 0 END) AS cuarentena,
                   SUM(CASE WHEN i.estado_registro = 'vigente' AND i.estado_qc = 'rechazado' THEN 1 ELSE 0 END) AS rechazados,
                   SUM(CASE WHEN i.estado_registro = 'anulado' THEN 1 ELSE 0 END) AS anulados,
                   MAX(i.created_at) AS ultima
            FROM ingresos i
            LEFT JOIN sesiones s ON s.session_id = i.session_id
            WHERE substr(i.created_at, 1, 10) = ?
            GROUP BY usuario
            ORDER BY ingresos DESC, usuario
            """,
            (dia,),
        ).fetchall()
    finally:
        conn.close()
    personas = [dict(f) for f in filas if f["usuario"]]
    return {
        "fecha": dia,
        "ingresos": sum(p["ingresos"] for p in personas),
        "personas": personas,
    }


@router.get("/personas/{usuario}")
def ingresos_de_persona(usuario: str, fecha: str | None = Query(default=None)) -> dict[str, Any]:
    dia = _fecha(fecha)
    conn = get_connection()
    try:
        filas = conn.execute(
            f"""
            SELECT i.id, i.codigo_cyrano, i.nombre_producto, i.cantidad_ingresada, i.unidad_llega,
                   i.cantidad_convertida, i.unidad_planta, i.lote, i.fecha_caducidad, i.estado_qc, i.motivo_qc,
                   i.estado_registro, i.anulado_motivo, i.anulado_por, i.created_at, i.recepcion_id,
                   r.proveedor, r.documento_tipo, r.documento_numero, r.hora_llegada
            FROM ingresos i
            LEFT JOIN sesiones s ON s.session_id = i.session_id
            LEFT JOIN recepciones r ON r.id = i.recepcion_id
            WHERE {USUARIO_SQL} = ? AND substr(i.created_at, 1, 10) = ?
            ORDER BY COALESCE(r.hora_llegada, i.created_at), i.id
            """,
            (usuario, dia),
        ).fetchall()
    finally:
        conn.close()
    grupos: dict[Any, dict[str, Any]] = {}
    for f in filas:
        clave = f["recepcion_id"] or 0
        if clave not in grupos:
            grupos[clave] = {
                "recepcion_id": f["recepcion_id"],
                "proveedor": f["proveedor"],
                "documento_tipo": f["documento_tipo"],
                "documento_numero": f["documento_numero"],
                "hora_llegada": f["hora_llegada"],
                "ingresos": [],
            }
        grupos[clave]["ingresos"].append({k: f[k] for k in f.keys() if k not in ("proveedor", "documento_tipo", "documento_numero", "hora_llegada")})
    vigentes = [f for f in filas if f["estado_registro"] == "vigente"]
    return {
        "usuario": usuario,
        "fecha": dia,
        "totales": {
            "ingresos": len(vigentes),
            "aprobados": sum(1 for f in vigentes if f["estado_qc"] == "aprobado"),
            "cuarentena": sum(1 for f in vigentes if f["estado_qc"] == "cuarentena"),
            "rechazados": sum(1 for f in vigentes if f["estado_qc"] == "rechazado"),
            "anulados": len(filas) - len(vigentes),
        },
        "recepciones": list(grupos.values()),
    }


# ---------- Productos ----------
class Presentacion(BaseModel):
    unidad_llega: str
    cantidad_por_caja: float = 1


class ProductoNuevo(BaseModel):
    codigo_cyrano: str = Field(default="", max_length=20)
    nombre_producto: str = Field(default="", max_length=200)
    proveedor: str = Field(default="", max_length=200)
    codigo_barra: str | None = Field(default=None, max_length=60)
    unidad_planta: str = ""
    factor_conversion: float | None = None
    presentaciones: list[Presentacion] = Field(default_factory=list)


def _agrupar_productos(filas: list[Any]) -> list[dict[str, Any]]:
    grupos: dict[str, dict[str, Any]] = {}
    for f in filas:
        g = grupos.get(f["codigo_cyrano"])
        if g is None:
            g = grupos[f["codigo_cyrano"]] = {
                "codigo_cyrano": f["codigo_cyrano"],
                "nombre_producto": f["nombre_producto"],
                "proveedor": f["proveedor"],
                "codigo_barra": f["codigo_barra"] or "",
                "codigos_barra": [],
                "unidad_planta": f["unidad_planta"],
                "factor_conversion": f["factor_conversion"],
                "presentaciones": [],
                "origen": "excel",
                "agregado_por": None,
                "agregado_at": None,
            }
        if f["codigo_barra"] and f["codigo_barra"] not in g["codigos_barra"]:
            g["codigos_barra"].append(f["codigo_barra"])
        pres = {"unidad_llega": f["unidad_llega"], "cantidad_por_caja": f["cantidad_por_caja"]}
        if pres not in g["presentaciones"]:
            g["presentaciones"].append(pres)
        if f["origen"] == "app":
            g.update(origen="app", agregado_por=f["agregado_por"], agregado_at=f["agregado_at"])
    for g in grupos.values():
        g["presentaciones"].sort(key=lambda p: (p["cantidad_por_caja"], p["unidad_llega"]))
    return list(grupos.values())


COLUMNAS_PRODUCTO = ("id, codigo_cyrano, nombre_producto, codigo_barra, proveedor, unidad_llega, cantidad_por_caja, "
                     "unidad_planta, factor_conversion, origen, agregado_por, agregado_at")


@router.get("/productos")
def listar_productos(q: str = Query(default="", max_length=80), limite: int = Query(default=40, ge=1, le=200)) -> dict[str, Any]:
    conn = get_connection()
    try:
        filas = conn.execute(f"SELECT {COLUMNAS_PRODUCTO} FROM productos ORDER BY codigo_cyrano, id").fetchall()
    finally:
        conn.close()
    todos = _agrupar_productos(filas)
    termino = _norm(q)
    if termino:
        palabras = termino.split()

        def coincide(p: dict[str, Any]) -> bool:
            texto = _norm(f"{p['codigo_cyrano']} {p['nombre_producto']} {' '.join(p['codigos_barra'])}")
            return all(w in texto for w in palabras)

        encontrados = [p for p in todos if coincide(p)]
        # Primero el código exacto o que empieza igual, luego el resto.
        encontrados.sort(key=lambda p: (_norm(p["codigo_cyrano"]) != termino, not _norm(p["codigo_cyrano"]).startswith(termino), p["codigo_cyrano"]))
    else:
        # Sin búsqueda: primero los agregados en la app (los más nuevos arriba), luego el resto.
        app = sorted((p for p in todos if p["origen"] == "app"), key=lambda p: p["agregado_at"] or "", reverse=True)
        encontrados = app + [p for p in todos if p["origen"] != "app"]
    return {
        "total": len(todos),
        "agregados_app": sum(1 for p in todos if p["origen"] == "app"),
        "encontrados": len(encontrados),
        "productos": encontrados[:limite],
        "unidades": {"llegada": list(UNIDADES_LLEGADA), "planta": list(UNIDADES_PLANTA)},
    }


@router.get("/productos/{codigo}")
def ver_producto(codigo: str) -> dict[str, Any]:
    conn = get_connection()
    try:
        filas = conn.execute(f"SELECT {COLUMNAS_PRODUCTO} FROM productos WHERE codigo_cyrano = ? ORDER BY id", (codigo,)).fetchall()
        ingresos = conn.execute(
            "SELECT COUNT(*) FROM ingresos WHERE producto_id IN (SELECT id FROM productos WHERE codigo_cyrano = ?)", (codigo,)
        ).fetchone()[0]
    finally:
        conn.close()
    if not filas:
        raise HTTPException(status_code=404, detail=f"No existe el producto {codigo}")
    producto = _agrupar_productos(filas)[0]
    producto["ingresos"] = ingresos
    producto["unidades"] = {"llegada": list(UNIDADES_LLEGADA), "planta": list(UNIDADES_PLANTA)}
    return producto


UNIDADES_CON_FACTOR = ("kg", "l")


def _validar_producto(conn: Any, datos: ProductoNuevo, codigo_actual: str | None = None) -> dict[str, Any]:
    codigo = "".join((datos.codigo_cyrano or "").split()).upper()
    if not codigo:
        raise HTTPException(status_code=422, detail="Falta el código Cyrano")
    if not re.fullmatch(r"[A-Z]{1,6}\d{1,6}", codigo):
        raise HTTPException(status_code=422, detail="El código Cyrano lleva letras y después números, sin espacios ni guiones (ej. LAC065)")
    if codigo_actual and codigo != codigo_actual:
        raise HTTPException(status_code=422, detail="El código Cyrano no se cambia; si está mal, quita el producto y agrégalo de nuevo")
    nombre = limpiar_nombre(datos.nombre_producto).upper()  # como el resto del catálogo, en mayúsculas
    if len(nombre) < 3:
        raise HTTPException(status_code=422, detail="Falta el nombre del producto")
    proveedor_texto = limpiar_nombre(datos.proveedor)
    if not proveedor_texto:
        raise HTTPException(status_code=422, detail="Falta el proveedor")
    fila = next((r for r in conn.execute("SELECT nombre FROM proveedores").fetchall() if _norm(r["nombre"]) == _norm(proveedor_texto)), None)
    if fila is None:
        raise HTTPException(status_code=422, detail=f"«{proveedor_texto}» no está en la lista de proveedores. Agrégalo primero en «Proveedores»")
    proveedor = fila["nombre"]

    barra = "".join((datos.codigo_barra or "").split())
    if barra:
        if not re.fullmatch(r"\d{4,20}", barra):
            raise HTTPException(status_code=422, detail="El código de barras lleva solo números")
        if digito_valido(barra) is False:
            gtin = gtin_del_codigo(barra)
            raise HTTPException(status_code=422, detail=f"El código de barras parece mal escrito: con esos números el último debería ser {digito_gs1(gtin[:-1])}")
        otro = conn.execute(
            "SELECT codigo_cyrano, nombre_producto FROM productos WHERE codigo_barra = ? AND codigo_cyrano != ? LIMIT 1", (barra, codigo)
        ).fetchone()
        if otro:
            raise HTTPException(status_code=409, detail=f"Ese código de barras ya es de {otro['codigo_cyrano']} — {otro['nombre_producto']}")

    planta = {"unidad": "unid"}.get((datos.unidad_planta or "").strip().lower(), (datos.unidad_planta or "").strip().lower())
    if planta not in UNIDADES_PLANTA:
        raise HTTPException(status_code=422, detail="Elige la unidad en planta (kg, l, unid…)")
    # Como en el Excel: en kg o litros se dice cuánto pesa o mide 1 unidad; contado por unidades,
    # paquetes, cajas o rollos, cada unidad vale 1.
    if planta in UNIDADES_CON_FACTOR:
        factor = datos.factor_conversion
        if factor is None or not (0 < factor <= 100000):
            que = "cuánto pesa 1 unidad en kg" if planta == "kg" else "cuántos litros tiene 1 unidad"
            raise HTTPException(status_code=422, detail=f"Escribe {que} (un número mayor que 0, ej. 0,25)")
    else:
        factor = 1.0

    if not datos.presentaciones:
        raise HTTPException(status_code=422, detail="Agrega al menos una forma en que llega a bodega (ej. unidad suelta o caja de 24)")
    if len(datos.presentaciones) > 8:
        raise HTTPException(status_code=422, detail="Son demasiadas presentaciones (máximo 8)")
    presentaciones: list[tuple[str, int]] = []
    for p in datos.presentaciones:
        unidad = (p.unidad_llega or "").strip().lower()
        if unidad not in UNIDADES_LLEGADA:
            raise HTTPException(status_code=422, detail=f"«{p.unidad_llega}» no es una unidad de llegada válida")
        cantidad = p.cantidad_por_caja
        if cantidad is None or cantidad < 1 or cantidad > 100000 or not float(cantidad).is_integer():
            raise HTTPException(status_code=422, detail="Las unidades por empaque son un número entero de 1 o más")
        clave = (unidad, int(cantidad))
        if clave in presentaciones:
            raise HTTPException(status_code=422, detail=f"La presentación «{_texto_presentacion(*clave)}» está repetida")
        presentaciones.append(clave)
    return {"codigo": codigo, "nombre": nombre, "proveedor": proveedor, "barra": barra or None, "planta": planta,
            "factor": float(factor), "presentaciones": presentaciones}


def _texto_presentacion(unidad: str, cantidad: int) -> str:
    return unidad if cantidad == 1 else f"{unidad} de {cantidad}"


def _proximo_id(conn: Any) -> int:
    actual = conn.execute("SELECT COALESCE(MAX(id), 0) FROM productos").fetchone()[0]
    return max(ID_INICIAL_APP, actual + 1)


def _insertar_presentacion(conn: Any, v: dict[str, Any], unidad: str, cantidad: int, usuario: str, ahora: str) -> None:
    conn.execute(
        """
        INSERT INTO productos (id, codigo_cyrano, nombre_producto, codigo_barra, proveedor, unidad_llega, cantidad_asociada,
                               unidad_planta, factor_conversion, cantidad_por_caja, codigo_sap, equivalencia_sap,
                               origen, agregado_por, agregado_at, modificado_at)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 'agregado en la app', 'app', ?, ?, ?)
        """,
        (_proximo_id(conn), v["codigo"], v["nombre"], v["barra"], v["proveedor"], unidad, v["planta"], v["factor"], cantidad,
         v["codigo"], usuario, ahora, ahora),
    )


def _relacion_proveedor(conn: Any, codigo: str, proveedor: str) -> None:
    # Solo se tocan las relaciones puestas por la app (entradas = 0); las de las compras en SAP quedan.
    conn.execute("DELETE FROM producto_proveedor WHERE codigo = ? AND entradas = 0 AND ultima_entrada IS NULL", (codigo,))
    conn.execute("INSERT OR IGNORE INTO producto_proveedor (codigo, proveedor, entradas, ultima_entrada) VALUES (?, ?, 0, NULL)", (codigo, proveedor))


@router.post("/productos")
def agregar_producto(datos: ProductoNuevo) -> dict[str, Any]:
    m = _m()
    sesion = m.sesion_actual()
    conn = get_connection()
    try:
        v = _validar_producto(conn, datos)
        existente = conn.execute("SELECT nombre_producto, origen FROM productos WHERE codigo_cyrano = ? LIMIT 1", (v["codigo"],)).fetchone()
        if existente:
            raise HTTPException(status_code=409, detail=f"El código {v['codigo']} ya existe: {existente['nombre_producto']}")
        ahora = m.ahora_iso()
        for unidad, cantidad in v["presentaciones"]:
            _insertar_presentacion(conn, v, unidad, cantidad, sesion["usuario"], ahora)
        _relacion_proveedor(conn, v["codigo"], v["proveedor"])
        m.auditar(conn, "producto", None, "alta_producto", {"producto": v["codigo"], "nombre": v["nombre"], "proveedor": v["proveedor"],
                                                           "presentaciones": [_texto_presentacion(*p) for p in v["presentaciones"]]})
        conn.commit()
    finally:
        conn.close()
    return {"message": f"Producto agregado: {v['codigo']} — {v['nombre']}. Ya se puede recibir.", "producto": ver_producto(v["codigo"])}


def _producto_de_app(conn: Any, codigo: str) -> list[Any]:
    filas = conn.execute("SELECT id, unidad_llega, cantidad_por_caja, origen FROM productos WHERE codigo_cyrano = ?", (codigo,)).fetchall()
    if not filas:
        raise HTTPException(status_code=404, detail=f"No existe el producto {codigo}")
    if any(f["origen"] != "app" for f in filas):
        raise HTTPException(status_code=409, detail="Este producto viene del Excel (Libro11): se corrige en el Excel y luego se recarga el catálogo")
    return filas


@router.put("/productos/{codigo}")
def editar_producto(codigo: str, datos: ProductoNuevo) -> dict[str, Any]:
    m = _m()
    sesion = m.sesion_actual()
    conn = get_connection()
    try:
        filas = _producto_de_app(conn, codigo)
        v = _validar_producto(conn, datos, codigo_actual=codigo)
        ahora = m.ahora_iso()
        nuevas = set(v["presentaciones"])
        actuales = {(f["unidad_llega"], int(f["cantidad_por_caja"])): f["id"] for f in filas}
        for clave, pid in actuales.items():
            if clave in nuevas:
                continue
            usado = conn.execute("SELECT 1 FROM ingresos WHERE producto_id = ? LIMIT 1", (pid,)).fetchone()
            if usado:
                raise HTTPException(status_code=409, detail=f"La presentación «{_texto_presentacion(*clave)}» ya tiene ingresos: no se puede quitar")
            conn.execute("DELETE FROM productos WHERE id = ?", (pid,))
        conn.execute(
            "UPDATE productos SET nombre_producto = ?, codigo_barra = ?, proveedor = ?, unidad_planta = ?, factor_conversion = ?, modificado_at = ? "
            "WHERE codigo_cyrano = ?",
            (v["nombre"], v["barra"], v["proveedor"], v["planta"], v["factor"], ahora, codigo),
        )
        for unidad, cantidad in v["presentaciones"]:
            if (unidad, cantidad) not in actuales:
                _insertar_presentacion(conn, v, unidad, cantidad, sesion["usuario"], ahora)
        _relacion_proveedor(conn, codigo, v["proveedor"])
        m.auditar(conn, "producto", None, "edicion_producto", {"producto": codigo, "nombre": v["nombre"], "proveedor": v["proveedor"],
                                                              "presentaciones": [_texto_presentacion(*p) for p in v["presentaciones"]]})
        conn.commit()
    finally:
        conn.close()
    return {"message": f"Cambios guardados: {codigo} — {v['nombre']}.", "producto": ver_producto(codigo)}


@router.delete("/productos/{codigo}")
def quitar_producto(codigo: str) -> dict[str, Any]:
    m = _m()
    conn = get_connection()
    try:
        filas = _producto_de_app(conn, codigo)
        ids = [f["id"] for f in filas]
        marcas = ", ".join("?" for _ in ids)
        if conn.execute(f"SELECT 1 FROM ingresos WHERE producto_id IN ({marcas}) LIMIT 1", ids).fetchone():
            raise HTTPException(status_code=409, detail="Este producto ya tiene ingresos registrados: no se puede quitar")
        conn.execute(f"DELETE FROM productos WHERE id IN ({marcas})", ids)
        conn.execute("DELETE FROM producto_proveedor WHERE codigo = ? AND entradas = 0 AND ultima_entrada IS NULL", (codigo,))
        m.auditar(conn, "producto", None, "baja_producto", {"producto": codigo})
        conn.commit()
    finally:
        conn.close()
    return {"message": f"Producto {codigo} quitado."}


# ---------- Proveedores ----------
PALABRAS_LEGALES = {"s", "a", "sa", "sas", "c", "ca", "cia", "ltda", "cl", "del", "de", "la", "el", "los", "y", "compania", "limitada", "sociedad", "anonima"}


def _clave_proveedor(nombre: str) -> str:
    palabras = re.sub(r"[^a-z0-9 ]+", " ", _norm(nombre)).split()
    return " ".join(p for p in palabras if p not in PALABRAS_LEGALES)


class ProveedorNuevo(BaseModel):
    nombre: str = Field(default="", max_length=200)
    confirmar: bool = False  # True: guardar aunque haya uno parecido


@router.get("/proveedores")
def listar_proveedores(q: str = Query(default="", max_length=80), limite: int = Query(default=40, ge=1, le=300)) -> dict[str, Any]:
    conn = get_connection()
    try:
        filas = conn.execute(
            """
            SELECT p.nombre, p.compras, p.origen, p.agregado_por, p.agregado_at,
                   (SELECT COUNT(*) FROM recepciones r WHERE r.proveedor = p.nombre AND r.estado != 'anulada') AS recepciones,
                   (SELECT MAX(r.hora_llegada) FROM recepciones r WHERE r.proveedor = p.nombre AND r.estado != 'anulada') AS ultima_recepcion
            FROM proveedores p
            ORDER BY p.compras DESC, p.nombre
            """
        ).fetchall()
    finally:
        conn.close()
    todos = [dict(f) for f in filas]
    termino = _norm(q)
    if termino:
        encontrados = [p for p in todos if all(w in _norm(p["nombre"]) for w in termino.split())]
    else:
        app = sorted((p for p in todos if p["origen"] == "app"), key=lambda p: p["agregado_at"] or "", reverse=True)
        encontrados = app + [p for p in todos if p["origen"] != "app"]
    return {"total": len(todos), "agregados_app": sum(1 for p in todos if p["origen"] == "app"),
            "encontrados": len(encontrados), "proveedores": encontrados[:limite]}


@router.post("/proveedores")
def agregar_proveedor(datos: ProveedorNuevo) -> dict[str, Any]:
    m = _m()
    sesion = m.sesion_actual()
    nombre = limpiar_nombre(datos.nombre).upper()
    if len(nombre) < 3:
        raise HTTPException(status_code=422, detail="Escribe el nombre del proveedor")
    clave = _clave_proveedor(nombre)
    conn = get_connection()
    try:
        existentes = [r["nombre"] for r in conn.execute("SELECT nombre FROM proveedores").fetchall()]
        igual = next((n for n in existentes if _norm(n) == _norm(nombre) or (clave and _clave_proveedor(n) == clave)), None)
        if igual:
            raise HTTPException(status_code=409, detail={"tipo": "existe", "message": f"Ya existe: {igual}", "parecidos": [igual]})
        if not datos.confirmar and clave:
            parecidos = []
            for n in existentes:
                otra = _clave_proveedor(n)
                if not otra:
                    continue
                contiene = len(min(clave, otra, key=len)) >= 5 and (clave in otra or otra in clave)
                if contiene or difflib.SequenceMatcher(None, clave, otra).ratio() >= 0.85:
                    parecidos.append(n)
            if parecidos:
                raise HTTPException(status_code=409, detail={
                    "tipo": "parecido",
                    "message": "Hay proveedores con un nombre parecido. Revisa que no sea el mismo.",
                    "parecidos": parecidos[:5],
                })
        ahora = m.ahora_iso()
        conn.execute(
            "INSERT INTO proveedores (nombre, compras, origen, agregado_por, agregado_at) VALUES (?, 0, 'app', ?, ?)",
            (nombre, sesion["usuario"], ahora),
        )
        m.auditar(conn, "proveedor", None, "alta_proveedor", {"proveedor": nombre})
        conn.commit()
    finally:
        conn.close()
    return {"message": f"Proveedor agregado: {nombre}. Ya aparece al abrir una recepción.", "nombre": nombre}
