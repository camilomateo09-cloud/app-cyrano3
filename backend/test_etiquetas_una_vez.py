"""v3: las etiquetas de cada producto se imprimen una sola vez (Zebra u hoja A4)."""

from datetime import date, timedelta

import backend.main as main
from backend._cliente_pruebas import ClienteConSesion, entrar_json
from backend.database import get_connection, init_db
from backend.main import app

client = ClienteConSesion(app)
CAD = (date.today() + timedelta(days=200)).isoformat()


def setup_function() -> None:
    init_db()
    conn = get_connection()
    for tabla in ("ingresos", "recepciones", "pendientes"):
        conn.execute(f"DELETE FROM {tabla}")
    conn.commit()
    conn.close()


def _producto(nombre: str = "Jose", numero: str = "801", estado: str = "aprobado") -> tuple[str, int]:
    sid = client.post("/api/login", json=entrar_json(nombre)).json()["session_id"]
    rid = client.post("/api/recepciones", json={"session_id": sid, "proveedor": "VITA ALIMENTOS C.A", "documento_numero": numero}).json()["id"]
    datos = {"producto_id": 32, "cantidad_ingresada": 2, "lote": "L-ET", "fecha_caducidad": CAD, "estado_qc": estado,
             "session_id": sid, "recepcion_id": rid}
    if estado != "aprobado":
        datos["motivo_qc"] = "Humedad en la caja"
    r = client.post("/api/entries", json=datos)
    assert r.status_code == 200, r.text
    return sid, r.json()["id"]


def test_zebra_imprime_una_vez_y_queda_marcado(monkeypatch):
    enviados = []
    monkeypatch.setattr(main, "send_zpl", lambda zpl: enviados.append(zpl))
    sid, eid = _producto()
    r = client.post("/api/print/label", json={"entry_id": eid, "cantidad": 2}, headers={"X-Session-Id": sid})
    assert r.status_code == 200 and r.json()["etiqueta_medio"] == "zebra" and r.json()["etiqueta_impresa_por"] == "Jose"
    otra = client.post("/api/print/label", json={"entry_id": eid, "cantidad": 2}, headers={"X-Session-Id": sid})
    assert otra.status_code == 409 and "ya se imprimieron" in otra.json()["detail"]
    assert len(enviados) == 1
    fila = client.get("/api/entries", params={"session_id": sid}).json()[0]
    assert fila["etiqueta_impresa_at"] and fila["etiqueta_cantidad"] == 2


def test_si_la_zebra_falla_se_puede_intentar_de_nuevo(monkeypatch):
    def falla(zpl):
        raise OSError("sin impresora")
    monkeypatch.setattr(main, "send_zpl", falla)
    sid, eid = _producto()
    assert client.post("/api/print/label", json={"entry_id": eid}, headers={"X-Session-Id": sid}).status_code == 502
    fila = client.get("/api/entries", params={"session_id": sid}).json()[0]
    assert fila["etiqueta_impresa_at"] is None  # no quedó marcado
    monkeypatch.setattr(main, "send_zpl", lambda zpl: None)
    assert client.post("/api/print/label", json={"entry_id": eid}, headers={"X-Session-Id": sid}).status_code == 200


def test_hoja_a4_marca_y_no_repite():
    sid, eid = _producto()
    r = client.post("/api/etiquetas/hoja", json={"entries": [{"entry_id": eid, "cantidad": 3}]}, headers={"X-Session-Id": sid})
    assert r.status_code == 200 and [m["entry_id"] for m in r.json()["marcados"]] == [eid]
    again = client.post("/api/etiquetas/hoja", json={"entries": [{"entry_id": eid, "cantidad": 3}]}, headers={"X-Session-Id": sid}).json()
    assert again["marcados"] == [] and "ya se imprimieron" in again["omitidos"][0]["motivo"]
    assert client.post("/api/print/label", json={"entry_id": eid}, headers={"X-Session-Id": sid}).status_code == 409


def test_otro_operador_no_imprime_lo_ajeno_y_rechazado_no_se_etiqueta():
    _, eid = _producto("Jose", "802")
    janet = client.post("/api/login", json=entrar_json("Janet")).json()["session_id"]
    r = client.post("/api/etiquetas/hoja", json={"entries": [{"entry_id": eid}]}, headers={"X-Session-Id": janet}).json()
    assert r["marcados"] == [] and "Solo quien registró" in r["omitidos"][0]["motivo"]
    sid, rech = _producto("David", "803", estado="rechazado")
    r = client.post("/api/etiquetas/hoja", json={"entries": [{"entry_id": rech}]}, headers={"X-Session-Id": sid}).json()
    assert r["marcados"] == [] and "rechazado" in r["omitidos"][0]["motivo"]
