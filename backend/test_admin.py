"""v3 · Administración: ingresos por persona, productos y proveedores agregados en la app."""

import backend.database as database
from backend._cliente_pruebas import ClienteConSesion
from backend.database import get_connection, init_db
from backend.main import ahora_iso, app

client = ClienteConSesion(app)
ADMIN = "sesion-admin-v3"
OPER = "sesion-oper-v3"
H_ADMIN = {"X-Session-Id": ADMIN}


def setup_function() -> None:
    init_db()
    conn = get_connection()
    for tabla in ("ingresos", "recepciones", "pendientes"):
        conn.execute(f"DELETE FROM {tabla}")
    conn.execute("DELETE FROM productos WHERE origen = 'app'")
    conn.execute("DELETE FROM proveedores WHERE origen = 'app'")
    conn.execute("INSERT OR REPLACE INTO sesiones (session_id, usuario_nombre, created_at) VALUES (?, 'Camilo', ?)", (ADMIN, ahora_iso()))
    conn.execute("INSERT OR REPLACE INTO sesiones (session_id, usuario_nombre, created_at) VALUES (?, 'Jose', ?)", (OPER, ahora_iso()))
    conn.commit()
    conn.close()


def nuevo(**cambios):
    datos = {
        "codigo_cyrano": "LAC901", "nombre_producto": "Yogur de prueba 1 L", "proveedor": "vita alimentos c.a",
        "codigo_barra": "", "unidad_planta": "l", "factor_conversion": 1,
        "presentaciones": [{"unidad_llega": "unidad", "cantidad_por_caja": 1}, {"unidad_llega": "caja", "cantidad_por_caja": 12}],
    }
    datos.update(cambios)
    return datos


def test_solo_el_administrador_entra():
    r = client.get("/api/admin/inicio", headers={"X-Session-Id": OPER})
    assert r.status_code == 403
    r = client.get("/api/admin/inicio", headers=H_ADMIN)
    assert r.status_code == 200 and r.json()["productos"] > 1000 and r.json()["proveedores"] > 100


def test_agregar_producto_con_presentaciones_y_se_puede_escanear_y_buscar():
    r = client.post("/api/admin/productos", json=nuevo(codigo_barra="7861234567898"), headers=H_ADMIN)
    assert r.status_code == 200, r.text
    p = r.json()["producto"]
    assert p["codigo_cyrano"] == "LAC901" and p["origen"] == "app" and p["proveedor"] == "VITA ALIMENTOS C.A"
    assert p["presentaciones"] == [{"unidad_llega": "unidad", "cantidad_por_caja": 1}, {"unidad_llega": "caja", "cantidad_por_caja": 12}]
    # Ya lo encuentra quien recibe (por código de barras y por nombre).
    scan = client.get("/api/products/scan", params={"code": "7861234567898", "session_id": OPER})
    assert scan.status_code == 200 and any(x["codigo_cyrano"] == "LAC901" for x in scan.json()["productos"]), scan.text
    lista = client.get("/api/admin/productos", headers=H_ADMIN).json()
    assert lista["productos"][0]["codigo_cyrano"] == "LAC901" and lista["agregados_app"] == 1
    assert client.get("/api/admin/productos", params={"q": "yogur prueba"}, headers=H_ADMIN).json()["productos"][0]["codigo_cyrano"] == "LAC901"
    # El catálogo del equipo cambia de huella para que el EDA52 lo baje.
    conn = get_connection()
    huella = database.huella_equipo(conn)
    conn.close()
    assert "|app:1:" in huella.replace("|app:2:", "|app:1:")


def test_validaciones_del_producto():
    casos = [
        (nuevo(codigo_cyrano="LAC-9"), "letras y después números"),
        (nuevo(codigo_cyrano="CAR017"), "ya existe"),
        (nuevo(proveedor="PROVEEDOR QUE NO EXISTE"), "Agrégalo primero"),
        (nuevo(codigo_barra="7861234567890"), "debería ser 8"),
        (nuevo(codigo_barra="8410783306916"), "ya es de CAR017"),
        (nuevo(factor_conversion=0), "cuántos litros tiene 1 unidad"),
        (nuevo(unidad_planta="kg", factor_conversion=None), "cuánto pesa 1 unidad en kg"),
        (nuevo(presentaciones=[]), "al menos una"),
        (nuevo(presentaciones=[{"unidad_llega": "camion", "cantidad_por_caja": 1}]), "no es una unidad"),
        (nuevo(presentaciones=[{"unidad_llega": "caja", "cantidad_por_caja": 2.5}]), "entero"),
        (nuevo(presentaciones=[{"unidad_llega": "caja", "cantidad_por_caja": 6}, {"unidad_llega": "caja", "cantidad_por_caja": 6}]), "repetida"),
    ]
    for datos, texto in casos:
        r = client.post("/api/admin/productos", json=datos, headers=H_ADMIN)
        assert r.status_code in (409, 422) and texto in r.json()["detail"], (texto, r.text)


def test_editar_y_quitar_solo_los_de_la_app():
    assert client.post("/api/admin/productos", json=nuevo(), headers=H_ADMIN).status_code == 200
    r = client.put("/api/admin/productos/LAC901", json=nuevo(nombre_producto="Yogur natural 1 L",
                   presentaciones=[{"unidad_llega": "caja", "cantidad_por_caja": 6}]), headers=H_ADMIN)
    assert r.status_code == 200, r.text
    assert r.json()["producto"]["nombre_producto"] == "YOGUR NATURAL 1 L"  # siempre en mayúsculas
    assert r.json()["producto"]["presentaciones"] == [{"unidad_llega": "caja", "cantidad_por_caja": 6}]
    # Los del Excel no se editan ni se quitan desde la app.
    r = client.put("/api/admin/productos/CAR017", json=nuevo(codigo_cyrano="CAR017"), headers=H_ADMIN)
    assert r.status_code == 409 and "Excel" in r.json()["detail"]
    assert client.delete("/api/admin/productos/CAR017", headers=H_ADMIN).status_code == 409
    assert client.delete("/api/admin/productos/LAC901", headers=H_ADMIN).status_code == 200
    assert client.get("/api/admin/productos/LAC901", headers=H_ADMIN).status_code == 404


def test_al_recargar_el_excel_se_conservan_los_de_la_app():
    assert client.post("/api/admin/productos", json=nuevo(), headers=H_ADMIN).status_code == 200
    conn = get_connection()
    conn.execute("UPDATE catalogo_version SET huella = 'otra' WHERE id = 1")  # fuerza a releer el Excel
    conn.commit()
    conn.close()
    assert client.post("/api/admin/reload", headers=H_ADMIN).status_code == 200
    p = client.get("/api/admin/productos/LAC901", headers=H_ADMIN)
    assert p.status_code == 200 and len(p.json()["presentaciones"]) == 2
    assert client.get("/api/admin/catalogo", headers=H_ADMIN).json()["productos_app"] == 1


def test_proveedores_nuevo_igual_y_parecido():
    r = client.post("/api/admin/proveedores", json={"nombre": "Distribuidora Andina de Lácteos"}, headers=H_ADMIN)
    assert r.status_code == 200 and r.json()["nombre"] == "DISTRIBUIDORA ANDINA DE LÁCTEOS"
    assert "DISTRIBUIDORA ANDINA DE LÁCTEOS" in client.get("/api/proveedores", headers={"X-Session-Id": OPER}).json()
    # Igual (aunque cambie S.A. / mayúsculas): no se duplica.
    r = client.post("/api/admin/proveedores", json={"nombre": "Vita Alimentos"}, headers=H_ADMIN)
    assert r.status_code == 409 and r.json()["detail"]["tipo"] == "existe"
    # Parecido: avisa, y con confirmar se guarda igual.
    r = client.post("/api/admin/proveedores", json={"nombre": "Distribuidora Andina Lacteo"}, headers=H_ADMIN)
    assert r.status_code == 409 and r.json()["detail"]["tipo"] == "parecido"
    assert client.post("/api/admin/proveedores", json={"nombre": "Distribuidora Andina Lacteo", "confirmar": True}, headers=H_ADMIN).status_code == 200
    lista = client.get("/api/admin/proveedores", headers=H_ADMIN).json()
    assert lista["agregados_app"] == 2 and lista["proveedores"][0]["origen"] == "app"


def test_ingresos_por_persona_y_detalle():
    hoy = ahora_iso()[:10]
    conn = get_connection()
    conn.execute(
        "INSERT INTO recepciones (proveedor, documento_tipo, documento_numero, hora_llegada, usuario_nombre, created_at) VALUES ('HAYFI S.A', 'reporte', '457', ?, 'Jose', ?)",
        (ahora_iso(), ahora_iso()),
    )
    rec = conn.execute("SELECT id FROM recepciones").fetchone()[0]
    pid = conn.execute("SELECT id FROM productos WHERE codigo_cyrano = 'CAR017' LIMIT 1").fetchone()[0]
    for estado, motivo, usuario in (("aprobado", "", "Jose"), ("cuarentena", "Empaque dañado", "Jose"), ("aprobado", "", "Janet")):
        conn.execute(
            """INSERT INTO ingresos (producto_id, nombre_producto, codigo_cyrano, cantidad_ingresada, unidad_llega, cantidad_convertida,
               unidad_planta, lote, fecha_caducidad, estado_qc, motivo_qc, usuario_nombre, recepcion_id, created_at)
               VALUES (?, 'JAMON SERRANO 100 GR MPR', 'CAR017', 2, 'unidad', 0.2, 'kg', 'L-1', '2027-05-31', ?, ?, ?, ?, ?)""",
            (pid, estado, motivo, usuario, rec, ahora_iso()),
        )
    conn.commit()
    conn.close()
    r = client.get("/api/admin/personas", params={"fecha": hoy}, headers=H_ADMIN)
    assert r.status_code == 200, r.text
    datos = r.json()
    assert datos["ingresos"] == 3 and [p["usuario"] for p in datos["personas"]] == ["Jose", "Janet"]
    assert datos["personas"][0]["ingresos"] == 2 and datos["personas"][0]["cuarentena"] == 1
    d = client.get("/api/admin/personas/Jose", params={"fecha": hoy}, headers=H_ADMIN).json()
    assert d["totales"] == {"ingresos": 2, "aprobados": 1, "cuarentena": 1, "rechazados": 0, "anulados": 0}
    assert d["recepciones"][0]["proveedor"] == "HAYFI S.A" and len(d["recepciones"][0]["ingresos"]) == 2
    assert client.get("/api/admin/personas", params={"fecha": "2020-02-30"}, headers=H_ADMIN).status_code == 422


def test_contado_por_unidades_vale_1_y_nombre_en_mayusculas():
    r = client.post("/api/admin/productos", json=nuevo(codigo_cyrano="MA2003", nombre_producto="Manjar de Leche", unidad_planta="paquete",
                    factor_conversion=2.5, presentaciones=[{"unidad_llega": "unidad", "cantidad_por_caja": 1}]), headers=H_ADMIN)
    assert r.status_code == 200, r.text
    p = r.json()["producto"]
    assert p["nombre_producto"] == "MANJAR DE LECHE" and p["factor_conversion"] == 1.0


def teardown_module() -> None:
    # Las demás pruebas cuentan el catálogo del Excel: se quitan los agregados aquí.
    conn = get_connection()
    conn.execute("DELETE FROM productos WHERE origen = 'app'")
    conn.execute("DELETE FROM proveedores WHERE origen = 'app'")
    conn.execute("DELETE FROM producto_proveedor WHERE entradas = 0 AND ultima_entrada IS NULL")
    conn.commit()
    conn.close()
