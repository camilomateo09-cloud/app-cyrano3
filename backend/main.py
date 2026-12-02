import json
import re
import secrets
from contextvars import ContextVar
import unicodedata
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backend.catalogo import digito_valido
from backend.claves import HASH_RELLENO, INTENTOS_MAXIMOS, MINUTOS_BLOQUEO, verificar_pin
from backend.database import base_persistente, get_connection, huella_equipo, init_db
from backend.gs1 import gtins_equivalentes, leer_gs1
from backend.controles import controles_de, tabla as tabla_controles, validar_controles
from backend.printer import build_label_zpl, label_size, printer_info, send_zpl
from backend.reglas import producto_existente, validar_calidad, validar_cantidad, validar_caducidad, validar_lote

ROOT_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = ROOT_DIR / "frontend"

app = FastAPI(title="Cyrano Bodega", version="1.0.0")

# D17: horas con zona horaria explícita. Ecuador continental es UTC-5 todo el año
# (sin horario de verano); se usa un desfase fijo para no depender de tzdata en Vercel.
ZONA_EC = timezone(timedelta(hours=-5), "America/Guayaquil")


_CAMPOS = {
    "cantidad_ingresada": "la cantidad", "producto_id": "el producto", "lote": "el lote",
    "fecha_caducidad": "la fecha de caducidad", "estado_qc": "el estado de calidad",
    "temperatura_recepcion": "la temperatura de recepción", "recepcion_id": "la recepción",
}


@app.exception_handler(RequestValidationError)
async def _validacion_legible(_request: Any, exc: RequestValidationError) -> JSONResponse:
    """T04: «dos» en la cantidad daba un error técnico en inglés; ahora un texto claro."""
    errores = exc.errors()
    campo = next((str(p) for p in (errores[0].get("loc") or [])[::-1] if isinstance(p, str)), "") if errores else ""
    nombre = _CAMPOS.get(campo, campo or "un dato")
    return JSONResponse(status_code=422, content={"detail": f"Revisa {nombre}: el valor enviado no es válido"})


def ahora_ec() -> datetime:
    return datetime.now(ZONA_EC).replace(microsecond=0)


def hora_del_equipo(valor: str | None, *, no_antes_de: str | None = None, que: str = "La hora") -> datetime | None:
    """P15: valida una hora que viene del equipo (registro sin conexión).

    Debe traer zona horaria, no puede ser futura (se toleran 2 min de diferencia de reloj),
    no puede tener más de 24 h (la sesión dura 12 h) y no puede ser anterior a `no_antes_de`.
    """
    if not valor:
        return None
    try:
        hora = datetime.fromisoformat(str(valor).replace("Z", "+00:00"))
    except ValueError:
        raise HTTPException(status_code=422, detail=f"{que} enviada por el equipo no es válida.")
    if hora.tzinfo is None:
        raise HTTPException(status_code=422, detail=f"{que} enviada por el equipo no trae zona horaria.")
    hora = hora.astimezone(ZONA_EC).replace(microsecond=0)
    ahora = ahora_ec()
    if hora > ahora + timedelta(minutes=2):
        raise HTTPException(status_code=422, detail=f"{que} enviada por el equipo es futura: revisa la hora del EDA52.")
    if hora < ahora - timedelta(hours=24):
        raise HTTPException(status_code=422, detail=f"{que} enviada por el equipo tiene más de 24 horas.")
    if no_antes_de and hora < datetime.fromisoformat(no_antes_de):
        raise HTTPException(status_code=422, detail=f"{que} no puede ser anterior a la hora de recepción.")
    return hora


def ahora_iso() -> str:
    """Fecha y hora de Ecuador con zona, p. ej. 2026-11-10T20:15:00-05:00."""
    return ahora_ec().isoformat()


# ---------- P21 · Acceso: sesión obligatoria y roles ----------
# D20 / T17–T18: antes se podía borrar un ingreso o ver el resumen de administración
# sin haber entrado. Ahora toda ruta /api/ (salvo entrar y el estado del servidor) exige
# una sesión válida en la cabecera X-Session-Id; /api/admin/ exige rol de administrador.
# D16 / T13: el usuario de cada registro sale de esa sesión, nunca del formulario.
SESION_HORAS = 12
RUTAS_PUBLICAS = {"/api/login", "/api/health"}
_sesion_ctx: ContextVar[dict[str, Any] | None] = ContextVar("sesion", default=None)


def _cargar_sesion(session_id: str) -> dict[str, Any] | None:
    conn = get_connection()
    try:
        row = conn.execute(
            """
            SELECT s.session_id, s.usuario_nombre, s.created_at, COALESCE(u.rol, 'operador') AS rol
            FROM sesiones s LEFT JOIN usuarios u ON u.nombre = s.usuario_nombre
            WHERE s.session_id = ?
            """,
            (session_id,),
        ).fetchone()
    finally:
        conn.close()
    if row is None:
        return None
    try:
        creada = datetime.fromisoformat(str(row["created_at"]))
    except ValueError:
        return None
    if creada.tzinfo is None:
        creada = creada.replace(tzinfo=ZONA_EC)
    if ahora_ec() - creada > timedelta(hours=SESION_HORAS):
        return None
    return {"session_id": row["session_id"], "usuario": row["usuario_nombre"], "rol": row["rol"]}


@app.middleware("http")
async def exigir_sesion(request: Request, call_next: Any) -> Any:
    path = request.url.path
    if path.startswith("/api/") and path not in RUTAS_PUBLICAS:
        session_id = request.headers.get("x-session-id", "").strip()
        sesion = _cargar_sesion(session_id) if session_id else None
        if sesion is None:
            return JSONResponse(status_code=401, content={"detail": "La sesión no es válida o venció. Vuelve a entrar con tu clave."})
        if path.startswith("/api/admin/") and sesion["rol"] != "administrador":
            return JSONResponse(status_code=403, content={"detail": "Solo un administrador puede ver esto."})
        token = _sesion_ctx.set(sesion)
        try:
            return await call_next(request)
        finally:
            _sesion_ctx.reset(token)
    return await call_next(request)


def sesion_actual() -> dict[str, Any]:
    sesion = _sesion_ctx.get()
    if sesion is None:
        raise HTTPException(status_code=401, detail="La sesión no es válida o venció. Vuelve a entrar con tu clave.")
    return sesion


# ---------- P22 · Auditoría ----------
def auditar(conn: Any, entidad: str, entidad_id: int | None, accion: str, detalle: dict[str, Any] | None = None) -> None:
    """Deja rastro de quién hizo qué y cuándo (D18). Se escribe en la misma transacción."""
    sesion = _sesion_ctx.get()
    conn.execute(
        "INSERT INTO auditoria (fecha, usuario, entidad, entidad_id, accion, detalle) VALUES (?, ?, ?, ?, ?, ?)",
        (ahora_iso(), sesion["usuario"] if sesion else "sistema", entidad, entidad_id, accion,
         json.dumps(detalle or {}, ensure_ascii=False)),
    )


class LoginPayload(BaseModel):
    # P24: usuario + PIN. Se limita el largo para no gastar tiempo de hash en textos enormes.
    usuario: str = Field(min_length=1, max_length=60)
    clave: str = Field(min_length=1, max_length=64)
    session_id: str | None = None


# Estados válidos del control de calidad y el único que permite confirmar el lote.
ESTADOS_QC = {"aprobado", "rechazado", "cuarentena"}
ESTADO_QC_CONFIRMABLE = "aprobado"


class EntryPayload(BaseModel):
    producto_id: int
    cantidad_ingresada: float
    lote: str
    fecha_caducidad: str
    # --- Control de calidad (QC), ligado al lote ---
    estado_qc: str
    responsable_qc: str | None = None
    observaciones_qc: str | None = None
    motivo_qc: str | None = Field(default=None, max_length=300)  # P16: obligatorio si no es aprobado
    empaque_ok: bool = False
    sin_humedad: bool = False
    temperatura_ok: bool = False
    aspecto_olor_ok: bool = False
    documentacion_proveedor_ok: bool = False
    temperatura_recepcion: float | None = None
    session_id: str | None = None
    usuario_nombre: str | None = None
    recepcion_id: int | None = None  # P02: cada ingreso cuelga de una recepción abierta
    linea_id: str | None = None      # P20: id único de la línea creado en la tablet (evita duplicar reenvíos)
    registrado_at: str | None = None  # P15: hora del equipo si se confirmó sin conexión


class BulkEntryPayload(BaseModel):
    entries: list[EntryPayload]
    # P06: ids de los pendientes que se confirman; se borran en la misma transacción.
    pending_ids: list[str] = []


class PendingPayload(BaseModel):
    session_id: str | None = None  # ya no se usa: la sesión viene en la cabecera
    datos: dict[str, Any]


class RecepcionPayload(BaseModel):
    session_id: str | None = None  # ya no se usa: la sesión viene en la cabecera
    proveedor: str
    documento_tipo: str = "reporte"  # v3: el documento de la recepción es siempre el reporte
    documento_numero: str
    hora_llegada: str | None = None  # "HH:MM" de hoy (hora de recepción); si no viene, la hora actual
    # P15: abierta sin conexión → hora completa del equipo (ISO con zona) y marca.
    hora_llegada_iso: str | None = None
    sin_conexion: bool = False


class MarcaHoraPayload(BaseModel):
    """P15: cierre de la recepción. Sin conexión, el equipo manda la hora en que pasó."""
    session_id: str | None = None
    ocurrio_at: str | None = None
    sin_conexion: bool = False


class AnularPayload(BaseModel):
    motivo: str
    session_id: str | None = None


class ResolverCuarentenaPayload(BaseModel):
    # P16: liberar (pasa a aprobado) o rechazar un lote que quedó en cuarentena.
    estado: str
    motivo: str = Field(max_length=300)
    session_id: str | None = None


class SesionPayload(BaseModel):
    session_id: str | None = None  # ya no se usa: la sesión viene en la cabecera


class PrintLabelPayload(BaseModel):
    entry_id: int
    # P13: una etiqueta por bulto; tope de 50 por vez para no vaciar el rollo por error.
    cantidad: int = Field(default=1, ge=1, le=50)
    test_mode: bool = False  # True: devuelve el ZPL sin enviarlo (solo administrador)


def validar_qc(payload: EntryPayload) -> str:
    """Valida el estado de calidad (obligatorio).

    P16: antes solo se podía confirmar un lote APROBADO y los demás había que quitarlos de
    la lista (se perdía el registro). Ahora cuarentena y rechazado también se registran,
    con motivo obligatorio, y no pasan a inventario.
    """
    estado = (payload.estado_qc or "").strip().lower()
    if estado not in ESTADOS_QC:
        raise HTTPException(status_code=422, detail="El estado de control de calidad es obligatorio")
    if estado != ESTADO_QC_CONFIRMABLE and len((payload.motivo_qc or "").strip()) < 3:
        que = "de la cuarentena" if estado == "cuarentena" else "del rechazo"
        raise HTTPException(status_code=422, detail=f"Lote {payload.lote or ''}: falta el motivo {que}.")
    return estado


def convertir_cantidad(cantidad: float, product: Any) -> float:
    """P05 / R1: cantidad en unidad de planta = cantidad × unidades por empaque × factor.

    Antes se multiplicaba solo cantidad × factor y se ignoraba la cantidad por caja o
    paquete: 1 caja de aceite desmoldante (6 × 3,785 L) quedaba en 3,785 L en vez de 22,71 L.
    """
    por_empaque = product["cantidad_por_caja"] or 1
    if por_empaque <= 0:
        por_empaque = 1
    return round(cantidad * por_empaque * product["factor_conversion"], 3)


# INSERT único de ingresos (incluye lote/caducidad y todo el bloque de QC),
# compartido por el alta individual y el ingreso masivo para evitar duplicar columnas.
_INSERT_INGRESO_SQL = """
    INSERT INTO ingresos (
        producto_id, nombre_producto, codigo_cyrano, cantidad_ingresada, unidad_llega,
        cantidad_convertida, unidad_planta, codigo_barra, lote, fecha_caducidad,
        estado_qc, responsable_qc, observaciones_qc, empaque_ok, sin_humedad,
        temperatura_ok, aspecto_olor_ok, documentacion_proveedor_ok, temperatura_recepcion,
        created_at, session_id, usuario_nombre, recepcion_id, motivo_qc, linea_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
"""


def _insert_ingreso_params(
    product: Any,
    payload: EntryPayload,
    cantidad_convertida: float,
    estado_qc: str,
    lote: str,
    fecha_caducidad: str,
    usuario_nombre: str,
) -> tuple[Any, ...]:
    return (
        product["id"],
        product["nombre_producto"],
        product["codigo_cyrano"],
        payload.cantidad_ingresada,
        product["unidad_llega"],
        cantidad_convertida,
        product["unidad_planta"],
        product["codigo_barra"],
        lote,
        fecha_caducidad,
        estado_qc,
        (payload.responsable_qc or "").strip(),
        (payload.observaciones_qc or "").strip(),
        int(payload.empaque_ok),
        int(payload.sin_humedad),
        int(payload.temperatura_ok),
        int(payload.aspecto_olor_ok),
        int(payload.documentacion_proveedor_ok),
        payload.temperatura_recepcion,
        ahora_iso(),
        payload.session_id or "",
        usuario_nombre,
        payload.recepcion_id,
        (payload.motivo_qc or "").strip() if estado_qc != ESTADO_QC_CONFIRMABLE else None,
    )


# ---------- P02 · Recepción como unidad ----------

def _recepcion_abierta(conn: Any, recepcion_id: int | None) -> Any:
    """El ingreso debe colgar de una recepción abierta (regla Ingreso.recepcion_id)."""
    if not recepcion_id:
        raise HTTPException(status_code=422, detail="Abre una recepción (proveedor y documento) antes de registrar productos")
    rec = conn.execute("SELECT * FROM recepciones WHERE id = ?", (recepcion_id,)).fetchone()
    if rec is None:
        raise HTTPException(status_code=422, detail="La recepción no existe")
    if rec["estado"] != "abierta":
        raise HTTPException(status_code=422, detail="La recepción ya está cerrada; abre una nueva")
    return rec


def _recepcion_dict(conn: Any, rec: Any) -> dict[str, Any]:
    data = dict(rec)
    data["ingresos_confirmados"] = conn.execute(
        "SELECT COUNT(*) FROM ingresos WHERE recepcion_id = ? AND estado_registro = 'vigente'", (rec["id"],)
    ).fetchone()[0]
    return data


@app.on_event("startup")
def startup_event() -> None:
    init_db()


@app.get("/api/health")
def health() -> dict[str, Any]:
    # P21: ya no se muestra la ruta de la base. v3: sí se dice si los datos quedan guardados.
    return {"status": "ok", "datos_guardados": base_persistente()}


MENSAJE_LOGIN_FALLIDO = "Usuario o PIN incorrecto."


def _registrar_evento_usuario(conn: Any, usuario: str, usuario_id: int | None, accion: str, detalle: dict[str, Any]) -> None:
    conn.execute(
        "INSERT INTO auditoria (fecha, usuario, entidad, entidad_id, accion, detalle) VALUES (?, ?, 'usuario', ?, ?, ?)",
        (ahora_iso(), usuario, usuario_id, accion, json.dumps(detalle, ensure_ascii=False)),
    )


@app.post("/api/login")
def login(payload: LoginPayload) -> dict[str, Any]:
    """P24 / D21: usuario + PIN comparado contra su hash; bloqueo temporal tras
    INTENTOS_MAXIMOS fallos seguidos. El mensaje no dice si falló el usuario o el PIN.
    """
    conn = get_connection()
    try:
        user = conn.execute(
            "SELECT id, nombre, clave, rol, intentos_fallidos, bloqueado_hasta FROM usuarios "
            "WHERE lower(trim(nombre)) = lower(trim(?))",
            (payload.usuario,),
        ).fetchone()
        if not user:
            verificar_pin(payload.clave, HASH_RELLENO)  # misma demora que con un usuario real
            raise HTTPException(status_code=401, detail=MENSAJE_LOGIN_FALLIDO)

        ahora = ahora_ec()
        if user["bloqueado_hasta"]:
            hasta = datetime.fromisoformat(user["bloqueado_hasta"])
            if hasta > ahora:
                minutos = max(1, -(-int((hasta - ahora).total_seconds()) // 60))
                raise HTTPException(
                    status_code=429,
                    detail=f"Usuario bloqueado por varios intentos fallidos. Espera {minutos} min y vuelve a intentar.",
                )

        if not verificar_pin(payload.clave, user["clave"]):
            intentos = int(user["intentos_fallidos"] or 0) + 1
            if intentos >= INTENTOS_MAXIMOS:
                hasta = (ahora + timedelta(minutes=MINUTOS_BLOQUEO)).isoformat(timespec="seconds")
                conn.execute("UPDATE usuarios SET intentos_fallidos = 0, bloqueado_hasta = ? WHERE id = ?", (hasta, user["id"]))
                _registrar_evento_usuario(conn, str(user["nombre"]), user["id"], "bloqueo_por_intentos",
                                          {"intentos": intentos, "bloqueado_hasta": hasta})
                conn.commit()
                raise HTTPException(
                    status_code=429,
                    detail=f"Usuario bloqueado por {INTENTOS_MAXIMOS} intentos fallidos. Espera {MINUTOS_BLOQUEO} min y vuelve a intentar.",
                )
            conn.execute("UPDATE usuarios SET intentos_fallidos = ? WHERE id = ?", (intentos, user["id"]))
            conn.commit()
            quedan = INTENTOS_MAXIMOS - intentos
            aviso = f" Te queda {quedan} intento antes del bloqueo." if quedan == 1 else (
                f" Te quedan {quedan} intentos antes del bloqueo." if quedan <= 3 else "")
            raise HTTPException(status_code=401, detail=MENSAJE_LOGIN_FALLIDO + aviso)

        conn.execute("UPDATE usuarios SET intentos_fallidos = 0, bloqueado_hasta = NULL WHERE id = ?", (user["id"],))
        conn.commit()
    finally:
        conn.close()

    # P21: el identificador de sesión lo crea el servidor (aleatorio, no adivinable);
    # antes lo inventaba la tablet. El rol sale de la base, no del nombre.
    rol = user["rol"] if "rol" in user.keys() and user["rol"] else "operador"
    session_id = secrets.token_urlsafe(32)
    conn = get_connection()
    try:
        conn.execute(
            "INSERT INTO sesiones (session_id, usuario_nombre, created_at) VALUES (?, ?, ?)",
            (session_id, str(user["nombre"]), ahora_iso()),
        )
        conn.commit()
    finally:
        conn.close()

    return {
        "id": user["id"],
        "nombre": user["nombre"],
        "fecha": ahora_ec().strftime("%d/%m/%Y"),
        "rol": rol,
        "is_admin": rol == "administrador",
        "session_id": session_id,
    }


@app.post("/api/logout")
def logout() -> dict[str, Any]:
    sesion = sesion_actual()
    conn = get_connection()
    try:
        conn.execute("DELETE FROM sesiones WHERE session_id = ?", (sesion["session_id"],))
        conn.commit()
    finally:
        conn.close()
    return {"message": "Sesión cerrada"}


@app.get("/api/admin/summary")
def admin_summary(usuario: str | None = Query(default=None)) -> dict[str, Any]:
    conn = get_connection()
    try:
        users_count = conn.execute("SELECT COUNT(*) FROM usuarios").fetchone()[0]
        products_count = conn.execute("SELECT COUNT(*) FROM productos").fetchone()[0]
        entries_count = conn.execute("SELECT COUNT(*) FROM ingresos").fetchone()[0]
        users_from_db = [row[0] for row in conn.execute("SELECT nombre FROM usuarios ORDER BY nombre").fetchall()]
        user_names_from_entries = [
            row[0]
            for row in conn.execute("SELECT DISTINCT usuario_nombre FROM ingresos WHERE usuario_nombre IS NOT NULL AND usuario_nombre != '' ORDER BY usuario_nombre").fetchall()
        ]
        user_names_from_sessions = [
            row[0]
            for row in conn.execute("SELECT DISTINCT usuario_nombre FROM sesiones ORDER BY usuario_nombre").fetchall()
        ]
        users = sorted(set(users_from_db + user_names_from_entries + user_names_from_sessions))

        base_query = """
            SELECT i.nombre_producto, i.codigo_cyrano, i.cantidad_ingresada, i.unidad_llega,
                   i.cantidad_convertida, i.unidad_planta, i.codigo_barra, i.created_at,
                   i.lote, i.fecha_caducidad, i.estado_qc, i.responsable_qc,
                   i.usuario_nombre, i.estado_registro, i.anulado_motivo,
                   COALESCE(NULLIF(i.usuario_nombre, ''), s.usuario_nombre, 'desconocido') AS usuario,
                   COALESCE(NULLIF(i.usuario_nombre, ''), s.usuario_nombre, '') AS usuario_resuelto
            FROM ingresos i
            LEFT JOIN sesiones s ON s.session_id = i.session_id
        """
        params: tuple[Any, ...] = ()
        if usuario:
            filter_clause = " WHERE COALESCE(NULLIF(i.usuario_nombre, ''), s.usuario_nombre, '') = ?"
            params = (usuario,)
        else:
            filter_clause = ""

        recent_entries = conn.execute(base_query + filter_clause + " ORDER BY i.id DESC LIMIT 10", params).fetchall()
        filtered_entries = conn.execute(base_query + filter_clause + " ORDER BY i.id DESC", params).fetchall()
    finally:
        conn.close()

    return {
        "totales": {
            "usuarios": users_count,
            "productos": products_count,
            "ingresos": entries_count,
        },
        "usuarios": users,
        "datos_guardados": base_persistente(),
        "filtro_actual": usuario or "todos",
        "ultimos_ingresos": [dict(row) for row in recent_entries],
        "ingresos_filtrados": [dict(row) for row in filtered_entries],
    }


@app.post("/api/admin/reload")
def admin_reload() -> dict[str, Any]:
    """P25 / T22: vuelve a leer los CSV. El catálogo se aplica o se dice por qué no."""
    resultado = init_db()
    if resultado.get("resultado") == "sin cambios":
        conn = get_connection()
        try:
            fila = conn.execute("SELECT version, filas FROM catalogo_version WHERE id = 1").fetchone()
        finally:
            conn.close()
        mensaje = f"El catálogo no cambió: sigue la versión {fila['version']} ({fila['filas']} productos)." if fila else "El catálogo no cambió."
        return {"resultado": "sin cambios", "message": mensaje}
    return {"resultado": resultado.get("resultado"), "message": resultado.get("mensaje", ""), "errores": resultado.get("errores", [])[:50]}


@app.get("/api/admin/catalogo")
def admin_catalogo() -> dict[str, Any]:
    """P25: versión del catálogo cargado, avisos de calidad y últimas cargas."""
    conn = get_connection()
    try:
        fila = conn.execute("SELECT * FROM catalogo_version WHERE id = 1").fetchone()
        cargas = conn.execute("SELECT fecha, version, resultado, filas, mensaje FROM catalogo_cargas ORDER BY id DESC LIMIT 5").fetchall()
    finally:
        conn.close()
    if not fila:
        return {"version": None, "avisos": {}, "cargas": []}
    datos = dict(fila)
    # Si la última recarga se rechazó, se avisa aparte (el catálogo en uso sigue siendo el anterior).
    datos["ultimo_rechazo"] = fila["mensaje"] if fila["huella_rechazada"] else None
    datos.pop("huella", None)
    datos.pop("huella_rechazada", None)
    datos["avisos"] = json.loads(datos.get("avisos") or "{}")
    datos["cargas"] = [dict(c) for c in cargas]
    conn = get_connection()
    try:
        datos["codigos_total"] = conn.execute("SELECT COUNT(DISTINCT codigo_cyrano) FROM productos").fetchone()[0]
        datos["codigos_con_proveedor"] = conn.execute(
            "SELECT COUNT(DISTINCT codigo_cyrano) FROM productos WHERE codigo_cyrano IN (SELECT codigo FROM producto_proveedor)"
        ).fetchone()[0]
        # v3: productos agregados desde Administración (se conservan al recargar el Excel).
        datos["productos_app"] = conn.execute("SELECT COUNT(DISTINCT codigo_cyrano) FROM productos WHERE origen = 'app'").fetchone()[0]
    finally:
        conn.close()
    return datos


@app.get("/api/providers")
def get_providers() -> list[str]:
    conn = get_connection()
    try:
        rows = conn.execute("SELECT DISTINCT proveedor FROM productos ORDER BY proveedor").fetchall()
    finally:
        conn.close()
    return [row["proveedor"] for row in rows]


def _normalizar(texto: Any) -> str:
    """Minusculas y sin acentos, para comparar de forma insensible a mayusculas/acentos."""
    if texto is None:
        return ""
    base = unicodedata.normalize("NFKD", str(texto))
    sin_acentos = "".join(c for c in base if not unicodedata.combining(c))
    return sin_acentos.casefold().strip()


# ---------- P10 · Proveedor por artículo ----------

def _normalizar_nombre(nombre: str | None) -> str:
    return " ".join((nombre or "").upper().split())


def _proveedor_recepcion_abierta(conn: Any) -> str | None:
    """Proveedor de la recepción abierta del usuario de la sesión (o None)."""
    try:
        usuario = sesion_actual()["usuario"]
    except HTTPException:
        return None
    rec = conn.execute(
        "SELECT proveedor FROM recepciones WHERE usuario_nombre = ? AND estado = 'abierta' ORDER BY id DESC LIMIT 1", (usuario,)
    ).fetchone()
    return rec["proveedor"] if rec else None


def _marcar_proveedor(conn: Any, productos: list[dict[str, Any]], proveedor: str | None) -> None:
    """Agrega a cada producto quién lo trae (hasta 3, por número de entradas) y si lo trae
    el proveedor de la recepción abierta: True, False, o None si no hay datos de ese producto."""
    codigos = sorted({p["codigo_cyrano"] for p in productos})
    trae: dict[str, list[str]] = {}
    if codigos:
        marcas = ", ".join("?" for _ in codigos)
        for fila in conn.execute(
            f"SELECT codigo, proveedor FROM producto_proveedor WHERE codigo IN ({marcas}) ORDER BY entradas DESC, ultima_entrada DESC",
            tuple(codigos),
        ).fetchall():
            trae.setdefault(fila["codigo"], []).append(fila["proveedor"])
    objetivo = _normalizar_nombre(proveedor)
    for p in productos:
        lista = trae.get(p["codigo_cyrano"], [])
        p["proveedores"] = lista[:3]
        p["del_proveedor"] = (objetivo in {_normalizar_nombre(x) for x in lista}) if (lista and objetivo) else None


@app.get("/api/calidad/controles")
def controles_calidad() -> dict[str, Any]:
    """v3: qué controles de calidad lleva cada familia de productos (tabla controles_calidad.csv).
    La app la guarda en el equipo para mostrar solo lo que aplica, también sin conexión."""
    return tabla_controles()


@app.get("/api/calidad/controles/{codigo}")
def controles_producto(codigo: str) -> dict[str, Any]:
    return controles_de(codigo)


@app.get("/api/catalogo/equipo")
def catalogo_para_equipo(huella: str | None = Query(default=None)) -> dict[str, Any]:
    """P15: el catálogo completo para guardarlo en el EDA52 y buscar sin conexión.

    Si el equipo ya tiene la misma versión (huella), no se manda de nuevo.
    """
    conn = get_connection()
    try:
        version = conn.execute("SELECT version, huella FROM catalogo_version WHERE id = 1").fetchone()
        huella_actual = huella_equipo(conn)  # v3: incluye los productos agregados en Administración
        if version and huella and huella == huella_actual:
            return {"sin_cambios": True, "huella": huella_actual, "version": version["version"]}
        columnas = ("id", "codigo_cyrano", "nombre_producto", "codigo_barra", "proveedor", "unidad_llega", "cantidad_asociada",
                    "unidad_planta", "factor_conversion", "cantidad_por_caja", "codigo_sap")
        productos = [dict(r) for r in conn.execute(f"SELECT {', '.join(columnas)} FROM productos ORDER BY id").fetchall()]
        trae: dict[str, list[str]] = {}
        for fila in conn.execute("SELECT codigo, proveedor FROM producto_proveedor ORDER BY codigo, entradas DESC, ultima_entrada DESC").fetchall():
            lista = trae.setdefault(fila["codigo"], [])
            if len(lista) < 3:
                lista.append(fila["proveedor"])
        codigos = {p["codigo_cyrano"] for p in productos}
        return {
            "sin_cambios": False,
            "huella": huella_actual,
            "version": version["version"] if version else "",
            "productos": productos,
            "proveedores": {c: v for c, v in trae.items() if c in codigos},
        }
    finally:
        conn.close()


@app.get("/api/search")
def search_all(q: str = Query(default="")) -> dict[str, Any]:
    """Busqueda unificada para autocompletado: productos (por codigo o nombre) y proveedores.

    Coincidencia parcial e insensible a mayusculas/acentos. El dataset es pequeno,
    asi que filtramos en Python para poder normalizar acentos de forma confiable.
    """
    termino = _normalizar(q)
    conn = get_connection()
    try:
        productos = conn.execute("SELECT * FROM productos ORDER BY nombre_producto").fetchall()
        proveedores = [
            row[0]
            for row in conn.execute("SELECT DISTINCT proveedor FROM productos ORDER BY proveedor").fetchall()
        ]
    finally:
        conn.close()

    resultados: list[dict[str, Any]] = []
    if not termino:
        return {"resultados": resultados}

    # Productos: coincidencia por codigo_cyrano o por nombre.
    for producto in productos:
        if termino in _normalizar(producto["codigo_cyrano"]) or termino in _normalizar(producto["nombre_producto"]):
            item = dict(producto)
            item["type"] = "producto"
            resultados.append(item)
    # P10: primero los que trae el proveedor de la recepción abierta.
    conn = get_connection()
    try:
        _marcar_proveedor(conn, resultados, _proveedor_recepcion_abierta(conn))
    finally:
        conn.close()
    resultados.sort(key=lambda item: 0 if item.get("del_proveedor") else 1)

    # Proveedores: coincidencia por nombre.
    for proveedor in proveedores:
        if termino in _normalizar(proveedor):
            resultados.append({"type": "proveedor", "proveedor": proveedor})

    return {"resultados": resultados[:25]}


@app.get("/api/products/search")
def search_products(
    barcode: str | None = Query(default=None),
    code: str | None = Query(default=None),
    provider: str | None = Query(default=None),
) -> list[dict[str, Any]]:
    conn = get_connection()
    try:
        if barcode:
            rows = conn.execute(
                "SELECT * FROM productos WHERE codigo_barra = ?",
                (barcode,),
            ).fetchall()
        elif code:
            rows = conn.execute(
                "SELECT * FROM productos WHERE codigo_cyrano = ?",
                (code,),
            ).fetchall()
        elif provider:
            rows = conn.execute(
                "SELECT * FROM productos WHERE proveedor = ? ORDER BY nombre_producto",
                (provider,),
            ).fetchall()
        else:
            rows = conn.execute("SELECT * FROM productos ORDER BY nombre_producto").fetchall()
    finally:
        conn.close()

    return [dict(row) for row in rows]


@app.get("/api/products/scan")
def scan_product(code: str = Query(..., min_length=1, max_length=120)) -> dict[str, Any]:
    """P09: busca el producto de un código escaneado y, si es GS1-128, devuelve lote y caducidad.

    Primero busca el código tal cual. Si no está y es GS1-128, busca por el GTIN de la caja
    (R3: antes la misma caja con otro lote salía «no encontrado»).
    """
    codigo = code.strip()
    gs1 = leer_gs1(codigo)
    conn = get_connection()
    try:
        rows = conn.execute("SELECT * FROM productos WHERE codigo_barra = ?", (codigo,)).fetchall()
        if not rows and gs1:
            opciones = gtins_equivalentes(gs1["gtin"])
            marcas = ", ".join("?" for _ in opciones)
            rows = conn.execute(
                f"SELECT * FROM productos WHERE codigo_barra IN ({marcas}) "
                "OR codigo_barra LIKE ? OR codigo_barra LIKE ? ORDER BY id",
                (*opciones, f"01{gs1['gtin']}%", f"02{gs1['gtin']}%"),
            ).fetchall()
    finally:
        conn.close()
    # La misma presentación puede estar dos veces (con el GTIN solo y con un código GS1 completo).
    vistos, productos = set(), []
    for row in rows:
        clave = (row["codigo_cyrano"], row["unidad_llega"], row["cantidad_por_caja"], row["factor_conversion"])
        if clave not in vistos:
            vistos.add(clave)
            productos.append(dict(row))
    # P10: quién trae cada producto y si lo trae el proveedor de la recepción abierta.
    conn = get_connection()
    try:
        proveedor_rec = _proveedor_recepcion_abierta(conn)
        _marcar_proveedor(conn, productos, proveedor_rec)
    finally:
        conn.close()
    datos = None
    if gs1 and (gs1["lote"] or gs1["caducidad"]):
        datos = {k: gs1[k] for k in ("gtin", "lote", "caducidad", "caducidad_fuente")}
    # P25: si no se encontró, decir si el código leído tiene el dígito GS1 mal (mala lectura).
    return {"productos": productos, "gs1": datos, "digito_valido": digito_valido(codigo), "proveedor_recepcion": proveedor_rec}


def _guardar_ingreso(conn: Any, item: EntryPayload) -> int | None:
    """P20: valida un ingreso con el diccionario de datos y lo guarda.

    Devuelve el id nuevo, o None si la misma línea (linea_id) ya estaba guardada:
    así un doble toque en «Confirmar» no duplica (T16), pero dos líneas iguales y
    legítimas con distinto linea_id sí se guardan las dos (T15, D11).
    """
    product = producto_existente(conn, item.producto_id)                      # D5, T12
    cantidad = validar_cantidad(item.cantidad_ingresada, product["unidad_llega"])  # D1, T01–T03
    lote = validar_lote(item.lote)                                             # D3, T08–T09
    fecha_caducidad = validar_caducidad(item.fecha_caducidad, ahora_ec().date())  # D2, T05–T07
    estado_qc = validar_qc(item)                                               # estado obligatorio; solo aprobado (P16)
    calidad = validar_calidad(item)                                            # D4, D7; T10–T11
    try:                                                                       # v3: controles según la familia
        validar_controles(item, product["codigo_cyrano"], estado_qc)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error))
    _recepcion_abierta(conn, item.recepcion_id)

    linea_id = (item.linea_id or "").strip() or None
    if linea_id and conn.execute("SELECT 1 FROM ingresos WHERE linea_id = ?", (linea_id,)).fetchone():
        return None

    # P21 / D16 / T13: el usuario y la sesión salen de la sesión, no del formulario.
    sesion = sesion_actual()
    usuario_nombre = sesion["usuario"]
    if not calidad["responsable_qc"]:
        calidad["responsable_qc"] = usuario_nombre  # FH 17: por defecto, quien registra

    limpio = item.model_copy(update={"cantidad_ingresada": cantidad, "session_id": sesion["session_id"], **calidad})
    cantidad_convertida = convertir_cantidad(cantidad, product)
    rec = conn.execute("SELECT hora_llegada FROM recepciones WHERE id = ?", (item.recepcion_id,)).fetchone() if item.recepcion_id else None
    registrado = hora_del_equipo(item.registrado_at, no_antes_de=rec["hora_llegada"] if rec else None, que="La hora del registro")
    cur = conn.execute(
        _INSERT_INGRESO_SQL,
        _insert_ingreso_params(product, limpio, cantidad_convertida, estado_qc, lote, fecha_caducidad, usuario_nombre) + (linea_id,),
    )
    if registrado:  # P15: confirmado sin conexión → vale la hora del equipo
        conn.execute("UPDATE ingresos SET created_at = ?, sin_conexion = 1 WHERE id = ?", (registrado.isoformat(), cur.lastrowid))
    auditar(conn, "ingreso", cur.lastrowid, "alta", {
        "producto": product["codigo_cyrano"], "cantidad": cantidad, "unidad": product["unidad_llega"],
        "lote": lote, "caducidad": fecha_caducidad, "calidad": estado_qc, "recepcion_id": item.recepcion_id,
        "motivo_calidad": (item.motivo_qc or "").strip() if estado_qc != ESTADO_QC_CONFIRMABLE else None,
        **({"sin_conexion": True, "registrado_en_equipo": registrado.isoformat(), "recibido_en_servidor": ahora_iso()} if registrado else {}),
    })
    return cur.lastrowid


@app.post("/api/entries")
def create_entry(payload: EntryPayload) -> dict[str, Any]:
    conn = get_connection()
    try:
        entry_id = _guardar_ingreso(conn, payload)
        conn.commit()
    finally:
        conn.close()
    if entry_id is None:
        return {"id": None, "message": "Esta línea ya estaba guardada"}
    return {"id": entry_id, "message": "Ingreso guardado"}


@app.post("/api/entries/bulk")
def create_bulk_entries(payload: BulkEntryPayload) -> dict[str, Any]:
    if not payload.entries:
        raise HTTPException(status_code=422, detail="No hay ingresos para confirmar")
    conn = get_connection()
    guardados = repetidos = 0
    try:
        for n, item in enumerate(payload.entries, start=1):
            try:
                nuevo = _guardar_ingreso(conn, item)
            except HTTPException as error:
                # Se dice qué línea falló; no se guarda ninguna (la transacción no se confirma).
                producto = conn.execute("SELECT codigo_cyrano FROM productos WHERE id = ?", (item.producto_id,)).fetchone()
                codigo = producto["codigo_cyrano"] if producto else item.producto_id
                raise HTTPException(
                    status_code=error.status_code,
                    detail=f"Línea {n} ({codigo} · lote {(item.lote or '').strip() or 'sin lote'}): {error.detail}. No se guardó ninguna línea.",
                )
            if nuevo is None:
                repetidos += 1
            else:
                guardados += 1
        if payload.pending_ids:
            conn.executemany("DELETE FROM pendientes WHERE id = ?", [(pid,) for pid in payload.pending_ids])
        conn.commit()
    finally:
        conn.close()

    return {"message": "Ingresos masivos guardados", "guardados": guardados, "ya_guardados": repetidos}


@app.get("/api/proveedores")
def list_proveedores() -> list[str]:
    """Lista de proveedores para la recepción (de MovCompras, por número de compras)."""
    conn = get_connection()
    try:
        rows = conn.execute("SELECT nombre FROM proveedores ORDER BY compras DESC, nombre").fetchall()
    finally:
        conn.close()
    return [row["nombre"] for row in rows]


@app.get("/api/recepciones/abierta")
def recepcion_abierta(session_id: str | None = Query(default=None)) -> dict[str, Any] | None:
    """La recepción abierta del usuario de la sesión (para retomarla al entrar o recargar)."""
    conn = get_connection()
    try:
        usuario = _usuario_de_sesion(conn, session_id)
        rec = conn.execute(
            "SELECT * FROM recepciones WHERE usuario_nombre = ? AND estado = 'abierta' ORDER BY id DESC LIMIT 1",
            (usuario,),
        ).fetchone()
        return _recepcion_dict(conn, rec) if rec else None
    finally:
        conn.close()


@app.post("/api/recepciones")
def abrir_recepcion(payload: RecepcionPayload) -> dict[str, Any]:
    proveedor = " ".join((payload.proveedor or "").split()).upper()  # v3: proveedores en mayúsculas, como la lista
    documento_tipo = (payload.documento_tipo or "").strip().lower()
    documento_numero = (payload.documento_numero or "").strip()
    if not proveedor:
        raise HTTPException(status_code=422, detail="Falta el proveedor")
    # v3: ya no se pide factura ni guía (la factura llega en físico); solo el número de reporte.
    if documento_tipo != "reporte":
        raise HTTPException(status_code=422, detail="El documento de la recepción es el número de reporte")
    if not documento_numero:
        raise HTTPException(status_code=422, detail="Falta el número de reporte")
    # v3: el número de reporte lleva solo números y es positivo (no 0).
    if not re.fullmatch(r"\d{1,20}", documento_numero) or int(documento_numero) == 0:
        raise HTTPException(status_code=422, detail="El número de reporte lleva solo números (mayor que 0)")

    ahora = ahora_ec()
    llegada = ahora
    if payload.hora_llegada_iso:
        llegada = hora_del_equipo(payload.hora_llegada_iso, que="La hora de recepción")
    elif payload.hora_llegada:
        try:
            hh, mm = (int(x) for x in payload.hora_llegada.split(":")[:2])
            llegada = ahora.replace(hour=hh, minute=mm, second=0)
        except ValueError:
            raise HTTPException(status_code=422, detail="Hora de recepción no válida")
        if llegada > ahora:
            raise HTTPException(status_code=422, detail="La hora de recepción no puede ser futura")

    conn = get_connection()
    try:
        usuario = _usuario_de_sesion(conn, payload.session_id)
        abierta = conn.execute(
            "SELECT id FROM recepciones WHERE usuario_nombre = ? AND estado = 'abierta'", (usuario,)
        ).fetchone()
        if abierta:
            raise HTTPException(status_code=409, detail="Ya tienes una recepción abierta; ciérrala antes de abrir otra")
        repetida = conn.execute(
            "SELECT id FROM recepciones WHERE proveedor = ? AND documento_tipo = ? AND documento_numero = ?",
            (proveedor, documento_tipo, documento_numero),
        ).fetchone()
        if repetida:
            raise HTTPException(status_code=409, detail=f"Ya existe una recepción con el reporte {documento_numero} de este proveedor")
        cur = conn.execute(
            """
            INSERT INTO recepciones (proveedor, documento_tipo, documento_numero, hora_llegada,
                                     estado, usuario_nombre, session_id, created_at, sin_conexion)
            VALUES (?, ?, ?, ?, 'abierta', ?, ?, ?, ?)
            """,
            (proveedor, documento_tipo, documento_numero, llegada.isoformat(), usuario, sesion_actual()["session_id"],
             ahora.isoformat(), 1 if payload.sin_conexion else 0),
        )
        auditar(conn, "recepcion", cur.lastrowid, "apertura", {
            "proveedor": proveedor, "documento": f"{documento_tipo} {documento_numero}", "hora_llegada": llegada.isoformat(),
            **({"sin_conexion": True, "recibido_en_servidor": ahora.isoformat()} if payload.sin_conexion else {}),
        })
        conn.commit()
        rec = conn.execute("SELECT * FROM recepciones WHERE id = ?", (cur.lastrowid,)).fetchone()
        return _recepcion_dict(conn, rec)
    finally:
        conn.close()


def _recepcion_del_usuario(conn: Any, recepcion_id: int, session_id: str) -> Any:
    usuario = _usuario_de_sesion(conn, session_id)
    rec = conn.execute("SELECT * FROM recepciones WHERE id = ? AND usuario_nombre = ?", (recepcion_id, usuario)).fetchone()
    if rec is None:
        raise HTTPException(status_code=404, detail="Recepción no encontrada")
    if rec["estado"] != "abierta":
        raise HTTPException(status_code=422, detail="La recepción ya está cerrada")
    return rec


# v3: se quitó «Empezar descarga» (POST /api/recepciones/{id}/inicio): ese tiempo no se usa por ahora.
# Las columnas hora_inicio_descarga e inicio_automatico quedan en la base, vacías.


@app.post("/api/recepciones/{recepcion_id}/cerrar")
def cerrar_recepcion(recepcion_id: int, payload: MarcaHoraPayload) -> dict[str, Any]:
    conn = get_connection()
    try:
        rec = _recepcion_del_usuario(conn, recepcion_id, payload.session_id)
        pendientes = conn.execute(
            "SELECT COUNT(*) FROM pendientes WHERE json_extract(datos, '$.recepcion_id') = ?",
            (recepcion_id,),
        ).fetchone()[0]
        if pendientes:
            raise HTTPException(status_code=422, detail=f"Hay {pendientes} producto(s) pendientes de confirmar en esta recepción")
        hora = hora_del_equipo(payload.ocurrio_at, no_antes_de=rec["hora_llegada"], que="La hora de cierre")
        ahora = hora.isoformat() if hora else ahora_iso()
        conn.execute("UPDATE recepciones SET hora_fin = ?, estado = 'cerrada' WHERE id = ?", (ahora, recepcion_id))
        auditar(conn, "recepcion", recepcion_id, "cierre", {
            "hora_fin": ahora, **({"sin_conexion": True, "recibido_en_servidor": ahora_iso()} if payload.sin_conexion else {}),
        })
        conn.commit()
        rec = conn.execute("SELECT * FROM recepciones WHERE id = ?", (recepcion_id,)).fetchone()
        return _recepcion_dict(conn, rec)
    finally:
        conn.close()


# ---------- P03 · Exportar a Excel ----------

@app.get("/api/export")
def exportar_excel(
    session_id: str | None = Query(default=None),
    desde: str = Query(..., description="AAAA-MM-DD"),
    hasta: str = Query(..., description="AAAA-MM-DD"),
) -> Response:
    """Recepciones (por fecha de llegada) y sus productos, en un Excel para los KPI 1, 1b y 2."""
    from backend.exportar import construir_excel  # import diferido: openpyxl solo se carga al exportar

    try:
        d1 = datetime.strptime(desde, "%Y-%m-%d").date()
        d2 = datetime.strptime(hasta, "%Y-%m-%d").date()
    except ValueError:
        raise HTTPException(status_code=422, detail="Fechas no válidas (AAAA-MM-DD)")
    if d2 < d1:
        raise HTTPException(status_code=422, detail="La fecha «hasta» es anterior a «desde»")

    conn = get_connection()
    try:
        _usuario_de_sesion(conn, session_id)
        recepciones = [dict(r) for r in conn.execute(
            """
            SELECT r.*, (SELECT COUNT(*) FROM ingresos i WHERE i.recepcion_id = r.id AND i.estado_registro = 'vigente') AS productos
            FROM recepciones r
            WHERE substr(r.hora_llegada, 1, 10) BETWEEN ? AND ?
            ORDER BY r.hora_llegada, r.id
            """,
            (desde, hasta),
        ).fetchall()]
        ingresos = [dict(r) for r in conn.execute(
            """
            SELECT i.*, r.proveedor, r.documento_tipo, r.documento_numero, p.codigo_sap
            FROM ingresos i LEFT JOIN recepciones r ON r.id = i.recepcion_id
            LEFT JOIN productos p ON p.id = i.producto_id
            WHERE (r.id IS NOT NULL AND substr(r.hora_llegada, 1, 10) BETWEEN ? AND ?)
               OR (r.id IS NULL AND substr(i.created_at, 1, 10) BETWEEN ? AND ?)
            ORDER BY i.recepcion_id, i.id
            """,
            (desde, hasta, desde, hasta),
        ).fetchall()]
    finally:
        conn.close()

    contenido = construir_excel(recepciones, ingresos, desde, hasta)
    nombre = f"cyrano_recepciones_{desde}_a_{hasta}.xlsx"
    return Response(
        content=contenido,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{nombre}"'},
    )


# ---------- P06 · Pendientes guardados en el servidor ----------

def _usuario_de_sesion(_conn: Any = None, _session_id: Any = None) -> str:
    """P21: el usuario es siempre el de la sesión validada (cabecera X-Session-Id);
    se ignora cualquier session_id que venga en el cuerpo o en la dirección."""
    return sesion_actual()["usuario"]


@app.get("/api/pending")
def list_pending(session_id: str | None = Query(default=None)) -> list[dict[str, Any]]:
    conn = get_connection()
    try:
        usuario = _usuario_de_sesion(conn, session_id)
        rows = conn.execute(
            "SELECT datos FROM pendientes WHERE usuario_nombre = ? ORDER BY created_at DESC, id DESC",
            (usuario,),
        ).fetchall()
    finally:
        conn.close()
    return [json.loads(row["datos"]) for row in rows]


@app.put("/api/pending/{pending_id}")
def save_pending(pending_id: str, payload: PendingPayload) -> dict[str, Any]:
    conn = get_connection()
    try:
        usuario = _usuario_de_sesion(conn, payload.session_id)
        datos = dict(payload.datos, id=payload.datos.get("id", pending_id))
        conn.execute(
            """
            INSERT INTO pendientes (id, usuario_nombre, datos, created_at) VALUES (?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET datos = excluded.datos
            """,
            (pending_id, usuario, json.dumps(datos, ensure_ascii=False), ahora_iso()),
        )
        conn.commit()
    finally:
        conn.close()
    return {"id": pending_id, "message": "Pendiente guardado"}


@app.delete("/api/pending/{pending_id}")
def delete_pending(pending_id: str, session_id: str | None = Query(default=None)) -> dict[str, Any]:
    conn = get_connection()
    try:
        usuario = _usuario_de_sesion(conn, session_id)
        conn.execute("DELETE FROM pendientes WHERE id = ? AND usuario_nombre = ?", (pending_id, usuario))
        conn.commit()
    finally:
        conn.close()
    return {"id": pending_id, "message": "Pendiente eliminado"}


@app.get("/api/entries")
def get_entries(
    filter_no_barcode: bool = False,
    session_id: str | None = None,
    lote: str | None = None,
    fecha_caducidad: str | None = None,
) -> list[dict[str, Any]]:
    conn = get_connection()
    try:
        base_query = """
            SELECT i.*, p.cantidad_por_caja,
                   COALESCE(NULLIF(i.usuario_nombre, ''), s.usuario_nombre, '') AS usuario_resuelto
            FROM ingresos i
            LEFT JOIN productos p ON p.id = i.producto_id
            LEFT JOIN sesiones s ON s.session_id = i.session_id
        """
        # Construimos las condiciones de forma acumulativa para poder combinar filtros.
        conditions: list[str] = []
        params: list[Any] = []
        # v3: lo registrado HOY (hora de Ecuador) por el usuario de la sesión, en cualquiera de sus
        # sesiones: si sale y vuelve a entrar sigue viéndolo; al día siguiente la lista empieza en cero.
        # El usuario sale de la sesión de la cabecera (P21), nunca de lo que mande el cliente.
        conditions.append("COALESCE(NULLIF(i.usuario_nombre, ''), s.usuario_nombre, '') = ?")
        params.append(sesion_actual()["usuario"])
        conditions.append("substr(i.created_at, 1, 10) = ?")
        params.append(ahora_ec().date().isoformat())
        if filter_no_barcode:
            conditions.append("(i.codigo_barra IS NULL OR i.codigo_barra = '')")
        if lote:
            conditions.append("i.lote LIKE ?")
            params.append(f"%{lote}%")
        if fecha_caducidad:
            conditions.append("i.fecha_caducidad = ?")
            params.append(fecha_caducidad)

        query = base_query
        if conditions:
            query += " WHERE " + " AND ".join(conditions)
        query += " ORDER BY i.id DESC"
        rows = conn.execute(query, tuple(params)).fetchall()
    finally:
        conn.close()

    return [dict(row) for row in rows]


@app.delete("/api/entries/{entry_id}")
def delete_entry(entry_id: int) -> dict[str, Any]:
    """P22: ya no se borra físicamente ningún ingreso confirmado."""
    raise HTTPException(status_code=405, detail="Los ingresos confirmados no se borran: usa «Anular» con un motivo")


@app.get("/api/admin/cuarentena")
def admin_cuarentena() -> list[dict[str, Any]]:
    """P16: lotes vigentes que siguen en cuarentena (para liberarlos o rechazarlos)."""
    conn = get_connection()
    try:
        rows = conn.execute(
            """
            SELECT i.id, i.codigo_cyrano, i.nombre_producto, i.lote, i.fecha_caducidad, i.cantidad_ingresada,
                   i.unidad_llega, i.motivo_qc, i.usuario_nombre, i.created_at, r.proveedor
            FROM ingresos i LEFT JOIN recepciones r ON r.id = i.recepcion_id
            WHERE i.estado_qc = 'cuarentena' AND i.estado_registro = 'vigente'
            ORDER BY i.created_at
            """
        ).fetchall()
    finally:
        conn.close()
    return [dict(r) for r in rows]


@app.post("/api/admin/ingresos/{entry_id}/calidad")
def resolver_cuarentena(entry_id: int, payload: ResolverCuarentenaPayload) -> dict[str, Any]:
    """P16: el administrador libera (aprobado) o rechaza un lote en cuarentena, con motivo."""
    estado = (payload.estado or "").strip().lower()
    motivo = " ".join((payload.motivo or "").split())
    if estado not in ("aprobado", "rechazado"):
        raise HTTPException(status_code=422, detail="Elige liberar (aprobado) o rechazar.")
    if len(motivo) < 3:
        raise HTTPException(status_code=422, detail="Escribe el motivo de la decisión.")
    conn = get_connection()
    try:
        entry = conn.execute("SELECT * FROM ingresos WHERE id = ?", (entry_id,)).fetchone()
        if not entry:
            raise HTTPException(status_code=404, detail="Ingreso no encontrado")
        if entry["estado_registro"] == "anulado":
            raise HTTPException(status_code=409, detail="El ingreso está anulado.")
        if entry["estado_qc"] != "cuarentena":
            raise HTTPException(status_code=409, detail=f"El lote ya no está en cuarentena (está {entry['estado_qc']}).")
        quien, cuando = sesion_actual()["usuario"], ahora_iso()
        conn.execute(
            "UPDATE ingresos SET estado_qc = ?, qc_resuelto_por = ?, qc_resuelto_at = ?, qc_resolucion = ? WHERE id = ?",
            (estado, quien, cuando, motivo, entry_id),
        )
        auditar(conn, "ingreso", entry_id, "liberacion" if estado == "aprobado" else "rechazo_cuarentena", {
            "producto": entry["codigo_cyrano"], "lote": entry["lote"], "motivo": motivo,
            "motivo_cuarentena": entry["motivo_qc"],
        })
        conn.commit()
    finally:
        conn.close()
    texto = "liberado: pasa a inventario" if estado == "aprobado" else "rechazado: no entra al inventario"
    return {"id": entry_id, "estado_qc": estado, "message": f"Lote {entry['lote']} {texto}."}


@app.post("/api/entries/{entry_id}/anular")
def anular_ingreso(entry_id: int, payload: AnularPayload) -> dict[str, Any]:
    """P22 / D18 / T23: el ingreso queda en la base marcado como anulado, con motivo, usuario y hora."""
    sesion = sesion_actual()
    motivo = " ".join((payload.motivo or "").split())
    if len(motivo) < 5:
        raise HTTPException(status_code=422, detail="Escribe el motivo de la anulación (al menos 5 caracteres)")
    if len(motivo) > 300:
        raise HTTPException(status_code=422, detail="El motivo pasa de 300 caracteres")
    conn = get_connection()
    try:
        row = conn.execute("SELECT usuario_nombre, estado_registro, codigo_cyrano, lote FROM ingresos WHERE id = ?", (entry_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Registro no encontrado")
        if sesion["rol"] != "administrador" and row["usuario_nombre"] != sesion["usuario"]:
            raise HTTPException(status_code=403, detail="Solo quien registró el ingreso o un administrador puede anularlo")
        if row["estado_registro"] == "anulado":
            raise HTTPException(status_code=409, detail="Este ingreso ya estaba anulado")
        ahora = ahora_iso()
        conn.execute(
            "UPDATE ingresos SET estado_registro = 'anulado', anulado_motivo = ?, anulado_por = ?, anulado_at = ? WHERE id = ?",
            (motivo, sesion["usuario"], ahora, entry_id),
        )
        auditar(conn, "ingreso", entry_id, "anulacion", {"motivo": motivo, "producto": row["codigo_cyrano"], "lote": row["lote"]})
        conn.commit()
    finally:
        conn.close()
    return {"id": entry_id, "estado_registro": "anulado", "anulado_por": sesion["usuario"], "anulado_at": ahora, "message": "Ingreso anulado"}


@app.get("/api/admin/auditoria")
def ver_auditoria(limite: int = Query(default=100, ge=1, le=1000)) -> list[dict[str, Any]]:
    """Últimos eventos de la auditoría (solo administrador)."""
    conn = get_connection()
    try:
        rows = conn.execute("SELECT * FROM auditoria ORDER BY id DESC LIMIT ?", (limite,)).fetchall()
    finally:
        conn.close()
    return [{**dict(r), "detalle": json.loads(r["detalle"] or "{}")} for r in rows]


def _es_admin() -> bool:
    return sesion_actual().get("rol") == "administrador"


@app.get("/api/print/config")
def print_config() -> dict[str, Any]:
    """Configuración de la impresora Zebra. P13: solo el administrador ve la IP."""
    if not _es_admin():
        raise HTTPException(status_code=403, detail="Solo un administrador puede ver la configuración de la impresora.")
    return {**printer_info(), "etiqueta": label_size()}


@app.get("/api/etiquetas/formato")
def formato_etiqueta() -> dict[str, Any]:
    """v3: tamaño de la etiqueta de la Zebra (para la vista previa). Sin IP ni datos técnicos."""
    tam = label_size()
    return {"ancho_mm": tam["ancho_mm"], "alto_mm": tam["alto_mm"], "impresora": tam["impresora"]}


def _ingreso_para_etiqueta(conn: Any, entry_id: int, admin: bool) -> Any:
    """v3: se etiqueta un ingreso vigente, no rechazado, propio (o cualquiera si es administrador)
    y que todavía no tenga sus etiquetas impresas."""
    entry = conn.execute("SELECT * FROM ingresos WHERE id = ?", (entry_id,)).fetchone()
    if not entry:
        raise HTTPException(status_code=404, detail="Ingreso no encontrado")
    if entry["estado_registro"] == "anulado":
        raise HTTPException(status_code=422, detail="El ingreso está anulado: no se imprime su etiqueta")
    if entry["estado_qc"] == "rechazado":
        raise HTTPException(status_code=422, detail="El lote está rechazado: no entra a la bodega y no lleva etiqueta")
    if not admin and (entry["usuario_nombre"] or "") != sesion_actual()["usuario"]:
        raise HTTPException(status_code=403, detail="Solo quien registró el producto (o un administrador) imprime su etiqueta")
    if entry["etiqueta_impresa_at"]:
        raise HTTPException(status_code=409, detail=(
            f"Las etiquetas de este producto ya se imprimieron ({entry['etiqueta_impresa_at'][11:16]}, "
            f"{entry['etiqueta_impresa_por']}). Cada producto se imprime una sola vez."))
    return entry


def _auditar_etiqueta(conn: Any, entry: Any, cantidad: int, medio: str) -> None:
    auditar(conn, "ingreso", entry["id"], "etiquetas", {"producto": entry["nombre_producto"], "lote": entry["lote"],
                                                        "cantidad": cantidad, "medio": medio})


def _marcar_etiqueta(conn: Any, entry: Any, cantidad: int, medio: str, con_auditoria: bool = True) -> dict[str, Any]:
    marca = {"etiqueta_impresa_at": ahora_iso(), "etiqueta_impresa_por": sesion_actual()["usuario"],
             "etiqueta_medio": medio, "etiqueta_cantidad": cantidad}  # v3: medio = 'zebra' 
    cur = conn.execute(
        "UPDATE ingresos SET etiqueta_impresa_at = ?, etiqueta_impresa_por = ?, etiqueta_medio = ?, etiqueta_cantidad = ? "
        "WHERE id = ? AND etiqueta_impresa_at IS NULL",
        (marca["etiqueta_impresa_at"], marca["etiqueta_impresa_por"], medio, cantidad, entry["id"]),
    )
    if cur.rowcount == 0:
        raise HTTPException(status_code=409, detail="Las etiquetas de este producto ya se imprimieron. Cada producto se imprime una sola vez.")
    if con_auditoria:
        _auditar_etiqueta(conn, entry, cantidad, medio)
    return marca


@app.post("/api/print/label")
def print_label(payload: PrintLabelPayload) -> dict[str, Any]:
    """Genera el ZPL de un ingreso y lo imprime en la Zebra.

    P13: el operador no ve datos técnicos (IP, puerto, ZPL). El modo prueba, que devuelve
    el ZPL sin imprimir, queda solo para el administrador.
    """
    admin = _es_admin()
    if payload.test_mode and not admin:
        raise HTTPException(status_code=403, detail="El modo prueba de etiquetas es solo para el administrador.")
    conn = get_connection()
    try:
        entry = _ingreso_para_etiqueta(conn, payload.entry_id, admin)
    finally:
        conn.close()

    cantidad = payload.cantidad
    zpl = build_label_zpl(
        codigo=entry["codigo_cyrano"],
        nombre=entry["nombre_producto"],
        lote=entry["lote"],
        fecha_caducidad=entry["fecha_caducidad"],
        cantidad=cantidad,
        aviso="EN CUARENTENA - NO USAR" if entry["estado_qc"] == "cuarentena" else "",
        usuario=entry["usuario_nombre"] or "",  # v3: quién recibió el producto
    )
    info = printer_info()

    if payload.test_mode:  # solo muestra el ZPL: no imprime ni marca nada
        return {"test_mode": True, "cantidad": cantidad, "printer": info, "zpl": zpl}

    # v3: se aparta el producto antes de enviar (así dos toques a la vez no imprimen dos veces);
    # si la impresora no responde, se libera para poder intentar de nuevo.
    conn = get_connection()
    try:
        marca = _marcar_etiqueta(conn, entry, cantidad, "zebra", con_auditoria=False)
        conn.commit()
    finally:
        conn.close()
    try:
        send_zpl(zpl)
    except OSError as error:
        conn = get_connection()
        try:
            conn.execute(
                "UPDATE ingresos SET etiqueta_impresa_at = NULL, etiqueta_impresa_por = NULL, etiqueta_medio = NULL, "
                "etiqueta_cantidad = NULL WHERE id = ? AND etiqueta_impresa_at = ?", (entry["id"], marca["etiqueta_impresa_at"]))
            conn.commit()
        finally:
            conn.close()
        detalle = "No se pudo conectar con la impresora. Revisa que esté encendida y conectada a la red; si sigue igual, avisa al supervisor."
        if admin:
            detalle += f" (Impresora {info['ip']}:{info['port']}: {error})"
        raise HTTPException(status_code=502, detail=detalle)
    conn = get_connection()
    try:
        _auditar_etiqueta(conn, entry, cantidad, "zebra")  # solo cuando la impresora la recibió
        conn.commit()
    finally:
        conn.close()

    respuesta: dict[str, Any] = {
        "test_mode": False,
        "cantidad": cantidad,
        "message": f"Se enviaron {cantidad} etiqueta(s) a la impresora.",
        **marca,
    }
    if admin:
        respuesta["printer"] = info
    return respuesta


# v3: Administración (ingresos por persona, productos y proveedores). Va antes de la carpeta de la app.
from backend.admin_api import router as admin_router  # noqa: E402

app.include_router(admin_router)

app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")
