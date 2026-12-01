"""v3: la base va al disco de Railway cuando hay uno, y la app avisa si no lo hay."""

from pathlib import Path

import backend.database as database

VARIABLES = ("CYRANO_DB_PATH", "RAILWAY_VOLUME_MOUNT_PATH", "RAILWAY_ENVIRONMENT", "VERCEL")


def _entorno(monkeypatch, **variables):
    for nombre in VARIABLES:
        monkeypatch.delenv(nombre, raising=False)
    for nombre, valor in variables.items():
        monkeypatch.setenv(nombre, valor)
    ruta = database._resolve_db_path()
    monkeypatch.setattr(database, "DB_PATH", ruta)  # se restaura solo al terminar la prueba
    return ruta


def test_con_disco_de_railway_la_base_va_al_disco(monkeypatch, tmp_path):
    ruta = _entorno(monkeypatch, RAILWAY_ENVIRONMENT="production", RAILWAY_VOLUME_MOUNT_PATH=str(tmp_path / "data"))
    assert ruta == tmp_path / "data" / "cyrano.db"
    assert database.base_persistente() is True
    database.get_connection().close()  # crea la carpeta del disco si hace falta
    assert ruta.exists()


def test_railway_sin_disco_avisa_que_se_borra(monkeypatch):
    _entorno(monkeypatch, RAILWAY_ENVIRONMENT="production")
    assert database.base_persistente() is False


def test_vercel_sigue_en_tmp(monkeypatch):
    assert _entorno(monkeypatch, VERCEL="1") == Path("/tmp/cyrano.db")
    assert database.base_persistente() is False


def test_en_el_computador_queda_en_la_carpeta(monkeypatch):
    assert _entorno(monkeypatch) == database.ROOT_DIR / "cyrano.db"
    assert database.base_persistente() is True


def test_health_dice_si_los_datos_quedan_guardados():
    from backend._cliente_pruebas import ClienteConSesion
    from backend.main import app
    respuesta = ClienteConSesion(app).get("/api/health").json()
    assert respuesta["status"] == "ok" and "datos_guardados" in respuesta
