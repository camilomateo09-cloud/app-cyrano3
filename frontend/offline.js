/* P15 · Trabajo sin conexión: lo que el EDA52 necesita para seguir sin red.
 *
 * - Lector GS1-128 (copia del de backend/gs1.py; las pruebas comparan los dos).
 * - Búsqueda en el catálogo guardado en el equipo (por código, GS1 y nombre), con la misma
 *   lógica que el servidor (/api/products/scan y /api/search).
 * - Guardado en el equipo (localStorage) del catálogo y del trabajo de cada usuario:
 *   recepción, pendientes y la cola de cambios por enviar.
 *
 * No toca la pantalla: app.js lo usa a través de window.CyranoOffline.
 */
(function (global) {
  "use strict";

  // ---------- GS1-128 (igual que backend/gs1.py) ----------
  const GS = "\x1d";
  const FIJOS = { "00": 18, "01": 14, "02": 14, "11": 6, "12": 6, "13": 6, "15": 6, "16": 6, "17": 6, "20": 2 };
  const VARIABLES = { "10": 20, "21": 20, "22": 20, "30": 8, "37": 8, "90": 30, "91": 90, "92": 90, "93": 90,
    "94": 90, "95": 90, "96": 90, "97": 90, "98": 90, "99": 90 };
  const VARIABLES_3 = { "240": 30, "241": 30, "250": 30, "251": 30, "400": 30, "401": 30, "410": 13, "420": 20 };
  const FECHAS = ["11", "12", "13", "15", "16", "17"];

  function fechaGs1(aammdd) {
    if (!/^\d{6}$/.test(aammdd || "") || aammdd === "000000") return null;
    const anio = 2000 + Number(aammdd.slice(0, 2));
    const mes = Number(aammdd.slice(2, 4));
    let dia = Number(aammdd.slice(4, 6));
    if (mes < 1 || mes > 12) return null;
    const ultimo = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
    if (dia === 0) dia = ultimo;
    if (dia < 1 || dia > ultimo) return null;
    return `${anio}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
  }

  function leerCampos(texto) {
    const campos = {};
    if (texto.includes("(")) {
      const re = /\((\d{2,4})\)([^()]*)/g;
      let m;
      while ((m = re.exec(texto))) campos[m[1]] = m[2].trim();
      return campos;
    }
    let pos = 0;
    while (pos < texto.length) {
      if (texto[pos] === GS) { pos += 1; continue; }
      const dos = texto.slice(pos, pos + 2);
      const tres = texto.slice(pos, pos + 3);
      const cuatro = texto.slice(pos, pos + 4);
      let ia; let largo; let fijo;
      if (/^3[1-6]\d\d$/.test(cuatro)) { ia = cuatro; largo = 6; fijo = true; }
      else if (dos in FIJOS) { ia = dos; largo = FIJOS[dos]; fijo = true; }
      else if (tres in VARIABLES_3) { ia = tres; largo = VARIABLES_3[tres]; fijo = false; }
      else if (dos in VARIABLES) { ia = dos; largo = VARIABLES[dos]; fijo = false; }
      else break; // IA desconocido: se deja de leer
      pos += ia.length;
      if (fijo) {
        campos[ia] = texto.slice(pos, pos + largo);
        pos += largo;
      } else {
        let fin = texto.indexOf(GS, pos);
        if (fin === -1) fin = texto.length;
        campos[ia] = texto.slice(pos, fin).slice(0, largo);
        pos = fin;
      }
    }
    return campos;
  }

  function leerGs1(codigo) {
    let texto = String(codigo || "").trim();
    for (const prefijo of ["]C1", "]d2", "]Q3"]) {
      if (texto.startsWith(prefijo)) texto = texto.slice(prefijo.length);
    }
    if (texto.length <= 14 || !["01", "02", "(01)", "(02)"].some((p) => texto.startsWith(p))) return null;
    const campos = leerCampos(texto);
    const gtin = campos["01"] || campos["02"];
    if (!gtin || !/^\d{14}$/.test(gtin)) return null;
    if (!texto.includes(GS) && !texto.includes("(")) {
      for (const iaVar of ["10", "21"]) {
        const valor = campos[iaVar] || "";
        const m = /^(.+?)(1[1-7])(\d{6})$/.exec(valor);
        if (m && FECHAS.includes(m[2]) && !(m[2] in campos) && fechaGs1(m[3])) {
          campos[iaVar] = m[1];
          campos[m[2]] = m[3];
        }
      }
    }
    let caducidad = null; let fuente = null;
    for (const ia of ["17", "15"]) {
      if (fechaGs1(campos[ia] || "")) { caducidad = fechaGs1(campos[ia]); fuente = ia; break; }
    }
    return { gtin, lote: (campos["10"] || "").trim() || null, caducidad, caducidad_fuente: fuente, campos };
  }

  function gtinsEquivalentes(gtin) {
    const opciones = [gtin];
    let recortado = gtin;
    while (recortado.startsWith("0") && recortado.length > 12) {
      recortado = recortado.slice(1);
      opciones.push(recortado);
    }
    return opciones;
  }

  function digitoGs1(cuerpo) {
    let suma = 0;
    [...cuerpo].reverse().forEach((c, i) => { suma += Number(c) * (i % 2 === 0 ? 3 : 1); });
    return (10 - (suma % 10)) % 10;
  }

  // true / false si el código trae un GTIN; null si no es GS1 (p. ej. un código interno).
  function digitoValido(codigo) {
    const c = String(codigo || "").trim();
    let gtin = null;
    if (/^\d+$/.test(c) && [8, 12, 13, 14].includes(c.length)) gtin = c;
    else if (c.length > 16) { const g = leerGs1(c); gtin = g ? g.gtin : null; }
    if (!gtin) return null;
    return digitoGs1(gtin.slice(0, -1)) === Number(gtin.slice(-1));
  }

  // ---------- Catálogo guardado en el equipo ----------
  const CLAVE_CATALOGO = "cyrano.catalogo.v1";
  let catalogo = null; // { huella, version, productos, proveedores, guardado_at }

  function normalizar(texto) {
    return String(texto ?? "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
  }
  function normalizarNombre(nombre) {
    return String(nombre || "").toUpperCase().split(/\s+/).filter(Boolean).join(" ");
  }

  function guardarCatalogo(datos) {
    catalogo = { ...datos, guardado_at: new Date().toISOString() };
    try { localStorage.setItem(CLAVE_CATALOGO, JSON.stringify(catalogo)); return true; } catch (e) { return false; }
  }
  function cargarCatalogo() {
    if (catalogo) return catalogo;
    try { catalogo = JSON.parse(localStorage.getItem(CLAVE_CATALOGO) || "null"); } catch (e) { catalogo = null; }
    return catalogo;
  }
  function huellaCatalogo() { const c = cargarCatalogo(); return c ? c.huella : ""; }
  function hayCatalogo() { const c = cargarCatalogo(); return Boolean(c && c.productos && c.productos.length); }

  function marcarProveedor(productos, proveedorRecepcion) {
    const c = cargarCatalogo() || {};
    const objetivo = normalizarNombre(proveedorRecepcion);
    return productos.map((p) => {
      const lista = (c.proveedores || {})[p.codigo_cyrano] || [];
      return {
        ...p,
        proveedores: lista.slice(0, 3),
        del_proveedor: lista.length && objetivo ? lista.some((x) => normalizarNombre(x) === objetivo) : null,
      };
    });
  }

  // Igual que /api/products/scan: el código tal cual; si no, por el GTIN de un GS1-128.
  function buscarPorCodigo(code, proveedorRecepcion) {
    const c = cargarCatalogo();
    const codigo = String(code || "").trim();
    const gs1 = leerGs1(codigo);
    let filas = [];
    if (c) {
      filas = c.productos.filter((p) => p.codigo_barra === codigo);
      if (!filas.length && gs1) {
        const opciones = gtinsEquivalentes(gs1.gtin);
        filas = c.productos.filter((p) => opciones.includes(p.codigo_barra)
          || String(p.codigo_barra || "").startsWith(`01${gs1.gtin}`) || String(p.codigo_barra || "").startsWith(`02${gs1.gtin}`));
      }
    }
    const vistos = new Set();
    const productos = [];
    filas.forEach((p) => {
      const clave = [p.codigo_cyrano, p.unidad_llega, p.cantidad_por_caja, p.factor_conversion].join("|");
      if (!vistos.has(clave)) { vistos.add(clave); productos.push({ ...p }); }
    });
    const datos = gs1 && (gs1.lote || gs1.caducidad)
      ? { gtin: gs1.gtin, lote: gs1.lote, caducidad: gs1.caducidad, caducidad_fuente: gs1.caducidad_fuente } : null;
    return { productos: marcarProveedor(productos, proveedorRecepcion), gs1: datos, digito_valido: digitoValido(codigo), sin_conexion: true };
  }

  // Igual que /api/search (solo productos): por código o nombre; primero los del proveedor.
  function buscarPorTexto(q, proveedorRecepcion) {
    const c = cargarCatalogo();
    const termino = normalizar(q);
    if (!c || !termino) return [];
    const encontrados = c.productos
      .filter((p) => normalizar(p.codigo_cyrano).includes(termino) || normalizar(p.nombre_producto).includes(termino))
      .sort((a, b) => String(a.nombre_producto).localeCompare(String(b.nombre_producto)))
      .map((p) => ({ ...p, type: "producto" }));
    const marcados = marcarProveedor(encontrados, proveedorRecepcion);
    marcados.sort((a, b) => (a.del_proveedor ? 0 : 1) - (b.del_proveedor ? 0 : 1));
    return marcados.slice(0, 25);
  }

  // ---------- Trabajo del usuario guardado en el equipo ----------
  // { reception, pendientes: [...], confirmadosPorEnviar: [...], cola: [...], mapa: {idLocal: idServidor} }
  function claveUsuario(usuario) { return `cyrano.equipo.${normalizar(usuario)}`; }
  function leerTrabajo(usuario) {
    try {
      const datos = JSON.parse(localStorage.getItem(claveUsuario(usuario)) || "null");
      return { reception: null, pendientes: [], confirmadosPorEnviar: [], cola: [], mapa: {}, ...(datos || {}) };
    } catch (e) {
      return { reception: null, pendientes: [], confirmadosPorEnviar: [], cola: [], mapa: {} };
    }
  }
  function guardarTrabajo(usuario, trabajo) {
    try { localStorage.setItem(claveUsuario(usuario), JSON.stringify(trabajo)); return true; } catch (e) { return false; }
  }

  // Hora del equipo con zona de Ecuador (-05:00), como guarda el servidor.
  function ahoraEc() {
    const d = new Date(Date.now() - 5 * 3600 * 1000);
    return d.toISOString().slice(0, 19) + "-05:00";
  }
  // "HH:MM" de hoy en Ecuador → ISO con zona.
  function horaHoyEc(hhmm) {
    return `${ahoraEc().slice(0, 10)}T${hhmm}:00-05:00`;
  }

  global.CyranoOffline = {
    fechaGs1, leerGs1, gtinsEquivalentes, digitoValido,
    guardarCatalogo, cargarCatalogo, huellaCatalogo, hayCatalogo, buscarPorCodigo, buscarPorTexto,
    leerTrabajo, guardarTrabajo, ahoraEc, horaHoyEc,
  };
})(typeof window !== "undefined" ? window : globalThis);
