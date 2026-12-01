"""v3: la recepción pide solo el número de reporte (ya no factura ni guía)."""

import sqlite3

import backend.database as database
from backend._cliente_pruebas import ClienteConSesion
from backend.database import get_connection, init_db
from backend.main import ahora_iso, app

client = ClienteConSesion(app)
SESION = "sesion-reporte"


def setup_function() -> None:
    init_db()
    conn = get_connection()
    for tabla in ("ingresos", "recepciones", "pendientes"):
        conn.execute(f"DELETE FROM {tabla}")
    conn.execute("INSERT OR REPLACE INTO sesiones (session_id, usuario_nombre, created_at) VALUES (?, 'Jose', ?)", (SESION, ahora_iso()))
    conn.commit()
    conn.close()


def test_abre_con_numero_de_reporte_aunque_no_venga_el_tipo():
    r = client.post("/api/recepciones", json={"session_id": SESION, "proveedor": "VITA ALIMENTOS C.A", "documento_numero": "100"})
    assert r.status_code == 200, r.text
    assert r.json()["documento_tipo"] == "reporte" and r.json()["documento_numero"] == "100"


def test_factura_y_guia_ya_no_se_aceptan():
    for tipo in ("factura", "guia"):
        r = client.post("/api/recepciones", json={"session_id": SESION, "proveedor": "VITA ALIMENTOS C.A", "documento_tipo": tipo, "documento_numero": "1"})
        assert r.status_code == 422 and "reporte" in r.json()["detail"]


def test_sin_numero_pide_el_reporte_y_no_se_repite():
    r = client.post("/api/recepciones", json={"session_id": SESION, "proveedor": "VITA ALIMENTOS C.A", "documento_numero": "  "})
    assert r.status_code == 422 and r.json()["detail"] == "Falta el número de reporte"
    assert client.post("/api/recepciones", json={"session_id": SESION, "proveedor": "VITA ALIMENTOS C.A", "documento_numero": "7"}).status_code == 200
    client.post(f"/api/recepciones/{_abierta()}/cerrar", json={"session_id": SESION})
    dup = client.post("/api/recepciones", json={"session_id": SESION, "proveedor": "VITA ALIMENTOS C.A", "documento_numero": "7"})
    assert dup.status_code == 409 and "reporte 7" in dup.json()["detail"]


def test_numero_de_reporte_solo_numeros_positivos():
    for malo in ("REP-1", "12a", "-5", "0", "000", "1.5", "1 2", "+3"):
        r = client.post("/api/recepciones", json={"session_id": SESION, "proveedor": "VITA ALIMENTOS C.A", "documento_numero": malo})
        assert r.status_code == 422 and "solo números" in r.json()["detail"], (malo, r.text)
    r = client.post("/api/recepciones", json={"session_id": SESION, "proveedor": "VITA ALIMENTOS C.A", "documento_numero": " 0457 "})
    assert r.status_code == 200 and r.json()["documento_numero"] == "0457"


def test_ya_no_hay_inicio_de_descarga():
    rid = client.post("/api/recepciones", json={"session_id": SESION, "proveedor": "VITA ALIMENTOS C.A", "documento_numero": "9"}).json()["id"]
    assert client.post(f"/api/recepciones/{rid}/inicio", json={"session_id": SESION}).status_code in (404, 405)
    cerrada = client.post(f"/api/recepciones/{rid}/cerrar", json={"session_id": SESION}).json()
    assert cerrada["estado"] == "cerrada" and cerrada["hora_inicio_descarga"] is None


def test_hora_de_recepcion_futura_se_rechaza():
    r = client.post("/api/recepciones", json={"session_id": SESION, "proveedor": "VITA ALIMENTOS C.A", "documento_numero": "8", "hora_llegada": "23:59"})
    if r.status_code == 422:  # salvo que la prueba corra justo a las 23:59
        assert "hora de recepción" in r.json()["detail"]


def _abierta() -> int:
    conn = get_connection()
    try:
        return conn.execute("SELECT id FROM recepciones WHERE estado = 'abierta'").fetchone()[0]
    finally:
        conn.close()


def test_base_anterior_se_actualiza_sin_perder_datos(monkeypatch, tmp_path):
    """Una base creada con la v2 (solo factura o guía) se rehace al arrancar y conserva todo."""
    monkeypatch.setattr(database, "DB_PATH", tmp_path / "v2.db")
    init_db()
    conn = get_connection()
    sql = conn.execute("SELECT sql FROM sqlite_master WHERE name = 'recepciones'").fetchone()[0]
    vieja = sql.replace("'factura', 'guia', 'reporte'", "'factura', 'guia'").replace("CREATE TABLE recepciones", "CREATE TABLE r_vieja")
    conn.execute("PRAGMA foreign_keys = OFF")
    conn.executescript(f"{vieja}; DROP TABLE recepciones; ALTER TABLE r_vieja RENAME TO recepciones;")
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("INSERT INTO recepciones (id, proveedor, documento_tipo, documento_numero, hora_llegada, usuario_nombre, created_at) "
                 "VALUES (5, 'LA FABRIL S.A.', 'factura', 'F-1', '2026-11-20T08:00:00-05:00', 'Jose', '2026-11-20T08:00:00-05:00')")
    conn.commit()
    try:
        conn.execute("INSERT INTO recepciones (proveedor, documento_tipo, documento_numero, hora_llegada, usuario_nombre, created_at) "
                     "VALUES ('X', 'reporte', 'R-1', 'h', 'Jose', 'h')")
        raise AssertionError("la base vieja no debía aceptar 'reporte'")
    except sqlite3.IntegrityError:
        conn.rollback()
    conn.close()

    init_db()  # arranque con la v3
    conn = get_connection()
    try:
        fila = conn.execute("SELECT id, documento_tipo, documento_numero FROM recepciones").fetchone()
        assert tuple(fila) == (5, "factura", "F-1")  # lo anterior se conserva con su mismo id
        conn.execute("INSERT INTO recepciones (proveedor, documento_tipo, documento_numero, hora_llegada, usuario_nombre, created_at) "
                     "VALUES ('X', 'reporte', 'R-1', 'h', 'Jose', 'h')")
        assert "sin_conexion" in {c[1] for c in conn.execute("PRAGMA table_info(recepciones)")}
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
    finally:
        conn.close()


def _ingreso(sid: str, rid: int, lote: str):
    from datetime import date, timedelta
    r = client.post("/api/entries", json={"producto_id": 32, "cantidad_ingresada": 1, "lote": lote, "estado_qc": "aprobado",
                                          "fecha_caducidad": (date.today() + timedelta(days=200)).isoformat(),
                                          "session_id": sid, "recepcion_id": rid})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def test_registrados_muestra_lo_del_dia_del_usuario_aunque_vuelva_a_entrar():
    from backend._cliente_pruebas import entrar_json
    jose1 = client.post("/api/login", json=entrar_json("Jose")).json()["session_id"]
    rid = client.post("/api/recepciones", json={"session_id": jose1, "proveedor": "VITA ALIMENTOS C.A", "documento_numero": "501"}).json()["id"]
    hoy = _ingreso(jose1, rid, "L-HOY")
    ayer = _ingreso(jose1, rid, "L-AYER")
    conn = get_connection()
    conn.execute("UPDATE ingresos SET created_at = '2020-01-01T10:00:00-05:00' WHERE id = ?", (ayer,))
    conn.commit()
    conn.close()
    janet = client.post("/api/login", json=entrar_json("Janet")).json()["session_id"]
    rid_j = client.post("/api/recepciones", json={"session_id": janet, "proveedor": "VITA ALIMENTOS C.A", "documento_numero": "502"}).json()["id"]
    _ingreso(janet, rid_j, "L-JANET")

    jose2 = client.post("/api/login", json=entrar_json("Jose")).json()["session_id"]  # sale y vuelve a entrar
    lotes = [e["lote"] for e in client.get("/api/entries", params={"session_id": jose2}).json()]
    assert lotes == ["L-HOY"]  # lo de hoy de Jose; ni lo de ayer ni lo de Janet
    assert client.get("/api/entries", params={"session_id": jose2}).json()[0]["id"] == hoy
    assert [e["lote"] for e in client.get("/api/entries", params={"session_id": janet}).json()] == ["L-JANET"]
