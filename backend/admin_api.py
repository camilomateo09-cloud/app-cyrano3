"""v3 · Administración: ingresos por persona y archivos del catálogo.

Todo lo de aquí cuelga de /api/admin/, así que el middleware de main.py ya exige
una sesión de administrador (P21). Los cambios quedan en la auditoría (P22).

- Ingresos por persona: cuántos ingresos registró cada usuario en un día, cuántos quedaron en
  cuarentena y la hora del último; el detalle de una persona, agrupado por recepción.
- Catálogo desde Excel: los archivos que usa la app (productos, proveedores, productos por
  proveedor y controles de calidad). Se descargan como Excel, se agregan filas al final y se
  suben completos: primero se revisan (errores y qué cambia) y al confirmar se guardan.
"""

from __future__ import annotations

import json
import unicodedata
from datetime import date
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import Response

from backend import archivos as arch
from backend.database import (base_persistente, carpeta_subidos, get_connection, ruta_insumo,
                              sincronizar_catalogo)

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


def _rango(desde: str | None, hasta: str | None) -> tuple[str, str]:
    """v3: Ingresos por persona va por rango de fechas (desde–hasta, ambos incluidos)."""
    d, h = _fecha(desde), _fecha(hasta or desde)
    if h < d:
        raise HTTPException(status_code=422, detail="La fecha «hasta» no puede ser anterior a «desde»")
    if (date.fromisoformat(h) - date.fromisoformat(d)).days > 366:
        raise HTTPException(status_code=422, detail="El rango es de máximo un año")
    return d, h


USUARIO_SQL = "COALESCE(NULLIF(i.usuario_nombre, ''), s.usuario_nombre, '')"


# ---------- Inicio ----------
@router.get("/inicio")
def admin_inicio() -> dict[str, Any]:
    conn = get_connection()
    try:
        productos = conn.execute("SELECT COUNT(DISTINCT codigo_cyrano) FROM productos").fetchone()[0]
        proveedores = conn.execute("SELECT COUNT(*) FROM proveedores").fetchone()[0]
        version = conn.execute("SELECT version FROM catalogo_version WHERE id = 1").fetchone()
    finally:
        conn.close()
    return {
        "fecha": _m().ahora_ec().date().isoformat(),
        "datos_guardados": base_persistente(),
        "productos": productos,
        "proveedores": proveedores,
        "catalogo_version": version["version"] if version else None,
    }


# ---------- Ingresos por persona ----------
@router.get("/personas")
def ingresos_por_persona(desde: str | None = Query(default=None), hasta: str | None = Query(default=None)) -> dict[str, Any]:
    desde, hasta = _rango(desde, hasta)
    conn = get_connection()
    try:
        filas = conn.execute(
            f"""
            SELECT {USUARIO_SQL} AS usuario,
                   SUM(CASE WHEN i.estado_registro = 'vigente' THEN 1 ELSE 0 END) AS ingresos,
                   SUM(CASE WHEN i.estado_registro = 'vigente' AND i.estado_qc = 'cuarentena' THEN 1 ELSE 0 END) AS cuarentena,
                   SUM(CASE WHEN i.estado_registro = 'vigente' AND i.estado_qc = 'rechazado' THEN 1 ELSE 0 END) AS rechazados,
                   SUM(CASE WHEN i.estado_registro = 'anulado' THEN 1 ELSE 0 END) AS anulados,
                   COUNT(DISTINCT CASE WHEN i.estado_registro = 'vigente' THEN substr(i.created_at, 1, 10) END) AS dias,
                   MAX(i.created_at) AS ultima
            FROM ingresos i
            LEFT JOIN sesiones s ON s.session_id = i.session_id
            WHERE substr(i.created_at, 1, 10) BETWEEN ? AND ?
            GROUP BY usuario
            ORDER BY ingresos DESC, usuario
            """,
            (desde, hasta),
        ).fetchall()
    finally:
        conn.close()
    personas = [dict(f) for f in filas if f["usuario"]]
    return {
        "desde": desde,
        "hasta": hasta,
        "ingresos": sum(p["ingresos"] for p in personas),
        "personas": personas,
    }


@router.get("/personas/{usuario}")
def ingresos_de_persona(usuario: str, desde: str | None = Query(default=None), hasta: str | None = Query(default=None)) -> dict[str, Any]:
    desde, hasta = _rango(desde, hasta)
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
            WHERE {USUARIO_SQL} = ? AND substr(i.created_at, 1, 10) BETWEEN ? AND ?
            ORDER BY COALESCE(r.hora_llegada, i.created_at), i.id
            """,
            (usuario, desde, hasta),
        ).fetchall()
    finally:
        conn.close()
    grupos: dict[Any, dict[str, Any]] = {}
    for f in filas:
        # Sin recepción (datos viejos): se agrupan por día para que no se mezclen fechas.
        clave = f["recepcion_id"] or f"sin-{f['created_at'][:10]}"
        if clave not in grupos:
            grupos[clave] = {
                "recepcion_id": f["recepcion_id"],
                "proveedor": f["proveedor"],
                "documento_tipo": f["documento_tipo"],
                "documento_numero": f["documento_numero"],
                "hora_llegada": f["hora_llegada"],
                "fecha": (f["hora_llegada"] or f["created_at"])[:10],
                "ingresos": [],
            }
        grupos[clave]["ingresos"].append({k: f[k] for k in f.keys() if k not in ("proveedor", "documento_tipo", "documento_numero", "hora_llegada")})
    vigentes = [f for f in filas if f["estado_registro"] == "vigente"]
    return {
        "usuario": usuario,
        "desde": desde,
        "hasta": hasta,
        "totales": {
            "ingresos": len(vigentes),
            "aprobados": sum(1 for f in vigentes if f["estado_qc"] == "aprobado"),
            "cuarentena": sum(1 for f in vigentes if f["estado_qc"] == "cuarentena"),
            "rechazados": sum(1 for f in vigentes if f["estado_qc"] == "rechazado"),
            "anulados": len(filas) - len(vigentes),
        },
        "recepciones": list(grupos.values()),
    }


# ---------- Catálogo desde Excel: archivos que usa la app ----------
def _info(clave: str) -> dict[str, Any]:
    if clave not in arch.ARCHIVOS:
        raise HTTPException(status_code=404, detail="Ese archivo no existe")
    return arch.ARCHIVOS[clave]


@router.get("/archivos")
def listar_archivos() -> dict[str, Any]:
    registro = arch.leer_registro(carpeta_subidos())
    salida = []
    for clave, info in arch.ARCHIVOS.items():
        ruta = ruta_insumo(info["archivo"])
        subido = registro.get(clave) if ruta.parent == carpeta_subidos() else None
        salida.append({
            "clave": clave, "archivo": info["archivo"], "titulo": info["titulo"], "descripcion": info["descripcion"],
            "filas": len(arch.leer_csv(ruta)), "subido": subido,
        })
    conn = get_connection()
    try:
        usuarios = conn.execute("SELECT COUNT(*) FROM usuarios").fetchone()[0]
    finally:
        conn.close()
    return {"archivos": salida, "usuarios": usuarios}


@router.get("/archivos/{clave}/excel")
def descargar_archivo(clave: str) -> Response:
    info = _info(clave)
    filas = arch.leer_csv(ruta_insumo(info["archivo"]))
    contenido = arch.generar_excel(clave, filas)
    nombre = f"cyrano_{clave}_{_m().ahora_ec().date().isoformat()}.xlsx"
    return Response(
        content=contenido,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{nombre}"'},
    )


@router.post("/archivos/{clave}")
async def subir_archivo(clave: str, request: Request, nombre: str = Query(default="archivo.xlsx", max_length=200),
                        aplicar: bool = Query(default=False)) -> dict[str, Any]:
    """Se sube el archivo completo (el cuerpo es el archivo tal cual). Con aplicar=false solo se
    revisa y se dice qué cambia; con aplicar=true, si no tiene errores, se guarda y se carga."""
    m = _m()
    info = _info(clave)
    contenido = await request.body()
    try:
        filas = arch.leer_subida(contenido, nombre, clave)
    except arch.ArchivoInvalido as error:
        raise HTTPException(status_code=422, detail=str(error))
    ruta_actual = ruta_insumo(info["archivo"])
    actuales = arch.leer_csv(ruta_actual)
    revision = arch.revisar(clave, filas, actuales)
    # Protección: si el archivo trae mucho menos de lo que hay, seguro está incompleto (p. ej. filtrado).
    if actuales and revision["quitados"]["cantidad"] > max(10, len(actuales) // 2):
        revision["errores"].insert(0, f"El archivo quitaría {revision['quitados']['cantidad']} de {len(actuales)} filas: parece incompleto "
                                      "(¿tenía un filtro puesto?). Descarga el Excel de nuevo y agrega lo nuevo al final")
    respuesta = {k: revision[k] for k in ("errores", "avisos", "nuevos", "cambiados", "quitados", "total")}
    respuesta["errores"] = respuesta["errores"][:40]
    respuesta["aplicado"] = False
    if not aplicar or revision["errores"]:
        return respuesta

    sesion = m.sesion_actual()
    carpeta = carpeta_subidos()
    destino = carpeta / info["archivo"]
    columnas = info["columnas"]
    arch.escribir_csv(destino, columnas, revision["filas"])
    ahora = m.ahora_iso()
    if clave == "productos":
        version = {
            "version": f"{ahora[:10].replace('-', '.')} (subido)",
            "fuente": nombre,
            "fecha": ahora[:10],
            "filas": len(revision["filas"]),
            "subido_por": sesion["usuario"],
        }
        (carpeta / "catalogo_version.json").write_text(json.dumps(version, ensure_ascii=False, indent=2), encoding="utf-8")
    conn = get_connection()
    try:
        cursor = conn.cursor()
        if clave in ("productos", "producto_proveedor"):
            resultado = sincronizar_catalogo(cursor)
            if resultado.get("resultado") == "rechazado":
                raise HTTPException(status_code=422, detail=resultado.get("mensaje", "No se pudo cargar el catálogo"))
        elif clave == "proveedores":
            _cargar_proveedores(cursor, revision["filas"])
        m.auditar(conn, "archivo", None, "subida_archivo", {
            "archivo": info["archivo"], "nombre": nombre, "filas": len(revision["filas"]),
            "nuevos": revision["nuevos"]["cantidad"], "cambiados": revision["cambiados"]["cantidad"], "quitados": revision["quitados"]["cantidad"],
        })
        conn.commit()
    finally:
        conn.close()
    arch.guardar_registro(carpeta, clave, {"fecha": ahora, "usuario": sesion["usuario"], "archivo": nombre, "filas": len(revision["filas"])})
    partes = []
    for clave_r, texto in (("nuevos", "nuevas"), ("cambiados", "cambiadas"), ("quitados", "quitadas")):
        if revision[clave_r]["cantidad"]:
            partes.append(f"{revision[clave_r]['cantidad']} {texto}")
    respuesta["aplicado"] = True
    respuesta["message"] = f"{info['titulo']} actualizado: {len(revision['filas'])} filas" + (f" ({', '.join(partes)})." if partes else " (sin cambios).")
    return respuesta


def _cargar_proveedores(cursor: Any, filas: list[dict[str, str]]) -> None:
    """La lista queda igual al archivo. Un proveedor que ya no está pero tiene recepciones se conserva
    (las recepciones guardan el nombre)."""
    nombres = []
    for f in filas:
        nombres.append(f["proveedor"])
        cursor.execute(
            "INSERT INTO proveedores (nombre, compras) VALUES (?, ?) ON CONFLICT(nombre) DO UPDATE SET compras = excluded.compras",
            (f["proveedor"], int(f.get("compras") or 0)),
        )
    marcas = ", ".join("?" for _ in nombres) or "NULL"
    cursor.execute(
        f"DELETE FROM proveedores WHERE nombre NOT IN ({marcas}) AND nombre NOT IN (SELECT DISTINCT proveedor FROM recepciones)",
        tuple(nombres),
    )
