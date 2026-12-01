"""v3: la app es una PWA instalable (manifiesto, íconos y service worker)."""

from fastapi.testclient import TestClient

from backend.main import app

client = TestClient(app)


def test_manifiesto_e_iconos():
    m = client.get("/manifest.json")
    assert m.status_code == 200
    datos = m.json()
    assert datos["short_name"] == "Cyrano Recepción" and datos["display"] == "standalone" and datos["start_url"] == "/"
    tamanos = {i["sizes"] for i in datos["icons"]}
    assert {"192x192", "512x512"} <= tamanos and any(i["purpose"] == "maskable" for i in datos["icons"])
    for icono in datos["icons"]:
        r = client.get(icono["src"])
        assert r.status_code == 200 and r.headers["content-type"] == "image/png"


def test_la_pagina_enlaza_el_manifiesto_y_hay_service_worker():
    html = client.get("/").text
    assert '<link rel="manifest" href="/manifest.json"' in html and 'name="theme-color"' in html
    assert client.get("/sw.js").status_code == 200
