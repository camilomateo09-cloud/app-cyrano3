/* v3 · Administración (solo el administrador).
 * Diseño de Penpot, página «Propuesta · Administración», con 2 opciones:
 *   · Ingresos por persona: cuántos registró cada uno en el día y el detalle por recepción.
 *   · Catálogo desde Excel: los archivos que usa la app (productos, proveedores, productos por
 *     proveedor y controles de calidad). Se descargan como Excel, se agregan filas al final y se
 *     suben completos; la app los revisa y muestra qué cambia antes de guardarlos.
 * Usa lo que ya define app.js (apiFetch, notify, askDialog, escapeHtml, state, connection…).
 */
(function () {
  const $ = (id) => document.getElementById(id);
  const e = (texto) => escapeHtml(texto ?? "");
  const VISTAS = ["inicio", "personas", "persona", "catalogo"];
  const PADRE = { persona: "personas" };
  const vista = { actual: "inicio", persona: null };

  const cap = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : "");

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
      catalogo: cargarCatalogo,
    };
    Promise.resolve(tareas[destino]()).catch((error) => notify(error.message, "error"));
  }

  // ---------- Inicio ----------
  async function cargarInicio() {
    $("adminFecha").textContent = `Hoy, ${new Date().toLocaleDateString("es-EC", { weekday: "long", day: "numeric", month: "numeric", year: "numeric", timeZone: "America/Guayaquil" })}`;
    const d = await pedir("/api/admin/inicio");
    $("adminTemporal").classList.toggle("hidden", d.datos_guardados !== false);
    $("adminDet-catalogo").textContent = `${fmtNum(d.productos)} productos · ${fmtNum(d.proveedores)} proveedores${d.catalogo_version ? ` · versión ${d.catalogo_version}` : ""}`;
  }

  // ---------- Ingresos por persona ----------
  function datosHtml(pares) {
    return pares.map(([n, t]) => `<div class="dato-dia"><strong>${e(n)}</strong><span>${e(t)}</span></div>`).join("");
  }

  // v3: rango de fechas (desde–hasta). Por defecto, hoy.
  function rango() {
    if (!$("adminDesde").value) $("adminDesde").value = todayISO();
    if (!$("adminHasta").value) $("adminHasta").value = $("adminDesde").value;
    return { desde: $("adminDesde").value, hasta: $("adminHasta").value };
  }
  function textoRango({ desde, hasta }) {
    return desde === hasta ? `el ${fechaCorta(desde)}` : `del ${fechaCorta(desde)} al ${fechaCorta(hasta)}`;
  }
  const queryRango = ({ desde, hasta }) => `desde=${encodeURIComponent(desde)}&hasta=${encodeURIComponent(hasta)}`;

  async function cargarPersonas() {
    const r = rango();
    const aviso = $("adminRangoAviso");
    const lista = $("adminPersonasLista");
    if (r.hasta < r.desde) {
      aviso.textContent = "La fecha «hasta» no puede ser anterior a «desde».";
      aviso.hidden = false;
      $("adminHasta").classList.add("invalid");
      return;
    }
    aviso.hidden = true;
    $("adminHasta").classList.remove("invalid");
    lista.innerHTML = '<li class="labels-empty">Cargando…</li>';
    const d = await pedir(`/api/admin/personas?${queryRango(r)}`);
    $("adminPersonasDatos").innerHTML = datosHtml([[fmtNum(d.ingresos), "Ingresos"], [fmtNum(d.personas.length), "Personas"]]);
    if (!d.personas.length) {
      lista.innerHTML = `<li class="labels-empty">Nadie registró ingresos ${e(textoRango(r))}.</li>`;
      return;
    }
    const varios = r.desde !== r.hasta;
    lista.innerHTML = d.personas.map((p) => {
      const partes = [`${fmtNum(p.ingresos)} ${p.ingresos === 1 ? "ingreso" : "ingresos"}`];
      if (p.cuarentena) partes.push(`${fmtNum(p.cuarentena)} en cuarentena`);
      if (p.rechazados) partes.push(`${fmtNum(p.rechazados)} rechazado(s)`);
      if (p.anulados) partes.push(`${fmtNum(p.anulados)} anulado(s)`);
      if (varios && p.dias > 1) partes.push(`en ${fmtNum(p.dias)} días`);
      if (p.ultima) partes.push(`última ${varios ? `${fechaCorta(p.ultima).replace(/\/\d{4}$/, "")} ` : ""}${hhmm(p.ultima)}`);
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
    const r = rango();
    const varios = r.desde !== r.hasta;
    $("adminPersonaTitulo").textContent = varios
      ? `${usuario} · ${fechaCorta(r.desde).replace(/\/\d{4}$/, "")} al ${fechaCorta(r.hasta)}`
      : `${usuario} · ${fechaCorta(r.desde)}`;
    const cuerpo = $("adminPersonaLista");
    cuerpo.innerHTML = '<p class="labels-empty">Cargando…</p>';
    const d = await pedir(`/api/admin/personas/${encodeURIComponent(usuario)}?${queryRango(r)}`);
    const t = d.totales;
    $("adminPersonaDatos").innerHTML = datosHtml([[fmtNum(t.ingresos), "Ingresos"], [fmtNum(t.aprobados), "Aprobados"], [fmtNum(t.cuarentena), "Cuarentena"]]);
    if (!d.recepciones.length) {
      cuerpo.innerHTML = `<p class="labels-empty">Sin ingresos ${e(textoRango(r))}.</p>`;
      return;
    }
    cuerpo.innerHTML = d.recepciones.map((g) => {
      const cuando = varios ? `${fechaCorta(g.fecha)} ` : "";
      return `
      <p class="admin-seccion">${g.recepcion_id
        ? `Recepción ${e(g.proveedor)} · reporte ${e(g.documento_numero)} · ${e(cuando)}${e(hhmm(g.hora_llegada))}`
        : `Sin recepción${varios ? ` · ${e(fechaCorta(g.fecha))}` : ""}`}</p>
      <ul class="admin-lista">${g.ingresos.map(tarjetaIngreso).join("")}</ul>`;
    }).join("");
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

  // ---------- Catálogo desde Excel: archivos que usa la app ----------
  const ICONO_HOJA = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/><path d="M9 3v18"/></svg>';
  let archivoPendiente = null; // { clave, file } mientras se revisa lo que se va a subir

  async function cargarCatalogo() {
    const lista = $("archivosLista");
    const d = await pedir("/api/admin/archivos");
    lista.innerHTML = d.archivos.map((a) => `
      <div class="archivo-card" data-clave="${e(a.clave)}">
        <div class="archivo-cab">
          <span class="menu-icono">${ICONO_HOJA}</span>
          <span class="menu-textos"><strong>${e(a.titulo)}</strong><span>${e(fmtNum(a.filas))} filas · ${e(a.archivo)}</span></span>
        </div>
        <p class="archivo-desc">${e(a.descripcion)}</p>
        <p class="archivo-estado">${a.subido
          ? `Última subida: ${e(a.subido.usuario)}, ${e(fechaCorta(a.subido.fecha))} ${e(hhmm(a.subido.fecha))} (${e(a.subido.archivo)})`
          : "Es el que vino con la app (todavía no se ha subido uno nuevo)."}</p>
        <div class="archivo-botones">
          <button type="button" class="btn-outline" data-descargar="${e(a.clave)}">Descargar Excel</button>
          <button type="button" class="btn-outline" data-subir="${e(a.clave)}">Subir actualizado</button>
        </div>
        <div class="archivo-revision hidden" id="revision-${e(a.clave)}"></div>
      </div>`).join("");
    $("archivosUsuarios").textContent = `Usuarios: ${fmtNum(d.usuarios)}. La lista de usuarios y sus PIN no se descarga ni se sube desde aquí (lleva los PIN protegidos); se cambia con el script de PIN.`;
    lista.querySelectorAll("[data-descargar]").forEach((b) => b.addEventListener("click", () => descargar(b.dataset.descargar, b)));
    lista.querySelectorAll("[data-subir]").forEach((b) => b.addEventListener("click", () => elegirArchivo(b.dataset.subir)));
    cargarVersion();
  }

  async function descargar(clave, boton) {
    try {
      if (!connection.online) throw new Error("Sin conexión: para descargar el Excel hace falta conexión con el servidor.");
      const blob = await withBusy(boton, "Preparando…", async () => {
        const response = await apiFetch(`/api/admin/archivos/${clave}/excel`, { timeoutMs: 60000 });
        if (!response.ok) {
          const data = await response.json().catch(() => ({}));
          throw new Error(errorDe(data, "No se pudo preparar el Excel"));
        }
        return response.blob();
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `cyrano_${clave}_${todayISO()}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
      notify("Excel descargado. Agrega lo nuevo al final de la tabla y súbelo completo.", "ok");
    } catch (error) {
      notify(error.message, "error");
    }
  }

  function elegirArchivo(clave) {
    const input = $("archivoInput");
    input.value = "";
    input.onchange = () => { if (input.files && input.files[0]) revisarArchivo(clave, input.files[0]); };
    input.click();
  }

  async function enviarArchivo(clave, file, aplicar) {
    if (!connection.online) throw new Error("Sin conexión: para subir el archivo hace falta conexión con el servidor.");
    const query = new URLSearchParams({ nombre: file.name, aplicar: aplicar ? "true" : "false" });
    const response = await apiFetch(`/api/admin/archivos/${clave}?${query.toString()}`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: file,
      timeoutMs: 90000,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(errorDe(data, "No se pudo leer el archivo"));
    return data;
  }

  function listaCambios(titulo, r, clase = "") {
    if (!r.cantidad) return `<li>${e(titulo)}: 0</li>`;
    const muestra = r.muestra.map((x) => `<li>${e(x)}</li>`).join("") + (r.cantidad > r.muestra.length ? `<li>… y ${e(fmtNum(r.cantidad - r.muestra.length))} más</li>` : "");
    return `<li class="${clase}"><strong>${e(titulo)}: ${e(fmtNum(r.cantidad))}</strong><ul>${muestra}</ul></li>`;
  }

  async function revisarArchivo(clave, file) {
    const caja = $(`revision-${clave}`);
    caja.classList.remove("hidden");
    caja.innerHTML = `<p class="labels-empty">Revisando «${e(file.name)}»…</p>`;
    caja.scrollIntoView({ behavior: "smooth", block: "nearest" });
    try {
      const r = await enviarArchivo(clave, file, false);
      if (r.errores.length) {
        archivoPendiente = null;
        caja.innerHTML = `
          <div class="revision-error">
            <p><strong>No se puede guardar «${e(file.name)}».</strong> Corrige esto en el Excel y vuelve a subirlo:</p>
            <ul>${r.errores.map((x) => `<li>${e(x)}</li>`).join("")}</ul>
          </div>
          <button type="button" class="btn-outline" data-cerrar-revision>Cerrar</button>`;
      } else {
        archivoPendiente = { clave, file };
        const hayCambios = r.nuevos.cantidad || r.cambiados.cantidad || r.quitados.cantidad;
        caja.innerHTML = `
          <div class="revision-ok">
            <p><strong>«${e(file.name)}» está bien: ${e(fmtNum(r.total))} filas.</strong> Esto es lo que cambia:</p>
            <ul class="revision-cambios">
              ${listaCambios("Nuevas", r.nuevos)}
              ${listaCambios("Cambian", r.cambiados)}
              ${listaCambios("Se quitan", r.quitados, "revision-quita")}
            </ul>
            ${r.avisos.length ? `<p class="revision-aviso">Para revisar con Cyrano (se guarda igual): ${r.avisos.map(e).join(" · ")}.</p>` : ""}
            ${r.quitados.cantidad ? '<p class="revision-aviso">Ojo: hay filas que ya no están en el archivo y se van a quitar. Si no querías quitarlas, cancela y vuelve a descargar el Excel.</p>' : ""}
          </div>
          ${hayCambios ? '<button type="button" class="btn-primary" data-aplicar>Guardar cambios</button>' : '<p class="panel-help">No hay cambios respecto a lo que ya tiene la app.</p>'}
          <button type="button" class="btn-outline" data-cerrar-revision>${hayCambios ? "Cancelar" : "Cerrar"}</button>`;
        caja.querySelector("[data-aplicar]")?.addEventListener("click", (ev) => aplicarArchivo(clave, ev.currentTarget));
      }
      caja.querySelector("[data-cerrar-revision]").addEventListener("click", () => { archivoPendiente = null; caja.classList.add("hidden"); caja.innerHTML = ""; });
    } catch (error) {
      archivoPendiente = null;
      caja.innerHTML = `<div class="revision-error"><p><strong>${e(error.message)}</strong></p></div><button type="button" class="btn-outline" data-cerrar-revision>Cerrar</button>`;
      caja.querySelector("[data-cerrar-revision]").addEventListener("click", () => { caja.classList.add("hidden"); caja.innerHTML = ""; });
    }
  }

  async function aplicarArchivo(clave, boton) {
    if (!archivoPendiente || archivoPendiente.clave !== clave) return;
    try {
      const r = await withBusy(boton, "Guardando…", () => enviarArchivo(clave, archivoPendiente.file, true));
      if (!r.aplicado) throw new Error(r.errores[0] || "No se guardó: vuelve a revisar el archivo");
      archivoPendiente = null;
      notify(r.message, "ok", { persist: true });
      // Lo nuevo ya se usa en «Recibir» (también sin conexión, con el catálogo del equipo).
      if (typeof refreshDeviceCatalog === "function") refreshDeviceCatalog();
      if (typeof loadProviderList === "function") loadProviderList();
      if (typeof loadControles === "function") loadControles();
      await cargarCatalogo();
    } catch (error) {
      notify(error.message, "error", { persist: true });
    }
  }

  // Versión del catálogo cargado y avisos de calidad de los datos (antes en el resumen).
  const CATALOG_ESTADOS = { aplicado: ["ok", "Aplicado"], parcial: ["warn", "Cargado en parte"], rechazado: ["error", "Rechazado"] };
  async function cargarVersion() {
    const box = $("catalogInfo");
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
        ${aviso("Código de barras con dígito inválido", av.digito_invalido, (x) => `${e(x.codigo)} ${e(x.nombre)} · ${e(x.codigo_barra)} (el último dígito debería ser ${e(x.digito_esperado)})`, "Al escanear la etiqueta real no se van a encontrar. Hay que corregir el código en el Excel con Cyrano.")}
        ${aviso("Código de barras en productos distintos", av.barras_repetidas, (x) => `${e(x.codigo_barra)}: ${e(x.productos.join(" | "))}`, "Al escanearlo, la app pide elegir el producto. Hay que confirmar con Cyrano cuál es el correcto.")}
        ${aviso("Código con dos nombres", av.codigos_con_dos_nombres, (x) => `${e(x.codigo)}: ${e(x.nombres.join(" | "))}`, "El mismo código aparece con nombres distintos.")}
        ${c.codigos_total ? `<p class="panel-help">Con proveedor (de las compras en SAP): ${e(fmtNum(c.codigos_con_proveedor))} de ${e(fmtNum(c.codigos_total))} códigos.</p>` : ""}`;
    } catch (error) {
      box.textContent = error.message;
    }
  }

  async function recargarCatalogo() {
    try {
      const response = await withBusy($("refreshAdminButton"), "Leyendo…", () => apiFetch("/api/admin/reload", { method: "POST" }));
      const data = await response.json();
      const tono = !response.ok || data.resultado === "rechazado" ? "error" : data.resultado === "parcial" ? "warn" : data.resultado === "sin cambios" ? "info" : "ok";
      notify(data.message || errorDe(data, "No se pudo recargar"), tono, { persist: tono === "error" || tono === "warn" });
      if (typeof refreshDeviceCatalog === "function") refreshDeviceCatalog();
    } catch (error) {
      notify(error.message, "error");
    }
    cargarCatalogo().catch((error) => notify(error.message, "error"));
  }

  // ---------- Eventos ----------
  document.querySelectorAll("[data-admin-ir]").forEach((b) => b.addEventListener("click", () => ir(b.dataset.adminIr)));
  ["adminDesde", "adminHasta"].forEach((id) => $(id).addEventListener("change", () => {
    // Si «desde» queda después de «hasta», «hasta» lo sigue (lo más común es mover solo «desde»).
    if (id === "adminDesde" && $("adminHasta").value && $("adminHasta").value < $("adminDesde").value) $("adminHasta").value = $("adminDesde").value;
    cargarPersonas().catch((error) => notify(error.message, "error"));
  }));
  $("refreshAdminButton").addEventListener("click", recargarCatalogo);

  window.Admin = {
    // Al entrar a la app: Administración empieza en su inicio.
    alEntrar() { vista.actual = "inicio"; vista.persona = null; VISTAS.forEach((v) => $(`admin${cap(v)}`).classList.toggle("hidden", v !== "inicio")); },
    // Al tocar «Admin»: se actualiza la pantalla que esté a la vista.
    abrir() { if (state.isAdmin) cargar(vista.actual); },
    // Botón atrás de Android: sube un nivel dentro de Administración. Devuelve true si lo usó.
    atras() {
      if (vista.actual === "inicio") return false;
      ir(PADRE[vista.actual] || "inicio");
      return true;
    },
  };
})();
