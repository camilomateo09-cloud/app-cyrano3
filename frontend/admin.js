/* v3 · Administración (solo el administrador).
 * Diseño de Penpot, página «Propuesta · Administración», con 4 opciones:
 *   · Ingresos por persona: cuántos registró cada uno en el día y el detalle por recepción.
 *   · Productos: buscar, agregar uno nuevo con sus presentaciones y editar los agregados en la app.
 *   · Proveedores: buscar y agregar uno nuevo (solo el nombre; avisa si ya hay uno parecido).
 *   · Catálogo desde Excel: versión cargada, avisos y recarga.
 * Usa lo que ya define app.js (apiFetch, notify, askDialog, escapeHtml, state, connection…).
 */
(function () {
  const $ = (id) => document.getElementById(id);
  const e = (texto) => escapeHtml(texto ?? "");
  const VISTAS = ["inicio", "personas", "persona", "productos", "producto", "proveedores", "catalogo"];
  const PADRE = { persona: "personas", producto: "productos" };
  const vista = { actual: "inicio", dia: null, persona: null, unidades: null };

  const UNIDAD_NOMBRE = { lamina: "lámina", unid: "unidades", l: "litros", kg: "kg" };
  const cap = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : "");
  const nombreUnidad = (u) => UNIDAD_NOMBRE[u] || u;

  function textoPresentacion(unidad, cantidad) {
    const n = Number(cantidad) || 1;
    if (unidad === "unidad" && n === 1) return "Unidad suelta";
    if (n === 1) return `${cap(nombreUnidad(unidad))} (cuenta como 1 unidad)`;
    return `${cap(nombreUnidad(unidad))} de ${fmtNum(n)} unidades`;
  }

  // Cómo se lleva en la planta, en palabras: «1 unidad = 0,25 kg» o «se cuenta por unidades».
  const PLANTA = {
    kg: { boton: "Por peso", corto: "kg" },
    l: { boton: "Por litros", corto: "l" },
    unid: { boton: "Por unidades", corto: "unid" },
  };
  function textoConversion(planta, factor) {
    if (planta === "kg" || planta === "l") return `1 unidad = ${fmtNum(factor)} ${planta === "kg" ? "kg" : "l"}`;
    const nombres = { unid: "unidades", paquete: "paquetes", caja: "cajas", rollo: "rollos" };
    return `se cuenta por ${nombres[planta] || planta}${Number(factor) !== 1 ? ` (1 unidad = ${fmtNum(factor)})` : ""}`;
  }

  function resumenProducto(p) {
    const pres = (p.presentaciones || []).map((x) => (x.cantidad_por_caja > 1 ? `${nombreUnidad(x.unidad_llega)} de ${fmtNum(x.cantidad_por_caja)}` : nombreUnidad(x.unidad_llega))).join(" / ");
    return `Llega: ${pres} · ${textoConversion(p.unidad_planta, p.factor_conversion)} · ${p.proveedor || "sin proveedor"}`;
  }

  function errorDe(data, porDefecto) {
    const d = data && data.detail;
    if (!d) return porDefecto;
    return typeof d === "string" ? d : d.message || porDefecto;
  }

  function fechaCorta(iso) {
    const [a, m, d] = String(iso || "").slice(0, 10).split("-");
    return a ? `${Number(d)}/${Number(m)}/${a}` : "";
  }

  async function pedir(url, opciones = {}, porDefecto = "No se pudo completar") {
    if (!connection.online) throw new Error("Sin conexión: Administración necesita conexión con el servidor.");
    const response = await apiFetch(url, opciones);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(errorDe(data, porDefecto));
      error.data = data;
      error.status = response.status;
      throw error;
    }
    return data;
  }

  const enviarJson = (metodo, cuerpo) => ({ method: metodo, headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) });

  // ---------- Navegación entre las pantallas de Administración ----------
  function ir(destino) {
    if (!VISTAS.includes(destino)) return;
    vista.actual = destino;
    VISTAS.forEach((v) => $(`admin${cap(v)}`).classList.toggle("hidden", v !== destino));
    window.scrollTo({ top: 0 });
    cargar(destino);
  }

  function cargar(destino) {
    const tareas = {
      inicio: cargarInicio,
      personas: cargarPersonas,
      persona: () => cargarPersona(vista.persona),
      productos: () => cargarProductos(),
      producto: () => {},
      proveedores: () => cargarProveedores(),
      catalogo: cargarCatalogo,
    };
    Promise.resolve(tareas[destino]()).catch((error) => notify(error.message, "error"));
  }

  // ---------- Inicio ----------
  async function cargarInicio() {
    $("adminFecha").textContent = `Hoy, ${new Date().toLocaleDateString("es-EC", { weekday: "long", day: "numeric", month: "numeric", year: "numeric", timeZone: "America/Guayaquil" })}`;
    const d = await pedir("/api/admin/inicio");
    $("adminTemporal").classList.toggle("hidden", d.datos_guardados !== false);
    $("adminDet-productos").textContent = `${fmtNum(d.productos)} · agregar o editar${d.productos_app ? ` · ${fmtNum(d.productos_app)} agregados aquí` : ""}`;
    $("adminDet-proveedores").textContent = `${fmtNum(d.proveedores)} · agregar o editar`;
    $("adminDet-catalogo").textContent = d.catalogo_version ? `Versión ${d.catalogo_version}` : "Sin catálogo cargado";
  }

  // ---------- Ingresos por persona ----------
  function datosHtml(pares) {
    return pares.map(([n, t]) => `<div class="dato-dia"><strong>${e(n)}</strong><span>${e(t)}</span></div>`).join("");
  }

  async function cargarPersonas() {
    if (!$("adminDia").value) $("adminDia").value = todayISO();
    const dia = $("adminDia").value;
    const lista = $("adminPersonasLista");
    lista.innerHTML = '<li class="labels-empty">Cargando…</li>';
    const d = await pedir(`/api/admin/personas?fecha=${encodeURIComponent(dia)}`);
    $("adminPersonasDatos").innerHTML = datosHtml([[fmtNum(d.ingresos), "Ingresos"], [fmtNum(d.personas.length), "Personas"]]);
    if (!d.personas.length) {
      lista.innerHTML = `<li class="labels-empty">Nadie registró ingresos el ${e(fechaCorta(dia))}.</li>`;
      return;
    }
    lista.innerHTML = d.personas.map((p) => {
      const partes = [`${fmtNum(p.ingresos)} ${p.ingresos === 1 ? "ingreso" : "ingresos"}`];
      if (p.cuarentena) partes.push(`${fmtNum(p.cuarentena)} en cuarentena`);
      if (p.rechazados) partes.push(`${fmtNum(p.rechazados)} rechazado(s)`);
      if (p.anulados) partes.push(`${fmtNum(p.anulados)} anulado(s)`);
      if (p.ultima) partes.push(`última ${hhmm(p.ultima)}`);
      return `
        <li><button type="button" class="fila-lista" data-persona="${e(p.usuario)}">
          <span class="fila-inicial" aria-hidden="true">${e(p.usuario.charAt(0).toUpperCase())}</span>
          <span class="fila-textos"><strong>${e(p.usuario)}</strong><span>${e(partes.join(" · "))}</span></span>
          <svg class="menu-chev" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
        </button></li>`;
    }).join("");
    lista.querySelectorAll("[data-persona]").forEach((b) => b.addEventListener("click", () => { vista.persona = b.dataset.persona; ir("persona"); }));
  }

  async function cargarPersona(usuario) {
    const dia = $("adminDia").value || todayISO();
    $("adminPersonaTitulo").textContent = `${usuario} · ${fechaCorta(dia)}`;
    const cuerpo = $("adminPersonaLista");
    cuerpo.innerHTML = '<p class="labels-empty">Cargando…</p>';
    const d = await pedir(`/api/admin/personas/${encodeURIComponent(usuario)}?fecha=${encodeURIComponent(dia)}`);
    const t = d.totales;
    $("adminPersonaDatos").innerHTML = datosHtml([[fmtNum(t.ingresos), "Ingresos"], [fmtNum(t.aprobados), "Aprobados"], [fmtNum(t.cuarentena), "Cuarentena"]]);
    if (!d.recepciones.length) {
      cuerpo.innerHTML = '<p class="labels-empty">Sin ingresos este día.</p>';
      return;
    }
    cuerpo.innerHTML = d.recepciones.map((r) => `
      <p class="admin-seccion">${r.recepcion_id
        ? `Recepción ${e(r.proveedor)} · reporte ${e(r.documento_numero)} · ${e(hhmm(r.hora_llegada))}`
        : "Sin recepción"}</p>
      <ul class="admin-lista">${r.ingresos.map(tarjetaIngreso).join("")}</ul>`).join("");
    cuerpo.querySelectorAll("[data-anular]").forEach((b) => b.addEventListener("click", () => anular(Number(b.dataset.anular), b.dataset.desc)));
  }

  function tarjetaIngreso(x) {
    const anulado = x.estado_registro === "anulado";
    const desc = `${formatProducto(x.codigo_cyrano, x.nombre_producto)} · lote ${x.lote || "—"}`;
    return `
      <li class="registro-admin${anulado ? " anulado" : ""}">
        <strong>${e(formatProducto(x.codigo_cyrano, x.nombre_producto))}</strong>
        <span>${e(fmtNum(x.cantidad_ingresada))} ${e(pluralUnit(x.unidad_llega, x.cantidad_ingresada))} → ${e(fmtNum(x.cantidad_convertida))} ${e(x.unidad_planta)} · lote ${e(x.lote || "—")} · vence ${e(x.fecha_caducidad || "—")} · ${e(hhmm(x.created_at))}</span>
        ${x.motivo_qc && !anulado ? `<span class="registro-motivo">Motivo: ${e(x.motivo_qc)}</span>` : ""}
        <div class="registro-pie">
          ${anulado ? `<span class="qc-badge qc-anulado">Anulado</span><span class="registro-motivo">${e(x.anulado_motivo || "")} · ${e(x.anulado_por || "")}</span>`
            : `${qcBadge(x.estado_qc)}<button type="button" class="void-button" data-anular="${e(x.id)}" data-desc="${e(desc)}">Anular</button>`}
        </div>
      </li>`;
  }

  async function anular(id, desc) {
    const r = await askDialog({
      title: "Anular ingreso",
      text: `${desc}. El registro no se borra: queda marcado como anulado, con el motivo, tu usuario y la hora.`,
      input: { label: "Motivo de la anulación *", placeholder: "Ej.: se contó mal, eran 3 cajas", minLength: 5, minLengthMessage: "Escribe el motivo (al menos 5 caracteres)." },
      actions: [
        { label: "Anular ingreso", value: "anular", requiresInput: true },
        { label: "Cancelar", value: "cancel", variant: "link" },
      ],
    });
    if (r.value !== "anular") return;
    try {
      await pedir(`/api/entries/${id}/anular`, enviarJson("POST", { motivo: r.text }), "No se pudo anular el ingreso");
      notify("Ingreso anulado. Queda en la lista con el motivo.", "ok");
      await cargarPersona(vista.persona);
    } catch (error) {
      notify(error.message, "error");
    }
  }

  // ---------- Productos ----------
  async function cargarProductos() {
    const q = $("adminProdBuscar").value.trim();
    const lista = $("adminProdLista");
    lista.innerHTML = '<li class="labels-empty">Cargando…</li>';
    const d = await pedir(`/api/admin/productos?q=${encodeURIComponent(q)}`);
    vista.unidades = d.unidades;
    $("adminProdResumen").textContent = q
      ? `${fmtNum(d.encontrados)} encontrado(s) para «${q}»${d.encontrados > d.productos.length ? ` · se muestran ${d.productos.length}` : ""}`
      : `${fmtNum(d.total)} productos · ${fmtNum(d.agregados_app)} agregados desde la app`;
    if (!d.productos.length) {
      lista.innerHTML = `<li class="labels-empty">No hay productos con «${e(q)}». Revisa cómo está escrito o agrégalo con «+ Nuevo producto».</li>`;
      return;
    }
    lista.innerHTML = d.productos.map((p) => `
      <li><button type="button" class="fila-lista" data-codigo="${e(p.codigo_cyrano)}">
        <span class="fila-textos">
          <span class="fila-chips"><span class="codigo-chip">${e(p.codigo_cyrano)}</span>${p.origen === "app" ? '<span class="app-chip">Agregado en la app</span>' : ""}</span>
          <strong>${e(p.nombre_producto)}</strong>
          <span>${e(resumenProducto(p))}</span>
        </span>
        <svg class="menu-chev" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
      </button></li>`).join("");
    lista.querySelectorAll("[data-codigo]").forEach((b) => b.addEventListener("click", () => abrirProducto(b.dataset.codigo)));
  }

  async function abrirProducto(codigo) {
    try {
      const p = await pedir(`/api/admin/productos/${encodeURIComponent(codigo)}`);
      vista.unidades = p.unidades;
      ir("producto");
      if (p.origen === "app") formularioProducto(p);
      else verProducto(p);
    } catch (error) {
      notify(error.message, "error");
    }
  }

  function verProducto(p) {
    $("adminProductoTitulo").textContent = p.codigo_cyrano;
    $("adminProductoCuerpo").innerHTML = `
      <div class="ficha-producto">
        <span class="codigo-chip">${e(p.codigo_cyrano)}</span>
        <strong class="ficha-nombre">${e(p.nombre_producto)}</strong>
        <dl>
          <dt>Proveedor</dt><dd>${e(p.proveedor || "—")}</dd>
          <dt>Código de barras</dt><dd>${e(p.codigos_barra.join(", ") || "Sin código de barras")}</dd>
          <dt>En el inventario de la planta</dt><dd>${e(cap(textoConversion(p.unidad_planta, p.factor_conversion)))}</dd>
          <dt>Cómo llega a bodega</dt><dd>${p.presentaciones.map((x) => e(textoPresentacion(x.unidad_llega, x.cantidad_por_caja))).join("<br>")}</dd>
          <dt>Ingresos registrados</dt><dd>${e(fmtNum(p.ingresos))}</dd>
        </dl>
      </div>
      <p class="aviso-excel">Este producto viene del Excel del catálogo (Libro11). Para cambiarlo, corrígelo en el Excel y recarga el catálogo en «Catálogo desde Excel».</p>`;
  }

  function formularioProducto(p) {
    const nuevo = !p;
    const u = vista.unidades || { llegada: ["unidad", "paquete", "caja"], planta: ["unid", "kg", "l"] };
    const pres = nuevo ? [{ unidad_llega: "unidad", cantidad_por_caja: 1 }] : p.presentaciones.map((x) => ({ ...x }));
    $("adminProductoTitulo").textContent = nuevo ? "Nuevo producto" : `Editar ${p.codigo_cyrano}`;
    const opciones = (lista, actual, vacio) => (vacio ? `<option value="">${vacio}</option>` : "")
      + lista.map((x) => `<option value="${e(x)}" ${x === actual ? "selected" : ""}>${e(nombreUnidad(x))}</option>`).join("");
    $("adminProductoCuerpo").innerHTML = `
      <form id="apForm" class="admin-form" novalidate>
        <p class="required-note">Los campos con * son obligatorios.</p>
        <label for="apCodigo">Código Cyrano *</label>
        <input id="apCodigo" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="12" placeholder="Ej. LAC065" value="${e(p?.codigo_cyrano || "")}" ${nuevo ? "" : "readonly"} />
        <label for="apNombre">Nombre del producto *</label>
        <input id="apNombre" type="text" class="mayusculas" autocomplete="off" autocapitalize="characters" maxlength="200" placeholder="COMO APARECE EN LA FACTURA" value="${e(p?.nombre_producto || "")}" />
        <label for="apProveedor">Proveedor *</label>
        <input id="apProveedor" type="text" list="recProveedores" autocomplete="off" placeholder="ESCRIBE PARA BUSCAR EL PROVEEDOR" value="${e(p?.proveedor || "")}" />
        <label for="apBarra">Código de barras</label>
        <input id="apBarra" type="text" inputmode="numeric" autocomplete="off" maxlength="20" placeholder="Escanéalo o escríbelo (opcional)" value="${e(p?.codigo_barra || "")}" />
        <div class="presentaciones" id="apPres">
          <p class="field-label">1. ¿Cómo llega a bodega? *</p>
          <p class="pres-ayuda">Una línea por cada forma en que lo trae el proveedor. Una <b>unidad</b> es una pieza suelta: un frasco, una funda, un balde.</p>
          <ul id="apPresLista" class="pres-lista"></ul>
          <div id="apPresNueva" class="pres-nueva hidden">
            <div>
              <label for="apPresUnidad">Llega en</label>
              <select id="apPresUnidad">${opciones(u.llegada, "caja")}</select>
            </div>
            <div>
              <label for="apPresCantidad">¿Cuántas unidades trae adentro?</label>
              <input id="apPresCantidad" type="number" inputmode="numeric" min="1" step="1" value="12" />
            </div>
            <button id="apPresAgregar" type="button" class="btn-outline">Agregar</button>
          </div>
          <button id="apPresMostrar" type="button" class="btn-outline">+ Agregar otra forma</button>
        </div>
        <div class="planta-box">
          <p class="field-label" id="apPlantaTitulo">2. ¿Cómo se lleva en el inventario de la planta? *</p>
          <div class="planta-seg" role="radiogroup" aria-labelledby="apPlantaTitulo">
            ${Object.entries(PLANTA).map(([k, v]) => `<button type="button" role="radio" aria-checked="false" data-planta="${k}">${v.boton}<small>${v.corto}</small></button>`).join("")}
            <button type="button" role="radio" aria-checked="false" data-planta="otra">Otra<small>paquete, caja…</small></button>
          </div>
          <div id="apPlantaOtraBox" class="hidden">
            <label for="apPlantaOtra">Se cuenta por</label>
            <select id="apPlantaOtra">${opciones(u.planta.filter((x) => !["kg", "l", "unid"].includes(x)), "paquete")}</select>
          </div>
          <div id="apFactorBox" class="hidden">
            <label for="apFactor" id="apFactorLabel">3. ¿Cuánto pesa 1 unidad? *</label>
            <div class="qty-row">
              <input id="apFactor" type="number" inputmode="decimal" step="any" min="0" placeholder="Ej. 0,25" value="${p && ["kg", "l"].includes(p.unidad_planta) ? e(p.factor_conversion) : ""}" />
              <span id="apFactorUnidad" class="qty-unit">kg</span>
            </div>
            <p id="apFactorAyuda" class="pres-ayuda"></p>
          </div>
          <p id="apAvisoViejo" class="proveedor-aviso hidden"></p>
          <p id="apEjemplo" class="ejemplo-conversion hidden" aria-live="polite"></p>
        </div>
        <p id="apFamilia" class="field-help ayuda-familia" hidden></p>
        <button id="apGuardar" type="submit" class="btn-primary">${nuevo ? "Guardar producto" : "Guardar cambios"}</button>
        ${nuevo ? "" : `<button id="apQuitar" type="button" class="link-danger">Quitar producto</button>`}
      </form>`;

    const pintarPres = () => {
      $("apPresLista").innerHTML = pres.length ? pres.map((x, i) => `
        <li class="pres-item"><span>${e(textoPresentacion(x.unidad_llega, x.cantidad_por_caja))}</span>
          <button type="button" class="aviso-cerrar" data-quitar-pres="${i}" aria-label="Quitar ${e(textoPresentacion(x.unidad_llega, x.cantidad_por_caja))}" title="Quitar">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12"/><path d="M18 6L6 18"/></svg>
          </button></li>`).join("") : '<li class="pres-vacia">Agrega al menos una (ej. unidad suelta o caja de 24).</li>';
      $("apPresLista").querySelectorAll("[data-quitar-pres]").forEach((b) => b.addEventListener("click", () => { pres.splice(Number(b.dataset.quitarPres), 1); pintarPres(); }));
      if (typeof ejemplo === "function") ejemplo();
    };
    const familia = () => {
      const caja = $("apFamilia");
      const codigo = $("apCodigo").value.trim().toUpperCase();
      if (!/^[A-Z]+/.test(codigo)) { caja.hidden = true; return; }
      const c = controlesDe(codigo);
      const nombres = c.puntos.map((x) => (QC_NOMBRES[x] || x).replace(/ OK$/, "").toLowerCase());
      const lista = nombres.length > 1 ? `${nombres.slice(0, -1).join(", ")} y ${nombres[nombres.length - 1]}` : nombres[0];
      caja.textContent = `Familia ${c.familia}${c.grupo ? ` (${c.grupo.toLowerCase()})` : ""}: al recibirlo se marcará ${lista || "solo el estado de calidad"}${c.puntos.includes("temperatura") ? ", y se anotará la temperatura (°C)" : ""}.`;
      caja.hidden = false;
    };
    let planta = p ? p.unidad_planta : "";
    const ejemplo = () => {
      const caja = $("apEjemplo");
      if (!planta || !pres.length) { caja.classList.add("hidden"); return; }
      const factor = planta === "kg" || planta === "l" ? Number(String($("apFactor").value).replace(",", ".")) : 1;
      if (!(factor > 0)) { caja.classList.add("hidden"); return; }
      const grande = pres.reduce((a, b) => (Number(b.cantidad_por_caja) > Number(a.cantidad_por_caja) ? b : a));
      const n = Number(grande.cantidad_por_caja) || 1;
      const llegan = `2 ${pluralUnit(nombreUnidad(grande.unidad_llega), 2)}${n > 1 ? ` de ${fmtNum(n)}` : ""}`;
      const unidades = 2 * n;
      const total = unidades * factor;
      const unidadPlanta = planta === "kg" ? "kg" : planta === "l" ? "litros" : ({ unid: "unidades", paquete: "paquetes", caja: "cajas", rollo: "rollos" }[planta] || planta);
      const paso = n > 1 ? ` → ${e(fmtNum(unidades))} unidades` : "";
      caja.innerHTML = `<b>Así queda:</b> si llegan ${e(llegan)}${paso} → en el inventario se suman <b>${e(fmtNum(total))} ${e(unidadPlanta)}</b>.`;
      caja.classList.remove("hidden");
    };
    const elegirPlanta = (valor) => {
      const esOtra = valor === "otra" || Boolean(valor && !PLANTA[valor]);
      if (valor === "otra") valor = $("apPlantaOtra").value;
      planta = valor;
      document.querySelectorAll(".planta-seg [data-planta]").forEach((b) => {
        const activo = esOtra ? b.dataset.planta === "otra" : b.dataset.planta === valor;
        b.classList.toggle("activo", activo);
        b.setAttribute("aria-checked", String(activo));
      });
      $("apPlantaOtraBox").classList.toggle("hidden", !esOtra);
      if (esOtra) $("apPlantaOtra").value = valor;
      const conFactor = valor === "kg" || valor === "l";
      $("apFactorBox").classList.toggle("hidden", !conFactor);
      if (conFactor) {
        $("apFactorLabel").textContent = valor === "kg" ? "3. ¿Cuánto pesa 1 unidad? *" : "3. ¿Cuántos litros tiene 1 unidad? *";
        $("apFactorUnidad").textContent = valor === "kg" ? "kg" : "litros";
        $("apFactorAyuda").textContent = valor === "kg"
          ? "En kilos. Ej.: un frasco de 250 g → 0,25 · una funda de 1 kg → 1 · un balde de 5 kg → 5."
          : "En litros. Ej.: un envase de 950 ml → 0,95 · un galón de 3,785 l → 3,785.";
      }
      ejemplo();
    };
    document.querySelectorAll(".planta-seg [data-planta]").forEach((b) => b.addEventListener("click", () => { $("apAvisoViejo").classList.add("hidden"); elegirPlanta(b.dataset.planta); }));
    $("apPlantaOtra").addEventListener("change", () => elegirPlanta($("apPlantaOtra").value));
    $("apFactor").addEventListener("input", ejemplo);
    forzarMayusculas($("apNombre"));
    forzarMayusculas($("apProveedor"));
    pintarPres();
    familia();
    if (planta) elegirPlanta(planta);
    if (p && !["kg", "l"].includes(p.unidad_planta) && Number(p.factor_conversion) !== 1) {
      $("apAvisoViejo").textContent = `Antes decía «1 unidad = ${fmtNum(p.factor_conversion)} ${nombreUnidad(p.unidad_planta)}». Si se pesa o se mide, elige «Por peso» o «Por litros»; si se cuenta, al guardar cada unidad vale 1.`;
      $("apAvisoViejo").classList.remove("hidden");
    }
    vista.plantaActual = () => planta;

    $("apCodigo").addEventListener("input", () => { $("apCodigo").value = $("apCodigo").value.toUpperCase().replace(/\s+/g, ""); familia(); });
    $("apBarra").addEventListener("input", () => { $("apBarra").value = $("apBarra").value.replace(/\D+/g, ""); });
    $("apPresMostrar").addEventListener("click", () => { $("apPresNueva").classList.remove("hidden"); $("apPresMostrar").classList.add("hidden"); $("apPresCantidad").focus(); });
    $("apPresUnidad").addEventListener("change", () => { if ($("apPresUnidad").value === "unidad") $("apPresCantidad").value = 1; });
    $("apPresAgregar").addEventListener("click", () => {
      const unidad = $("apPresUnidad").value;
      const cantidad = Number($("apPresCantidad").value);
      if (!Number.isInteger(cantidad) || cantidad < 1) { markInvalid($("apPresCantidad"), "Las unidades que trae son un número entero de 1 o más."); return; }
      if (pres.some((x) => x.unidad_llega === unidad && Number(x.cantidad_por_caja) === cantidad)) { notify("Esa presentación ya está en la lista.", "warn"); return; }
      pres.push({ unidad_llega: unidad, cantidad_por_caja: cantidad });
      pintarPres();
      $("apPresNueva").classList.add("hidden");
      $("apPresMostrar").classList.remove("hidden");
    });
    $("apForm").addEventListener("submit", (ev) => { ev.preventDefault(); guardarProducto(p, pres); });
    if (!nuevo) $("apQuitar").addEventListener("click", () => quitarProducto(p));
    if (nuevo) $("apCodigo").focus();
  }

  async function guardarProducto(p, pres) {
    const campos = [["apCodigo", "Falta el código Cyrano."], ["apNombre", "Falta el nombre del producto."], ["apProveedor", "Falta el proveedor."]];
    for (const [id, texto] of campos) {
      if (!$(id).value.trim()) { markInvalid($(id), texto); return; }
    }
    if (!pres.length) { notify("Agrega al menos una forma en que llega a bodega.", "error"); $("apPresMostrar").focus(); return; }
    const planta = vista.plantaActual ? vista.plantaActual() : "";
    if (!planta) { notify("Elige cómo se lleva en el inventario de la planta (por peso, por litros, por unidades…).", "error"); document.querySelector(".planta-seg button").focus(); return; }
    const conFactor = planta === "kg" || planta === "l";
    if (conFactor && !(Number(String($("apFactor").value).replace(",", ".")) > 0)) {
      markInvalid($("apFactor"), planta === "kg" ? "Escribe cuánto pesa 1 unidad, en kg (ej. 0,25)." : "Escribe cuántos litros tiene 1 unidad (ej. 0,95).");
      return;
    }

    const cuerpo = {
      codigo_cyrano: $("apCodigo").value.trim(),
      nombre_producto: $("apNombre").value.trim().toUpperCase(),
      proveedor: $("apProveedor").value.trim().toUpperCase(),
      codigo_barra: $("apBarra").value.trim(),
      unidad_planta: planta,
      factor_conversion: conFactor ? Number(String($("apFactor").value).replace(",", ".")) : 1,
      presentaciones: pres,
    };
    try {
      const data = await withBusy($("apGuardar"), "Guardando…", () => pedir(
        p ? `/api/admin/productos/${encodeURIComponent(p.codigo_cyrano)}` : "/api/admin/productos",
        enviarJson(p ? "PUT" : "POST", cuerpo), "No se pudo guardar el producto"));
      notify(data.message, "ok");
      if (typeof refreshDeviceCatalog === "function") refreshDeviceCatalog(); // el EDA52 lo encuentra también sin red
      $("adminProdBuscar").value = "";
      ir("productos");
    } catch (error) {
      notify(error.message, "error", { persist: true });
    }
  }

  async function quitarProducto(p) {
    const r = await askDialog({
      title: "Quitar producto",
      text: `${p.codigo_cyrano} — ${p.nombre_producto}. Se quita del catálogo y ya no aparece al recibir. Solo se puede si todavía no tiene ingresos.`,
      actions: [
        { label: "Quitar producto", value: "quitar" },
        { label: "Cancelar", value: "cancel", variant: "link" },
      ],
    });
    if (r.value !== "quitar") return;
    try {
      const data = await pedir(`/api/admin/productos/${encodeURIComponent(p.codigo_cyrano)}`, { method: "DELETE" }, "No se pudo quitar el producto");
      notify(data.message, "ok");
      if (typeof refreshDeviceCatalog === "function") refreshDeviceCatalog();
      ir("productos");
    } catch (error) {
      notify(error.message, "error");
    }
  }

  // ---------- Proveedores ----------
  async function cargarProveedores() {
    const q = $("adminProvBuscar").value.trim();
    const lista = $("adminProvLista");
    lista.innerHTML = '<li class="labels-empty">Cargando…</li>';
    const d = await pedir(`/api/admin/proveedores?q=${encodeURIComponent(q)}`);
    $("adminProvResumen").textContent = q
      ? `${fmtNum(d.encontrados)} encontrado(s) para «${q}»`
      : `${fmtNum(d.total)} proveedores · ordenados por compras${d.agregados_app ? ` · ${fmtNum(d.agregados_app)} agregados aquí` : ""}`;
    if (!d.proveedores.length) {
      lista.innerHTML = `<li class="labels-empty">No hay proveedores con «${e(q)}». Agrégalo con «+ Nuevo proveedor».</li>`;
      return;
    }
    lista.innerHTML = d.proveedores.map((p) => {
      const partes = [];
      if (p.compras) partes.push(`${fmtNum(p.compras)} compras`);
      if (p.recepciones) partes.push(`${fmtNum(p.recepciones)} recepción(es) en la app`);
      if (p.ultima_recepcion) partes.push(`última ${fechaCorta(p.ultima_recepcion)}`);
      if (p.origen === "app") partes.push(`agregado por ${p.agregado_por || "—"} el ${fechaCorta(p.agregado_at)}`);
      return `
        <li class="fila-lista fila-estatica">
          <span class="fila-textos">
            ${p.origen === "app" ? '<span class="fila-chips"><span class="app-chip">Agregado en la app</span></span>' : ""}
            <strong>${e(p.nombre)}</strong>
            <span>${e(partes.join(" · ") || "Sin compras registradas")}</span>
          </span>
        </li>`;
    }).join("");
  }

  function abrirDialogoProveedor() {
    $("proveedorNombre").value = $("adminProvBuscar").value.trim();
    $("proveedorAviso").classList.add("hidden");
    $("proveedorAviso").innerHTML = "";
    clearInvalid($("proveedorNombre"));
    $("proveedorDialog").showModal();
    $("proveedorNombre").focus();
  }

  async function guardarProveedor(confirmar = false) {
    const nombre = $("proveedorNombre").value.trim();
    const aviso = $("proveedorAviso");
    if (nombre.length < 3) {
      $("proveedorNombre").classList.add("invalid");
      aviso.innerHTML = "<p>Escribe el nombre del proveedor.</p>";
      aviso.classList.remove("hidden");
      $("proveedorNombre").focus();
      return;
    }
    try {
      const data = await withBusy($("proveedorGuardar"), "Guardando…", () => pedir("/api/admin/proveedores", enviarJson("POST", { nombre, confirmar }), "No se pudo guardar el proveedor"));
      $("proveedorDialog").close();
      notify(data.message, "ok");
      $("adminProvBuscar").value = "";
      if (typeof loadProviderList === "function") loadProviderList(); // ya aparece al abrir una recepción
      cargarProveedores().catch((error) => notify(error.message, "error"));
    } catch (error) {
      const d = error.data && error.data.detail;
      if (d && typeof d === "object" && d.tipo === "parecido") {
        aviso.innerHTML = `<p><strong>${e(d.message)}</strong></p><ul>${d.parecidos.map((n) => `<li>${e(n)}</li>`).join("")}</ul>
          <button type="button" id="proveedorConfirmar" class="btn-outline">Es otro proveedor: guardar igual</button>`;
        aviso.classList.remove("hidden");
        $("proveedorConfirmar").addEventListener("click", () => guardarProveedor(true));
        return;
      }
      aviso.innerHTML = `<p><strong>${e(error.message)}</strong></p>`;
      aviso.classList.remove("hidden");
    }
  }

  // ---------- Catálogo desde Excel ----------
  const CATALOG_ESTADOS = { aplicado: ["ok", "Aplicado"], parcial: ["warn", "Cargado en parte"], rechazado: ["error", "Rechazado"] };
  async function cargarCatalogo() {
    const box = $("catalogInfo");
    box.textContent = "Cargando…";
    try {
      const c = await pedir("/api/admin/catalogo", {}, "No se pudo leer el catálogo");
      const av = c.avisos || {};
      const [tono, texto] = CATALOG_ESTADOS[c.estado] || ["info", c.estado || "—"];
      const lista = (items, fmt) => (items && items.length ? `<ul>${items.map((x) => `<li>${fmt(x)}</li>`).join("")}</ul>` : "");
      const aviso = (titulo, items, fmt, ayuda) => (items && items.length
        ? `<details class="catalog-warning"><summary>${e(titulo)}: <strong>${items.length}</strong></summary><p class="panel-help">${e(ayuda)}</p>${lista(items, fmt)}</details>` : "");
      box.innerHTML = `
        <p><strong>Versión ${e(c.version || "—")}</strong> · ${e(fmtNum(c.filas || 0))} filas · <span class="catalog-state catalog-${e(tono)}">${e(texto)}</span></p>
        <p class="panel-help">Cargada el ${e((c.cargado_at || "").replace("T", " ").slice(0, 16))}${c.fuente ? ` · fuente: ${e(c.fuente)}` : ""}</p>
        ${c.ultimo_rechazo ? `<p class="catalog-reject">${e(c.ultimo_rechazo)}</p>` : ""}
        ${c.productos_app ? `<p class="panel-help">Además hay <strong>${e(fmtNum(c.productos_app))}</strong> producto(s) agregados desde la app.</p>` : ""}
        ${aviso("Código de barras con dígito inválido", av.digito_invalido, (x) => `${e(x.codigo)} ${e(x.nombre)} · ${e(x.codigo_barra)} (el último dígito debería ser ${e(x.digito_esperado)})`, "Al escanear la etiqueta real no se van a encontrar. Hay que corregir el código en el Libro11 con Cyrano.")}
        ${aviso("Código de barras en productos distintos", av.barras_repetidas, (x) => `${e(x.codigo_barra)}: ${e(x.productos.join(" | "))}`, "Al escanearlo, la app pide elegir el producto. Hay que confirmar con Cyrano cuál es el correcto.")}
        ${aviso("Código con dos nombres", av.codigos_con_dos_nombres, (x) => `${e(x.codigo)}: ${e(x.nombres.join(" | "))}`, "El mismo código SAP aparece con nombres distintos en el Libro11.")}
        ${c.codigos_total ? `<p class="panel-help">Con proveedor (de las compras en SAP): ${e(fmtNum(c.codigos_con_proveedor))} de ${e(fmtNum(c.codigos_total))} códigos.</p>` : ""}
        ${av.nombres_limpiados ? `<p class="panel-help">Se limpiaron espacios sobrantes en ${e(av.nombres_limpiados)} nombre(s).</p>` : ""}`;
    } catch (error) {
      box.textContent = error.message;
    }
  }

  async function recargarCatalogo() {
    try {
      const response = await withBusy($("refreshAdminButton"), "Recargando…", () => apiFetch("/api/admin/reload", { method: "POST" }));
      const data = await response.json();
      const tono = !response.ok || data.resultado === "rechazado" ? "error" : data.resultado === "parcial" ? "warn" : data.resultado === "sin cambios" ? "info" : "ok";
      notify(data.message || errorDe(data, "No se pudo recargar"), tono, { persist: tono === "error" || tono === "warn" });
      if (typeof refreshDeviceCatalog === "function") refreshDeviceCatalog();
    } catch (error) {
      notify(error.message, "error");
    }
    cargarCatalogo();
  }

  // ---------- Eventos ----------
  document.querySelectorAll("[data-admin-ir]").forEach((b) => b.addEventListener("click", () => ir(b.dataset.adminIr)));
  $("adminDia").addEventListener("change", () => cargarPersonas().catch((error) => notify(error.message, "error")));
  $("adminProdBuscarBtn").addEventListener("click", () => cargarProductos().catch((error) => notify(error.message, "error")));
  $("adminProdBuscar").addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); $("adminProdBuscarBtn").click(); } });
  $("adminProdNuevo").addEventListener("click", async () => {
    if (!vista.unidades) await cargarProductos().catch(() => {});
    ir("producto");
    formularioProducto(null);
  });
  $("adminProvBuscarBtn").addEventListener("click", () => cargarProveedores().catch((error) => notify(error.message, "error")));
  $("adminProvBuscar").addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); $("adminProvBuscarBtn").click(); } });
  $("adminProvNuevo").addEventListener("click", abrirDialogoProveedor);
  $("proveedorGuardar").addEventListener("click", () => guardarProveedor(false));
  $("proveedorNombre").addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); guardarProveedor(false); } });
  $("proveedorNombre").addEventListener("input", () => { $("proveedorAviso").classList.add("hidden"); clearInvalid($("proveedorNombre")); });
  ["proveedorCancelar", "proveedorCerrar"].forEach((id) => $(id).addEventListener("click", () => $("proveedorDialog").close()));
  $("refreshAdminButton").addEventListener("click", recargarCatalogo);
  forzarMayusculas($("proveedorNombre")); // los proveedores van en mayúsculas
  if (typeof addClearButton === "function") {
    addClearButton($("adminProdBuscar"), () => cargarProductos().catch(() => {}));
    addClearButton($("adminProvBuscar"), () => cargarProveedores().catch(() => {}));
  }

  window.Admin = {
    // Al entrar a la app: Administración empieza en su inicio.
    alEntrar() { vista.actual = "inicio"; vista.persona = null; VISTAS.forEach((v) => $(`admin${cap(v)}`).classList.toggle("hidden", v !== "inicio")); },
    // Al tocar «Admin»: se actualiza la pantalla que esté a la vista.
    abrir() { if (state.isAdmin) cargar(vista.actual); },
    // Botón atrás de Android: sube un nivel dentro de Administración. Devuelve true si lo usó.
    atras() {
      if ($("proveedorDialog").open) { $("proveedorDialog").close(); return true; }
      if (vista.actual === "inicio") return false;
      ir(PADRE[vista.actual] || "inicio");
      return true;
    },
  };
})();
