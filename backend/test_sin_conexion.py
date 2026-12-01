"""P15 · Trabajo sin conexión (prueba del plan: recepción completa sin red y sincronizada después).

Simula lo que manda el EDA52 al volver la red: la cola de cambios en orden, cada uno con la
hora real del equipo. El servidor valida esas horas y deja la marca «sin conexión».
"""

import json
from datetime import date, datetime, timedelta, timezone
from io import BytesIO

from openpyxl import load_workbook

from backend._cliente_pruebas import ClienteConSesion, entrar_json
from backend.database import get_connection, init_db
from backend.main import app

client = ClienteConSesion(app)
EC = timezone(timedelta(hours=-5))
CAD = (date.today() + timedelta(days=90)).isoformat()


def setup_function() -> None:
    init_db()
    conn = get_connection()
    for tabla in ("ingresos", "recepciones", "pendientes", "sesiones", "auditoria"):
        conn.execute(f"DELETE FROM {tabla}")
    conn.commit()
    conn.close()


def hace(minutos: float) -> str:
    return (datetime.now(EC) - timedelta(minutes=minutos)).replace(microsecond=0).isoformat()


def entrar(nombre="Jose") -> str:
    return client.post("/api/login", json=entrar_json(nombre)).json()["session_id"]


def test_recepcion_completa_sin_red_y_sincronizada_despues():
    sid = entrar()
    h = {m: hace(m) for m in (40, 35, 20, 10)}  # una sola lectura del reloj: si no, un cambio de segundo hace fallar la prueba
    # 1) abrir (en el equipo hace 40 min)
    r = client.post("/api/recepciones", json={"session_id": sid, "proveedor": "LA FABRIL S.A.", "documento_tipo": "reporte",
                                               "documento_numero": "SC-1", "hora_llegada_iso": h[40], "sin_conexion": True})
    assert r.status_code == 200, r.text
    rid = r.json()["id"]
    assert r.json()["hora_llegada"] == h[40]
    # 2) inicio automático con el 1.er producto (hace 35 min)
    r = client.post(f"/api/recepciones/{rid}/inicio", json={"session_id": sid, "ocurrio_at": h[35], "automatico": True, "sin_conexion": True})
    assert r.status_code == 200 and r.json()["hora_inicio_descarga"] == h[35] and r.json()["inicio_automatico"] == 1
    # 3) confirmar (hace 20 min)
    lineas = [{"producto_id": 32, "cantidad_ingresada": q, "lote": f"L{q}", "fecha_caducidad": CAD, "estado_qc": "aprobado",
               "session_id": sid, "recepcion_id": rid, "linea_id": f"sc-{q}", "registrado_at": h[20]} for q in (2, 3)]
    r = client.post("/api/entries/bulk", json={"session_id": sid, "entries": lineas})
    assert r.status_code == 200, r.text
    # 4) cerrar (hace 10 min)
    r = client.post(f"/api/recepciones/{rid}/cerrar", json={"session_id": sid, "ocurrio_at": h[10], "sin_conexion": True})
    assert r.status_code == 200 and r.json()["estado"] == "cerrada" and r.json()["hora_fin"] == h[10]
    conn = get_connection()
    rec = conn.execute("SELECT * FROM recepciones WHERE id = ?", (rid,)).fetchone()
    ings = conn.execute("SELECT created_at, sin_conexion FROM ingresos WHERE recepcion_id = ?", (rid,)).fetchall()
    eventos = [json.loads(e["detalle"] or "{}") for e in conn.execute("SELECT detalle FROM auditoria").fetchall()]
    conn.close()
    assert rec["sin_conexion"] == 1
    assert [tuple(i) for i in ings] == [(h[20], 1), (h[20], 1)]
    # tiempo en planta medido con las horas del equipo: 30 min
    llegada, fin = datetime.fromisoformat(rec["hora_llegada"]), datetime.fromisoformat(rec["hora_fin"])
    assert (fin - llegada) == timedelta(minutes=30)
    assert sum(1 for e in eventos if e.get("sin_conexion")) == 5  # apertura, inicio, 2 altas, cierre
    assert all("recibido_en_servidor" in e for e in eventos if e.get("sin_conexion"))


def test_reenviar_la_cola_no_duplica():
    sid = entrar()
    rid = client.post("/api/recepciones", json={"session_id": sid, "proveedor": "LA FABRIL S.A.", "documento_tipo": "reporte",
                                                 "documento_numero": "SC-2", "hora_llegada_iso": hace(30), "sin_conexion": True}).json()["id"]
    linea = {"producto_id": 32, "cantidad_ingresada": 1, "lote": "LX", "fecha_caducidad": CAD, "estado_qc": "aprobado",
             "session_id": sid, "recepcion_id": rid, "linea_id": "sc-dup", "registrado_at": hace(25)}
    for _ in range(2):  # la respuesta se perdió y el equipo vuelve a mandar lo mismo
        assert client.post("/api/entries/bulk", json={"session_id": sid, "entries": [linea]}).status_code == 200
    conn = get_connection()
    n = conn.execute("SELECT COUNT(*) FROM ingresos WHERE linea_id = 'sc-dup'").fetchone()[0]
    conn.close()
    assert n == 1
    # abrir dos veces la misma recepción: la segunda se rechaza (el equipo la toma como ya abierta)
    r = client.post("/api/recepciones", json={"session_id": sid, "proveedor": "LA FABRIL S.A.", "documento_tipo": "reporte",
                                               "documento_numero": "SC-2", "hora_llegada_iso": hace(30), "sin_conexion": True})
    assert r.status_code == 409
    assert client.get("/api/recepciones/abierta", params={"session_id": sid}).json()["id"] == rid


def test_horas_del_equipo_que_no_se_aceptan():
    sid = entrar()
    base = {"session_id": sid, "proveedor": "LA FABRIL S.A.", "documento_tipo": "reporte", "sin_conexion": True}
    futura = (datetime.now(EC) + timedelta(minutes=10)).isoformat()
    vieja = (datetime.now(EC) - timedelta(hours=30)).isoformat()
    sin_zona = datetime.now().replace(microsecond=0).isoformat()
    for numero, hora, texto in (("F1", futura, "futura"), ("F2", vieja, "24 horas"), ("F3", sin_zona, "zona horaria"), ("F4", "ayer", "no es válida")):
        r = client.post("/api/recepciones", json={**base, "documento_numero": numero, "hora_llegada_iso": hora})
        assert r.status_code == 422 and texto in r.json()["detail"], (numero, r.text)
    # el cierre no puede ser anterior a la llegada
    rid = client.post("/api/recepciones", json={**base, "documento_numero": "F5", "hora_llegada_iso": hace(10)}).json()["id"]
    r = client.post(f"/api/recepciones/{rid}/cerrar", json={"session_id": sid, "ocurrio_at": hace(20), "sin_conexion": True})
    assert r.status_code == 422 and "anterior" in r.json()["detail"]
    # se tolera un reloj adelantado 1 minuto
    r = client.post(f"/api/recepciones/{rid}/inicio", json={"session_id": sid, "ocurrio_at": (datetime.now(EC) + timedelta(minutes=1)).isoformat()})
    assert r.status_code == 200


def test_en_linea_todo_sigue_igual():
    sid = entrar()
    r = client.post("/api/recepciones", json={"session_id": sid, "proveedor": "LA FABRIL S.A.", "documento_tipo": "reporte",
                                               "documento_numero": "EL-1", "hora_llegada": datetime.now(EC).strftime("%H:%M")})
    assert r.status_code == 200 and r.json()["sin_conexion"] == 0
    rid = r.json()["id"]
    assert client.post(f"/api/recepciones/{rid}/inicio", json={"session_id": sid}).json()["inicio_automatico"] == 0


def test_catalogo_para_el_equipo_y_su_huella():
    sid = entrar()
    r = client.get("/api/catalogo/equipo", params={"session_id": sid}).json()
    assert len(r["productos"]) == 1417 and r["huella"] and r["version"]
    aceite = next(p for p in r["productos"] if p["id"] == 32)
    assert aceite["codigo_cyrano"] == "MT041" and aceite["cantidad_por_caja"] == 6
    assert r["proveedores"]["MT041"] == ["LA FABRIL S.A."]
    again = client.get("/api/catalogo/equipo", params={"session_id": sid, "huella": r["huella"]}).json()
    assert again["sin_cambios"] is True and "productos" not in again


def test_el_excel_marca_lo_registrado_sin_conexion():
    sid = entrar()
    llegada = hace(30)
    rid = client.post("/api/recepciones", json={"session_id": sid, "proveedor": "LA FABRIL S.A.", "documento_tipo": "reporte",
                                                 "documento_numero": "SC-X", "hora_llegada_iso": llegada, "sin_conexion": True}).json()["id"]
    client.post("/api/entries/bulk", json={"session_id": sid, "entries": [{"producto_id": 32, "cantidad_ingresada": 1, "lote": "LZ",
                "fecha_caducidad": CAD, "estado_qc": "aprobado", "session_id": sid, "recepcion_id": rid, "linea_id": "x1", "registrado_at": hace(20)}]})
    dia = llegada[:10]  # el Excel filtra por fecha de llegada (pasada la medianoche, «hace 30 min» es ayer)
    wb = load_workbook(BytesIO(client.get("/api/export", params={"session_id": sid, "desde": dia, "hasta": dia}).content))
    rec = [c.value for c in wb["Recepciones"][1]], [c.value for c in wb["Recepciones"][2]]
    assert rec[0][-1].startswith("¿Registrada sin conexión?") and rec[1][-1] == "Sí"
    prod = [c.value for c in wb["Productos"][1]], [c.value for c in wb["Productos"][2]]
    assert prod[0][-1].startswith("¿Confirmado sin conexión?") and prod[1][-1] == "Sí"
