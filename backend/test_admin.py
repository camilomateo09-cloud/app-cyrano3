"""v3 · Administración: ingresos por persona y archivos del catálogo (descargar Excel y subirlo)."""

import io
import shutil

from openpyxl import load_workbook

from backend._cliente_pruebas import ClienteConSesion
from backend.database import carpeta_subidos, get_connection, init_db, load_proveedores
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
    conn.execute("INSERT OR REPLACE INTO sesiones (session_id, usuario_nombre, created_at) VALUES (?, 'Camilo', ?)", (ADMIN, ahora_iso()))
    conn.execute("INSERT OR REPLACE INTO sesiones (session_id, usuario_nombre, created_at) VALUES (?, 'Jose', ?)", (OPER, ahora_iso()))
    conn.commit()
    conn.close()


def teardown_function() -> None:
    # Las demás pruebas usan los archivos que vienen con el código: se borra lo subido y se recarga.
    shutil.rmtree(carpeta_subidos(), ignore_errors=True)
    conn = get_connection()
    conn.execute("DELETE FROM proveedores")
    load_proveedores(conn.cursor())
    conn.commit()
    conn.close()
    init_db()


def excel(clave):
    r = client.get(f"/api/admin/archivos/{clave}/excel", headers=H_ADMIN)
    assert r.status_code == 200, r.text
    return load_workbook(io.BytesIO(r.content))


def subir(clave, libro, aplicar=False, nombre="archivo.xlsx"):
    salida = io.BytesIO()
    libro.save(salida)
    return client.post(f"/api/admin/archivos/{clave}", params={"aplicar": aplicar, "nombre": nombre}, content=salida.getvalue(),
                       headers={**H_ADMIN, "Content-Type": "application/octet-stream"})


def test_solo_el_administrador_entra():
    assert client.get("/api/admin/inicio", headers={"X-Session-Id": OPER}).status_code == 403
    assert client.get("/api/admin/archivos", headers={"X-Session-Id": OPER}).status_code == 403
    r = client.get("/api/admin/inicio", headers=H_ADMIN)
    assert r.status_code == 200 and r.json()["productos"] > 1000 and r.json()["proveedores"] > 100


def test_lista_los_archivos_y_descarga_el_excel_con_la_guia():
    lista = client.get("/api/admin/archivos", headers=H_ADMIN).json()
    claves = {a["clave"]: a for a in lista["archivos"]}
    assert set(claves) == {"productos", "proveedores", "producto_proveedor", "controles_calidad"}
    assert claves["productos"]["filas"] == 1417 and claves["productos"]["subido"] is None and lista["usuarios"] == 4
    libro = excel("productos")
    hoja = libro["Datos"]
    assert [c.value for c in hoja[1]][:3] == ["id", "codigo_cyrano", "nombre_producto"] and hoja.max_row == 1418
    assert "Cómo llenar" in libro.sheetnames
    # Los códigos de barras van como texto (no pierden ceros ni pasan a notación científica).
    assert isinstance(hoja.cell(row=2, column=4).value, str) and hoja.cell(row=2, column=4).number_format == "@"


def test_subir_productos_con_una_fila_nueva_al_final():
    libro = excel("productos")
    hoja = libro["Datos"]
    hoja.append(["", "lac901", "Yogur de prueba 1 L", "7861234567898", "vita alimentos c.a", "caja", "", "l", 1, 12, "", ""])
    r = subir("productos", libro)
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["errores"] == [] and d["nuevos"]["cantidad"] == 1 and d["quitados"]["cantidad"] == 0 and d["aplicado"] is False
    assert d["cambiados"]["cantidad"] == 0  # descargar y volver a subir no cambia lo que ya estaba
    assert d["nuevos"]["muestra"] == ["LAC901 YOGUR DE PRUEBA 1 L"]
    # Revisar no cambia nada; al aplicar se guarda y ya se puede escanear.
    assert client.get("/api/products/scan", params={"code": "7861234567898", "session_id": OPER}).json()["productos"] == []
    r = subir("productos", libro, aplicar=True)
    assert r.status_code == 200 and r.json()["aplicado"] is True, r.text
    scan = client.get("/api/products/scan", params={"code": "7861234567898", "session_id": OPER}).json()["productos"]
    assert scan and scan[0]["codigo_cyrano"] == "LAC901" and scan[0]["cantidad_por_caja"] == 12
    lista = {a["clave"]: a for a in client.get("/api/admin/archivos", headers=H_ADMIN).json()["archivos"]}
    assert lista["productos"]["filas"] == 1418 and lista["productos"]["subido"]["usuario"] == "Camilo"
    assert "(subido)" in client.get("/api/admin/catalogo", headers=H_ADMIN).json()["version"]


def test_subir_productos_con_errores_no_guarda():
    libro = excel("productos")
    hoja = libro["Datos"]
    hoja.append(["", "LAC902", "YOGUR MALO", "", "VITA ALIMENTOS C.A", "camion", 1, "l", 0, 2.5, "", ""])
    d = subir("productos", libro, aplicar=True).json()
    assert d["aplicado"] is False
    texto = " | ".join(d["errores"])
    for parte in ("camion", "factor", "entero"):
        assert parte in texto, (parte, texto)


def test_archivo_incompleto_o_con_columnas_cambiadas():
    libro = excel("productos")
    hoja = libro["Datos"]
    hoja.delete_rows(500, 1000)  # como si tuviera un filtro puesto
    d = subir("productos", libro, aplicar=True).json()
    assert d["aplicado"] is False and "parece incompleto" in d["errores"][0]
    libro = excel("proveedores")
    libro["Datos"].cell(row=1, column=1).value = "nombre"
    r = subir("proveedores", libro)
    assert r.status_code == 422 and "Faltan columnas: proveedor" in r.json()["detail"]


def test_subir_proveedores_agrega_al_final_en_mayusculas():
    libro = excel("proveedores")
    libro["Datos"].append(["Distribuidora Andina de Lácteos", None, None])
    d = subir("proveedores", libro, aplicar=True).json()
    assert d["aplicado"] and d["nuevos"]["muestra"] == ["DISTRIBUIDORA ANDINA DE LÁCTEOS"]
    assert "DISTRIBUIDORA ANDINA DE LÁCTEOS" in client.get("/api/proveedores", headers={"X-Session-Id": OPER}).json()
    libro["Datos"].append(["distribuidora andina de lácteos", 0, None])
    d = subir("proveedores", libro).json()
    assert any("repetido" in e for e in d["errores"])


def test_controles_y_csv_de_excel_en_espanol():
    # CSV con «;» y coma decimal, como lo guarda Excel en español.
    csv_texto = "familia;grupo;empaque;sin_humedad;temperatura;aspecto_olor;documentacion\nLAC;Refrigerados;1;1;1;1;1\n"
    r = client.post("/api/admin/archivos/controles_calidad", params={"nombre": "controles.csv"}, content=csv_texto.encode("cp1252"),
                    headers={**H_ADMIN, "Content-Type": "application/octet-stream"})
    assert r.status_code == 200 and any("«*»" in e for e in r.json()["errores"])
    csv_texto += "*;Otros;1;0;0;0;si\n"
    r = client.post("/api/admin/archivos/controles_calidad", params={"nombre": "controles.csv", "aplicar": True}, content=csv_texto.encode("cp1252"),
                    headers={**H_ADMIN, "Content-Type": "application/octet-stream"})
    d = r.json()
    assert r.status_code == 200 and d["errores"] == [] or "parece incompleto" in d["errores"][0]


def test_los_productos_agregados_antes_en_la_app_se_quitan():
    conn = get_connection()
    conn.execute(
        """INSERT INTO productos (id, codigo_cyrano, nombre_producto, proveedor, unidad_llega, cantidad_asociada, unidad_planta,
           factor_conversion, cantidad_por_caja, origen) VALUES (1000100, 'MA2003', 'Manjar de Leche', 'VITA ALIMENTOS C.A', 'unidad', 1, 'paquete', 2.5, 1, 'app')"""
    )
    conn.commit()
    conn.close()
    init_db()
    conn = get_connection()
    assert conn.execute("SELECT COUNT(*) FROM productos WHERE codigo_cyrano = 'MA2003'").fetchone()[0] == 0
    conn.close()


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
    r = client.get("/api/admin/personas", params={"desde": hoy, "hasta": hoy}, headers=H_ADMIN)
    assert r.status_code == 200, r.text
    datos = r.json()
    assert datos["ingresos"] == 3 and [p["usuario"] for p in datos["personas"]] == ["Jose", "Janet"]
    assert datos["personas"][0]["ingresos"] == 2 and datos["personas"][0]["cuarentena"] == 1
    d = client.get("/api/admin/personas/Jose", params={"desde": hoy, "hasta": hoy}, headers=H_ADMIN).json()
    assert d["totales"] == {"ingresos": 2, "aprobados": 1, "cuarentena": 1, "rechazados": 0, "anulados": 0}
    assert d["recepciones"][0]["proveedor"] == "HAYFI S.A" and len(d["recepciones"][0]["ingresos"]) == 2
    assert client.get("/api/admin/personas", params={"desde": "2020-02-30"}, headers=H_ADMIN).status_code == 422


def test_ingresos_por_persona_en_un_rango_de_fechas():
    conn = get_connection()
    pid = conn.execute("SELECT id FROM productos WHERE codigo_cyrano = 'CAR017' LIMIT 1").fetchone()[0]
    for creado, usuario in (("2026-11-28T09:00:00-05:00", "Jose"), ("2026-11-30T10:00:00-05:00", "Jose"),
                            ("2026-12-01T11:00:00-05:00", "Janet"), ("2026-12-05T08:00:00-05:00", "Jose")):
        conn.execute(
            """INSERT INTO ingresos (producto_id, nombre_producto, codigo_cyrano, cantidad_ingresada, unidad_llega, cantidad_convertida,
               unidad_planta, lote, fecha_caducidad, estado_qc, usuario_nombre, created_at)
               VALUES (?, 'JAMON SERRANO 100 GR MPR', 'CAR017', 1, 'unidad', 0.1, 'kg', 'L-1', '2027-05-31', 'aprobado', ?, ?)""",
            (pid, usuario, creado),
        )
    conn.commit()
    conn.close()
    d = client.get("/api/admin/personas", params={"desde": "2026-11-28", "hasta": "2026-12-01"}, headers=H_ADMIN).json()
    assert d["ingresos"] == 3 and {p["usuario"]: (p["ingresos"], p["dias"]) for p in d["personas"]} == {"Jose": (2, 2), "Janet": (1, 1)}
    det = client.get("/api/admin/personas/Jose", params={"desde": "2026-11-28", "hasta": "2026-12-01"}, headers=H_ADMIN).json()
    assert det["totales"]["ingresos"] == 2 and [g["fecha"] for g in det["recepciones"]] == ["2026-11-28", "2026-11-30"]
    r = client.get("/api/admin/personas", params={"desde": "2026-12-05", "hasta": "2026-12-01"}, headers=H_ADMIN)
    assert r.status_code == 422 and "anterior" in r.json()["detail"]
