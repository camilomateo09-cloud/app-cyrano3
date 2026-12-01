"""v3: las etiquetas se imprimen solo en la Zebra ZD230, del tamaño del rollo, una sola vez por producto."""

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


def test_no_hay_hoja_a4_y_el_formato_es_el_de_la_zebra():
    sid, _ = _producto()
    assert client.post("/api/etiquetas/hoja", json={"entries": []}, headers={"X-Session-Id": sid}).status_code in (404, 405)
    f = client.get("/api/etiquetas/formato", headers={"X-Session-Id": sid}).json()
    assert f == {"ancho_mm": 101.6, "alto_mm": 50.8, "impresora": "Zebra ZD230"}


def test_zpl_del_tamano_del_rollo_y_dentro_del_ancho_de_la_zd230(monkeypatch):
    from backend.printer import build_label_zpl
    zpl = build_label_zpl("MT041", "ACEITE DESMOLDANTE", "L-1", "2027-05-31", 2)
    assert "^PW812" in zpl and "^LL406" in zpl and "^PQ2" in zpl  # 4 × 2" a 203 dpi
    monkeypatch.setenv("ZEBRA_ANCHO_MM", "100")
    monkeypatch.setenv("ZEBRA_ALTO_MM", "50")
    assert "^PW799" in build_label_zpl("A", "B", "C", "D") and "^LL400" in build_label_zpl("A", "B", "C", "D")
    monkeypatch.setenv("ZEBRA_ANCHO_MM", "150")  # más ancho que lo que imprime la ZD230: se limita a 104 mm
    assert "^PW831" in build_label_zpl("A", "B", "C", "D")


def test_otro_operador_no_imprime_lo_ajeno_y_rechazado_no_se_etiqueta(monkeypatch):
    monkeypatch.setattr(main, "send_zpl", lambda zpl: None)
    _, eid = _producto("Jose", "802")
    janet = client.post("/api/login", json=entrar_json("Janet")).json()["session_id"]
    r = client.post("/api/print/label", json={"entry_id": eid}, headers={"X-Session-Id": janet})
    assert r.status_code == 403 and "Solo quien registró" in r.json()["detail"]
    sid, rech = _producto("David", "803", estado="rechazado")
    r = client.post("/api/print/label", json={"entry_id": rech}, headers={"X-Session-Id": sid})
    assert r.status_code == 422 and "rechazado" in r.json()["detail"]


def test_etiqueta_centrada_y_con_quien_recibio(monkeypatch):
    from backend.printer import build_label_zpl
    zpl = build_label_zpl("MT041", "ACEITE DESMOLDANTE", "L-1", "2027-05-31", 1, usuario="Jose")
    assert "Recibió: Jose" in zpl
    assert zpl.count(",0,C^") == 3  # nombre, código/lote y caducidad/usuario centrados
    # el código de barras queda en la mitad: (812 − ancho) / 2, con Code 128 B de 5 caracteres y módulo 3
    ancho = (11 * (5 + 2) + 13) * 3
    assert f"^FO{(812 - ancho) // 2},166^BY3" in zpl
    enviados = []
    monkeypatch.setattr(main, "send_zpl", lambda z: enviados.append(z))
    sid, eid = _producto("David", "804")
    assert client.post("/api/print/label", json={"entry_id": eid}, headers={"X-Session-Id": sid}).status_code == 200
    assert "Recibió: David" in enviados[0]

