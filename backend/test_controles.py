"""v3: los controles de calidad salen según la familia del producto y lo que aplica es obligatorio."""

import os
from datetime import date, timedelta

import pytest

from backend._cliente_pruebas import ClienteConSesion, entrar_json
from backend.controles import controles_de, familia_de
from backend.database import INSUMOS_DIR, get_connection, init_db
from backend.main import app

client = ClienteConSesion(app)
CAD = (date.today() + timedelta(days=200)).isoformat()


@pytest.fixture(autouse=True)
def tabla_real(monkeypatch):
    monkeypatch.setenv("CYRANO_CONTROLES_CSV", str(INSUMOS_DIR / "controles_calidad.csv"))
    init_db()
    conn = get_connection()
    for t in ("ingresos", "recepciones", "pendientes"):
        conn.execute(f"DELETE FROM {t}")
    conn.commit()
    conn.close()


def _producto_de(familia: str) -> int:
    conn = get_connection()
    try:
        return conn.execute("SELECT id FROM productos WHERE codigo_cyrano LIKE ? ORDER BY id", (familia + "%",)).fetchone()[0]
    finally:
        conn.close()


def _alta(pid: int, numero: str, **qc):
    sid = client.post("/api/login", json=entrar_json("Jose")).json()["session_id"]
    abierta = client.get("/api/recepciones/abierta", params={"session_id": sid}).json()
    rid = abierta["id"] if abierta else client.post(
        "/api/recepciones", json={"session_id": sid, "proveedor": "VITA ALIMENTOS C.A", "documento_numero": numero}).json()["id"]
    datos = {"producto_id": pid, "cantidad_ingresada": 1, "lote": "L-QC", "fecha_caducidad": CAD, "session_id": sid,
             "recepcion_id": rid, "estado_qc": "aprobado", **qc}
    return client.post("/api/entries", json=datos)


def test_familia_y_controles():
    assert familia_de("LAC041") == "LAC" and familia_de("F12") == "F"
    assert controles_de("LAC003")["puntos"] == ["empaque", "sin_humedad", "temperatura", "aspecto_olor", "documentacion"]
    assert "temperatura" not in controles_de("CHO010")["puntos"]
    assert controles_de("UMK001")["puntos"] == ["empaque"]
    assert controles_de("ZZZ9")["grupo"] == "Familia nueva o sin clasificar"


def test_lacteo_pide_temperatura_y_todos_los_puntos_para_aprobar():
    pid = _producto_de("LAC")
    sin_temp = _alta(pid, "301", empaque_ok=True, sin_humedad=True, temperatura_ok=True, aspecto_olor_ok=True, documentacion_proveedor_ok=True)
    assert sin_temp.status_code == 422 and "temperatura de recepción" in sin_temp.json()["detail"]
    falta = _alta(pid, "302", temperatura_recepcion=4.0, empaque_ok=True)
    assert falta.status_code == 422 and "Sin humedad" in falta.json()["detail"] and "Temperatura OK" in falta.json()["detail"]
    ok = _alta(pid, "303", temperatura_recepcion=4.0, empaque_ok=True, sin_humedad=True, temperatura_ok=True,
               aspecto_olor_ok=True, documentacion_proveedor_ok=True)
    assert ok.status_code == 200, ok.text


def test_cuarentena_no_exige_marcar_pero_si_la_temperatura():
    pid = _producto_de("CAR")
    r = _alta(pid, "304", estado_qc="cuarentena", motivo_qc="Temperatura alta", temperatura_recepcion=12.0)
    assert r.status_code == 200, r.text
    r = _alta(pid, "305", estado_qc="cuarentena", motivo_qc="Temperatura alta")
    assert r.status_code == 422


def test_utensilio_solo_empaque():
    pid = _producto_de("UMK")
    assert _alta(pid, "306").status_code == 422
    assert _alta(pid, "307", empaque_ok=True).status_code == 200


def test_la_app_recibe_la_tabla():
    sid = client.post("/api/login", json=entrar_json("Jose")).json()["session_id"]
    t = client.get("/api/calidad/controles", headers={"X-Session-Id": sid}).json()
    assert t["familias"]["CAR"]["puntos"][2] == "temperatura" and t["defecto"]["puntos"] == ["empaque"]
    assert t["nombres"]["documentacion"] == "Documentación proveedor OK"
