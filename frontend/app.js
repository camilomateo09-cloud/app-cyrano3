const state = {
  user: null,
  selectedProduct: null,
  entries: [],
  isAdmin: false,
  sessionId: null,
  unsynced: new Set(), // P06: pendientes que no se pudieron guardar en el servidor
  reception: null, // P02: recepción abierta del usuario
  editingId: null, // P07: pendiente que se está corrigiendo
  providerNames: [],
};

const elements = {
  loginSection: document.getElementById("loginSection"),
  mainSection: document.getElementById("mainSection"),
  userBadge: document.getElementById("userBadge"),
  userName: document.getElementById("userName"),
  todayDate: document.getElementById("todayDate"),
  usuarioInput: document.getElementById("usuario"),
  claveInput: document.getElementById("clave"),
  loginForm: document.getElementById("loginForm"),
  loginButton: document.getElementById("loginButton"),
  logoutButton: document.getElementById("logoutButton"),
  loginMessage: document.getElementById("loginMessage"),
  barcodeInput: document.getElementById("barcodeInput"),
  searchBarcodeButton: document.getElementById("searchBarcodeButton"),
  scannerResult: document.getElementById("scannerResult"),
  scannerActions: document.getElementById("scannerActions"),
  scannerQty: document.getElementById("scannerQty"),
  scannerLote: document.getElementById("scannerLote"),
  scannerCaducidad: document.getElementById("scannerCaducidad"),
  saveScannerButton: document.getElementById("saveScannerButton"),
  autocompleteDropdown: document.getElementById("autocompleteDropdown"),
  labelsList: document.getElementById("labelsList"),
  printTestMode: document.getElementById("printTestMode"),
  printerConfig: document.getElementById("printerConfig"),
  zplPreview: document.getElementById("zplPreview"),
  bulkButton: document.getElementById("bulkButton"),
  pendingEntries: document.getElementById("pendingEntries"),
  entriesTableBody: document.getElementById("entriesTableBody"),
  adminTab: document.getElementById("adminTab"),
  adminIntro: document.getElementById("adminIntro"),
  adminSummary: document.getElementById("adminSummary"),
  refreshAdminButton: document.getElementById("refreshAdminButton"),
  adminUserFilter: document.getElementById("adminUserFilter"),
  statusBar: document.getElementById("statusBar"),
  statusIcon: document.getElementById("statusIcon"),
  statusText: document.getElementById("statusText"),
  statusClose: document.getElementById("statusClose"),
  appDialog: document.getElementById("appDialog"),
  appDialogTitle: document.getElementById("appDialogTitle"),
  appDialogText: document.getElementById("appDialogText"),
  appDialogActions: document.getElementById("appDialogActions"),
  topAlerts: document.getElementById("topAlerts"),
  offlineBanner: document.getElementById("offlineBanner"),
  offlineDetail: document.getElementById("offlineDetail"),
  retryButton: document.getElementById("retryButton"),
  receptionCard: document.getElementById("receptionCard"),
  receptionNew: document.getElementById("receptionNew"),
  receptionOpen: document.getElementById("receptionOpen"),
  recProveedor: document.getElementById("recProveedor"),
  recProveedores: document.getElementById("recProveedores"),
  recDocNumero: document.getElementById("recDocNumero"),
  recLlegada: document.getElementById("recLlegada"),
  openReceptionButton: document.getElementById("openReceptionButton"),
  recCounts: document.getElementById("recCounts"),
  recProveedorText: document.getElementById("recProveedorText"),
  recDocText: document.getElementById("recDocText"),
  recLlegadaText: document.getElementById("recLlegadaText"),
  recFinText: document.getElementById("recFinText"),
  closeReceptionButton: document.getElementById("closeReceptionButton"),
  receptionActions: document.querySelector(".reception-actions"),
  exportDesde: document.getElementById("exportDesde"),
  exportHasta: document.getElementById("exportHasta"),
  exportButton: document.getElementById("exportButton"),
  exportOpenButton: document.getElementById("exportOpenButton"),
  exportDialog: document.getElementById("exportDialog"),
  exportClose: document.getElementById("exportClose"),
  installButton: document.getElementById("installButton"),
  pinBoxes: document.getElementById("pinBoxes"),
  labelsHelp: document.getElementById("labelsHelp"),
  labelsHelpClose: document.getElementById("labelsHelpClose"),
  actionBar: document.getElementById("actionBar"),
  confirmBarButton: document.getElementById("confirmBarButton"),
  pendingSection: document.getElementById("pendingSection"),
  pendingCount: document.getElementById("pendingCount"),
  pendingCards: document.getElementById("pendingCards"),
  scannerEstadoGroup: document.getElementById("scannerEstadoGroup"),
  statusAction: document.getElementById("statusAction"),
  cancelEditButton: document.getElementById("cancelEditButton"),
  confirmBox: document.getElementById("confirmBox"),
  confirmBoxCount: document.getElementById("confirmBoxCount"),
};

// ---------- P01 · Mensajes y respuesta del sistema ----------
// Antes todos los avisos se escribían en #loginMessage, que queda oculto al entrar:
// el operador tocaba «Guardar» y no veía nada (FH 1). Ahora van a una barra fija.
// P11 / U23: íconos propios (SVG) en lugar de emojis, que cambian según la versión de Android.
const svg = (path) => `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
const ICONS = {
  ok: svg('<path d="M4 12.5l5 5L20 6.5"/>'),
  error: svg('<circle cx="12" cy="12" r="9"/><path d="M9 9l6 6M15 9l-6 6"/>'),
  warn: svg('<path d="M12 3.5L2.5 20h19z"/><path d="M12 10v4.5M12 17.5v.01"/>'),
  info: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.5v.01"/>'),
  busy: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  print: svg('<path d="M7 9V3.5h10V9"/><rect x="3.5" y="9" width="17" height="8" rx="1.5"/><path d="M7 14h10v6.5H7z"/>'),
};
const STATUS_ICONS = ICONS;
let statusTimer = null;

function notify(text, type = "info", options = {}) {
  window.clearTimeout(statusTimer);
  const bar = elements.statusBar;
  bar.className = `status-bar status-${type}`;
  bar.setAttribute("aria-live", type === "error" ? "assertive" : "polite");
  elements.statusIcon.innerHTML = STATUS_ICONS[type] || ""; // SVG fijo de la app
  elements.statusText.textContent = text;
  // P07 / FH 23: acción opcional en el aviso (p. ej. «Deshacer» después de quitar).
  const action = options.action;
  elements.statusAction.classList.toggle("hidden", !action);
  elements.statusAction.onclick = action ? () => { clearStatus(); action.run(); } : null;
  if (action) elements.statusAction.textContent = action.label;
  // Los avisos de éxito se van solos; los errores y advertencias se quedan hasta la siguiente acción.
  if (!options.persist && (type === "ok" || type === "info")) {
    statusTimer = window.setTimeout(clearStatus, options.action ? 9000 : 6000);
  }
}

function clearStatus() {
  window.clearTimeout(statusTimer);
  elements.statusBar.classList.add("hidden");
}

// Compatibilidad con las llamadas anteriores.
function showMessage(_element, text, isError = false) {
  notify(text, isError ? "error" : "ok");
}

// Marca el campo que falta, lo lleva a la vista y explica qué hacer.
function markInvalid(input, text) {
  input.classList.add("invalid");
  input.setAttribute("aria-invalid", "true");
  notify(text, "error");
  scrollBelowStatus(document.querySelector(`label[for="${input.id}"]`) || input);
  input.focus({ preventScroll: true });
}

function clearInvalid(input) {
  input.classList.remove("invalid");
  input.removeAttribute("aria-invalid");
}

// Bloquea el botón y cambia su texto mientras se espera al servidor (U12).
async function withBusy(button, busyText, task) {
  const original = button.innerHTML; // conserva los íconos SVG del botón (P11)
  button.disabled = true;
  button.textContent = busyText;
  try {
    return await task();
  } finally {
    button.disabled = false;
    button.innerHTML = original;
  }
}

// fetch con mensaje claro cuando no hay respuesta del servidor.
async function apiFetch(url, options = {}) {
  // P21: toda petición lleva la sesión en la cabecera X-Session-Id.
  const headers = new Headers(options.headers || {});
  if (state.sessionId) headers.set("X-Session-Id", state.sessionId);
  let response;
  // P15: si el servidor no contesta en 10 s (Wi-Fi conectado pero sin llegar al servidor),
  // se toma como sin conexión en vez de dejar la pantalla esperando.
  const control = new AbortController();
  const espera = window.setTimeout(() => control.abort(), options.timeoutMs || 10000);
  try {
    response = await fetch(url, { ...options, headers, signal: control.signal });
  } catch (error) {
    setOnline(false);
    const sinRed = new Error("No hay conexión. Revisa el Wi-Fi e intenta de nuevo.");
    sinRed.offline = true;
    throw sinRed;
  } finally {
    window.clearTimeout(espera);
  }
  if (!connection.online) setOnline(true);
  // Sesión vencida o no válida: volver a la pantalla de clave (los pendientes quedan en el servidor).
  if (response.status === 401 && state.user && !url.startsWith("/api/login")) {
    resetToLogin();
    notify("La sesión venció o no es válida. Vuelve a entrar con tu PIN; tus pendientes siguen guardados.", "error");
    throw new Error("La sesión venció. Vuelve a entrar con tu PIN.");
  }
  return response;
}

// ---------- P14 · Aviso sin conexión ----------
// U4: antes, si se caía la red no pasaba nada en pantalla. Ahora hay un aviso fijo,
// un botón «Reintentar», revisión automática cada 10 s y, al volver la red, se suben
// los pendientes que no habían llegado al servidor.
const connection = { online: true, timer: null };

function setOnline(isOnline, detail) {
  const changed = connection.online !== isOnline;
  connection.online = isOnline;
  if (!isOnline) {
    renderOfflineStatus();
    if (!connection.timer) connection.timer = window.setInterval(checkServer, 10000);
    return;
  }
  window.clearInterval(connection.timer);
  connection.timer = null;
  renderOfflineStatus();
  if (changed) onReconnect();
}

async function checkServer() {
  try {
    const control = new AbortController();
    const espera = window.setTimeout(() => control.abort(), 5000);
    const response = await fetch("/api/health", { cache: "no-store", signal: control.signal }).finally(() => window.clearTimeout(espera));
    if (!response.ok) throw new Error();
    setOnline(true);
    return true;
  } catch (error) {
    setOnline(false);
    return false;
  }
}

async function onReconnect() {
  if (!state.user) return;
  refreshDeviceCatalog();
  // P15: primero lo hecho sin conexión (recepciones y confirmaciones), en el orden en que pasó.
  const enviados = state.cola.length ? await syncQueue() : 0;
  const pendingToSync = pendingList().filter((entry) => state.unsynced.has(String(entry.id)));
  if (!pendingToSync.length) {
    if (!enviados && !state.cola.length) notify("Conexión recuperada.", "ok");
    return;
  }
  let ok = 0;
  for (const entry of pendingToSync) {
    if (await syncPending(entry)) ok += 1;
  }
  notify(`Conexión recuperada. ${ok} pendiente(s) quedaron a salvo.`, ok === pendingToSync.length ? "ok" : "warn");
}

async function retryConnection() {
  const ok = await withBusy(elements.retryButton, "Probando…", checkServer);
  if (!ok) { notify("Todavía sin conexión. Revisa el Wi-Fi y vuelve a intentar.", "error"); return; }
  // P15: si un cambio no se pudo enviar, «Reintentar» lo vuelve a intentar.
  if (state.cola.length) { state.cola.forEach((op) => { delete op.error; }); await syncQueue(); }
}

// Lleva la pantalla hasta la tarjeta y la resalta, para que se note que algo cambió (FH 2).
function revealCard(container, className = "found") {
  container.classList.remove("found", "not-found");
  void container.offsetWidth; // reinicia la animación si se escanea dos veces seguidas
  container.classList.add(className);
  // P04: se deja arriba la fila de escaneo; debajo caben la tarjeta, el formulario y «Guardar».
  scrollBelowStatus(container === elements.scannerResult ? document.querySelector(".scan-row") : container);
}

// Desplaza hasta el elemento dejando espacio para la barra de mensajes fija.
function scrollBelowStatus(element) {
  const alertsHeight = elements.topAlerts.offsetHeight;
  const barSpace = alertsHeight ? alertsHeight + 20 : 12;
  const top = element.getBoundingClientRect().top + window.scrollY - barSpace;
  window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
}

function showTab(target) {
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.target === target);
  });
  document.querySelectorAll(".panel").forEach((panel) => {
    panel.classList.toggle("active", panel.id === target);
  });
  if (target === "scannerPanel") { refreshLlegada(); focusScanner(); }
  updateActionBar();
}

// Formato único de presentación del producto: siempre [código] — [nombre].
function formatProducto(codigo, nombre) {
  return `${codigo || "—"} — ${nombre || ""}`.trim();
}

// ---------- P05 · Cantidad, unidad y conversión ----------
// Regla del catálogo (hoja Reglas_validacion, D9):
//   cantidad en unidad de planta = cantidad que llega × unidades por empaque × factor.
// Antes se usaba solo cantidad × factor (R1): 1 caja de 6 × 3,785 L quedaba en 3,785 L.
const numberFormat = new Intl.NumberFormat("es-EC", { maximumFractionDigits: 3 });

function fmtNum(value) {
  return numberFormat.format(Number(value) || 0);
}

function unitText(unit) {
  const u = (unit || "").toLowerCase();
  return { l: "L", unid: "unid.", unidad: "unid." }[u] || unit || "";
}

function pluralUnit(unit, quantity = 2) {
  if (!unit) return "";
  if (unit === "lamina") return Number(quantity) === 1 ? "lámina" : "láminas";
  if (Number(quantity) === 1) return unit;
  return /[aeiou]$/i.test(unit) ? `${unit}s` : `${unit}es`;
}

function packSize(product) {
  const n = Number(product.cantidad_por_caja);
  return n > 0 ? n : 1;
}

function convertQty(quantity, product) {
  const value = Number(quantity) * packSize(product) * Number(product.factor_conversion);
  return Math.round(value * 1000) / 1000;
}

// «× 6 × 3,785 L»: cómo se llega a la cantidad en unidad de planta (se omiten los 1).
function conversionFactors(product) {
  const parts = [];
  const pack = packSize(product);
  const factor = Number(product.factor_conversion);
  if (pack !== 1) parts.push(fmtNum(pack));
  if (factor !== 1) parts.push(`${fmtNum(factor)} ${unitText(product.unidad_planta)}`);
  return parts;
}

// Pone la unidad junto al campo y en la etiqueta: «Cantidad que llega (cajas) *».
function setQtyUnit(prefix, product) {
  document.getElementById(`${prefix}QtyLabel`).textContent =
    `Cantidad (${pluralUnit(product.unidad_llega)}) *`;
  document.getElementById(`${prefix}QtyUnit`).textContent = pluralUnit(product.unidad_llega);
}

// Recalcula la conversión cada vez que se escribe la cantidad.
function updateConversion(prefix) {
  const line = document.getElementById(`${prefix}Conversion`);
  const product = state.selectedProduct;
  if (!product) {
    line.textContent = "";
    line.classList.remove("has-value");
    return;
  }
  const qty = Number(document.getElementById(`${prefix}Qty`).value);
  const plant = unitText(product.unidad_planta);
  if (!qty || qty <= 0) {
    line.classList.remove("has-value");
    line.textContent = `Escribe la cantidad para ver cuánto es en ${plant}.`;
    return;
  }
  const factors = conversionFactors(product);
  const detail = factors.length
    ? `${fmtNum(qty)} ${pluralUnit(product.unidad_llega, qty)} × ${factors.join(" × ")}`
    : "";
  line.classList.add("has-value");
  line.innerHTML = `= <strong>${escapeHtml(fmtNum(convertQty(qty, product)))} ${escapeHtml(plant)}</strong>` +
    (detail ? `<span class="conversion-detail">${escapeHtml(detail)}</span>` : "");
}

// ---------- P20 · Reglas de validación (las mismas que backend/reglas.py) ----------
// El servidor es el que manda; aquí se repiten para avisar al tocar «Guardar» y no
// recién al confirmar toda la lista.
const REGLAS = {
  topeCantidad: 10000,          // SUPUESTO: tope general en la unidad de llegada
  loteMax: 30,
  lotePatron: /^[A-Z0-9][A-Z0-9\-/.]*$/,
  tempMin: -30, tempMax: 60,
  tempOkMin: -25, tempOkMax: 25, // SUPUESTO: hasta tener tipo de bodega en el catálogo
  diasMinVencimiento: 30,        // SUPUESTO (P08): aviso si vence antes; Cyrano define el valor
};

// ---------- P08 · Validaciones de uso ----------
function daysUntil(isoDate) {
  const [y, m, d] = isoDate.split("-").map(Number);
  const hoy = new Date();
  const a = Date.UTC(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
  return Math.round((Date.UTC(y, m - 1, d) - a) / 86400000);
}

const fechaLarga = new Intl.DateTimeFormat("es-EC", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

// FH 14: la fecha se muestra en palabras (evita confundir día y mes) con los días que faltan.
function updateCaducidadHint() {
  const hint = document.getElementById("scannerCadHint");
  const value = elements.scannerCaducidad.value;
  hint.className = "field-hint";
  if (!value) { hint.textContent = ""; return; }
  const dias = daysUntil(value);
  const [y, m, d] = value.split("-").map(Number);
  const texto = fechaLarga.format(new Date(Date.UTC(y, m - 1, d)));
  if (dias <= 0) {
    hint.textContent = `${texto} · ya venció`;
    hint.classList.add("hint-error");
  } else if (dias < REGLAS.diasMinVencimiento) {
    hint.textContent = `${texto} · vence en ${dias} día(s): menos de ${REGLAS.diasMinVencimiento}`;
    hint.classList.add("hint-warn");
  } else {
    hint.textContent = `${texto} · vence en ${dias} días`;
  }
}

// FH 18: limpia todo el formulario al cambiar de producto (antes quedaban el lote y la caducidad).
function resetProductForm() {
  elements.scannerLote.classList.remove("from-code");
  elements.scannerCaducidad.classList.remove("from-code");
  elements.scannerQty.value = "";
  elements.scannerLote.value = "";
  elements.scannerCaducidad.value = "";
  resetQc("scanner");
  document.querySelector(".qc-details")?.removeAttribute("open");
  ["scannerQty", "scannerLote", "scannerCaducidad", "scannerEstadoGroup"].forEach((id) => clearInvalid(document.getElementById(id)));
  updateCaducidadHint();
}

// ¿Hay datos escritos que se perderían al cambiar de producto?
function productFormDirty() {
  if (!state.selectedProduct || elements.scannerActions.classList.contains("hidden")) return false;
  return Boolean(elements.scannerQty.value || elements.scannerLote.value || elements.scannerCaducidad.value || qcEl("scanner", "EstadoQc").value);
}

async function confirmDiscard() {
  if (!productFormDirty()) return true;
  const actual = state.selectedProduct;
  const choice = await askDialog({
    title: state.editingId ? "Hay cambios sin guardar" : "Hay datos sin guardar",
    text: `${formatProducto(actual.codigo_cyrano, actual.nombre_producto)} tiene datos escritos que no se guardaron. Si cambias de producto, se borran.`,
    actions: [
      { label: "Seguir con este producto", value: "keep" },
      { label: "Descartar y cambiar", value: "discard", variant: "secondary" },
    ],
  });
  return choice === "discard";
}

// FH 19 / R6: si el código de barras está en varios productos, se elige el que llegó.
async function chooseProduct(products, barcode) {
  const choice = await askDialog({
    title: `El código ${barcode} está en ${products.length} productos`,
    text: "Elige la presentación que llegó: mira en la etiqueta si es la unidad suelta, el paquete o la caja.",
    actions: [
      ...products.map((p, i) => ({ label: `${p.codigo_cyrano} — ${p.nombre_producto} (1 ${p.unidad_llega} = ${fmtNum(convertQty(1, p))} ${unitText(p.unidad_planta)})`, value: String(i), variant: "btn-outline choice-button" })),
      { label: "Cancelar", value: "cancel", variant: "link" },
    ],
  });
  return choice === "cancel" ? null : products[Number(choice)] || null;
}

function normalizarLote(valor) {
  return (valor || "").trim().toUpperCase();
}

// Id único por línea, creado en la tablet: el servidor ignora el reenvío de la misma
// línea (doble toque) pero guarda dos líneas iguales y legítimas (D11).
function newLineId() {
  return Date.now() * 1000 + Math.floor(Math.random() * 1000);
}

// ---------- Control de calidad (QC) ----------
// QC genérico para todos los productos. Los campos viven en cada panel (scanner|provider)
// con IDs prefijados, así que se leen/limpian por prefijo.
//
// FUTURO — QC por producto: aquí se resolvería una plantilla por ArticuloID
// (state.selectedProduct.id) para pintar checks específicos del producto en vez de
// los genéricos; el resto del flujo (semáforo, bloqueo, guardado) no cambiaría.
const QC_ESTADO_CONFIRMABLE = "aprobado";

// ---------- v3 · Controles de calidad según la familia del producto ----------
// La familia son las letras del código Cyrano (LAC041 → LAC). La tabla viene del servidor
// (insumos/controles_calidad.csv) y queda guardada en el equipo para usarla sin conexión.
const QC_PUNTOS = { empaque: "EmpaqueOk", sin_humedad: "SinHumedad", temperatura: "TemperaturaOk",
  aspecto_olor: "AspectoOlorOk", documentacion: "DocProveedorOk" };
const QC_NOMBRES = { empaque: "Empaque OK", sin_humedad: "Sin humedad", temperatura: "Temperatura OK",
  aspecto_olor: "Aspecto / olor OK", documentacion: "Documentación proveedor OK" };
state.controles = (() => {
  try { return JSON.parse(localStorage.getItem("cyrano.controles") || "null"); } catch (error) { return null; }
})();

async function loadControles() {
  try {
    const response = await apiFetch("/api/calidad/controles");
    if (!response.ok) return;
    state.controles = await response.json();
    try { localStorage.setItem("cyrano.controles", JSON.stringify(state.controles)); } catch (error) { /* sin espacio */ }
  } catch (error) { /* sin red: se usa la tabla guardada */ }
}

function controlesDe(codigo) {
  const familia = (String(codigo || "").match(/^[A-Za-z]+/) || [""])[0].toUpperCase();
  const t = state.controles;
  if (!t) return { familia, grupo: "", puntos: Object.keys(QC_PUNTOS) }; // sin tabla: se muestran todos
  const datos = t.familias?.[familia] || t.defecto || { grupo: "", puntos: [] };
  return { familia, grupo: datos.grupo || "", puntos: datos.puntos || [] };
}

// Muestra solo los controles que aplican al producto; los demás se ocultan y se desmarcan.
function applyQcControls(product) {
  const box = document.getElementById("qcControles");
  if (!box) return;
  clearInvalid(box.querySelector(".qc-checks"));
  clearInvalid(qcEl("scanner", "TempRecepcion"));
  if (!product) { box.classList.add("hidden"); return; }
  const c = controlesDe(product.codigo_cyrano);
  box.classList.toggle("hidden", c.puntos.length === 0);
  document.getElementById("qcControlesTitulo").textContent = `Controles de este producto${c.grupo ? ` · ${c.grupo}` : ""}`;
  box.querySelectorAll("[data-punto]").forEach((row) => {
    const aplica = c.puntos.includes(row.dataset.punto);
    row.classList.toggle("hidden", !aplica);
    if (!aplica) row.querySelector("input").checked = false;
  });
  const conTemp = c.puntos.includes("temperatura");
  document.getElementById("scannerTempBox").classList.toggle("hidden", !conTemp);
  if (!conTemp) qcEl("scanner", "TempRecepcion").value = "";
}

function qcEl(prefix, name) {
  return document.getElementById(prefix + name);
}

function readQc(prefix) {
  const temp = qcEl(prefix, "TempRecepcion").value;
  return {
    estado_qc: qcEl(prefix, "EstadoQc").value,
    responsable_qc: qcEl(prefix, "ResponsableQc").value.trim(),
    observaciones_qc: qcEl(prefix, "ObservacionesQc").value.trim(),
    empaque_ok: qcEl(prefix, "EmpaqueOk").checked,
    sin_humedad: qcEl(prefix, "SinHumedad").checked,
    temperatura_ok: qcEl(prefix, "TemperaturaOk").checked,
    aspecto_olor_ok: qcEl(prefix, "AspectoOlorOk").checked,
    documentacion_proveedor_ok: qcEl(prefix, "DocProveedorOk").checked,
    temperatura_recepcion: temp === "" ? null : Number(temp),
    // P16: el motivo solo va si el lote no queda aprobado.
    motivo_qc: qcEl(prefix, "EstadoQc").value && qcEl(prefix, "EstadoQc").value !== QC_ESTADO_CONFIRMABLE
      ? qcEl(prefix, "MotivoQc").value.trim() : "",
  };
}

function resetQc(prefix) {
  qcEl(prefix, "EstadoQc").value = "";
  // P12 / FH 17: el responsable de calidad se llena con quien entró a la app (se puede cambiar).
  qcEl(prefix, "ResponsableQc").value = state.user?.nombre || "";
  qcEl(prefix, "ObservacionesQc").value = "";
  ["EmpaqueOk", "SinHumedad", "TemperaturaOk", "AspectoOlorOk", "DocProveedorOk"]
    .forEach((n) => { qcEl(prefix, n).checked = false; });
  qcEl(prefix, "TempRecepcion").value = "";
  qcEl(prefix, "MotivoQc").value = "";
  updateSemaforo(prefix);
}

// Semáforo en el formulario: verde (aprobado), amarillo (cuarentena), rojo (rechazado).
function updateSemaforo(prefix) {
  const estado = qcEl(prefix, "EstadoQc").value;
  const sem = qcEl(prefix, "Semaforo");
  sem.className = "semaforo " + (estado ? `semaforo-${estado}` : "semaforo-vacio");
  sem.title = estado ? `Calidad: ${estado}` : "Estado de calidad";
  // P04: estado en tres botones (un toque); el select oculto sigue siendo el valor.
  document.querySelectorAll(`#${prefix}EstadoGroup .seg`).forEach((button) => {
    const on = button.dataset.estado === estado;
    button.classList.toggle("is-on", on);
    button.setAttribute("aria-checked", on ? "true" : "false");
  });
  // P16: al elegir cuarentena o rechazado se avisa qué significa y se pide el motivo.
  const box = qcEl(prefix, "MotivoBox");
  if (box) {
    const aviso = AVISOS_QC[estado];
    box.classList.toggle("hidden", !aviso);
    box.classList.toggle("is-rechazado", estado === "rechazado");
    qcEl(prefix, "QcAviso").innerHTML = aviso || "";
    qcEl(prefix, "MotivoLabel").textContent = estado === "rechazado" ? "Motivo del rechazo *" : "Motivo de la cuarentena *";
  }
}

const AVISOS_QC = {
  cuarentena: "<strong>Cuarentena:</strong> se registra, pero <strong>no queda disponible</strong> hasta que se libere. Sepáralo del resto y avisa al supervisor.",
  rechazado: "<strong>Rechazado:</strong> se registra con su motivo y <strong>no entra al inventario</strong>. No lo guardes junto a lo aprobado.",
};

// Badge de estado QC con su color para la tabla y la trazabilidad.
function qcBadge(estado) {
  const e = (estado || "").toLowerCase();
  const clase = e === "aprobado" ? "qc-aprobado"
    : e === "cuarentena" ? "qc-cuarentena"
    : e === "rechazado" ? "qc-rechazado" : "qc-sin";
  const texto = e ? e.charAt(0).toUpperCase() + e.slice(1) : "Sin estado";
  return `<span class="qc-badge ${clase}">${escapeHtml(texto)}</span>`;
}

// P16: motivo de cuarentena/rechazo y, si la cuarentena se resolvió, quién y por qué.
function qcNote(entry) {
  const partes = [];
  if (entry.motivo_qc) partes.push(escapeHtml(entry.motivo_qc));
  if (entry.qc_resuelto_por) {
    const verbo = (entry.estado_qc || "").toLowerCase() === "aprobado" ? "Liberado" : "Rechazado";
    partes.push(`${verbo} por ${escapeHtml(entry.qc_resuelto_por)} a las ${escapeHtml(hhmm(entry.qc_resuelto_at))}: ${escapeHtml(entry.qc_resolucion || "")}`);
  }
  return partes.length ? `<span class="qc-note">${partes.join("<br>")}</span>` : "";
}

// ---------- P12 / U3 · Ayudas cortas al tocar un campo ----------
// Una sola línea gris debajo del campo que se está usando: ayuda a quien recién empieza
// sin alargar el formulario para quien ya sabe (se muestra solo la del campo enfocado).
const AYUDAS = {
  usuario: "Tu nombre, como te lo dio el supervisor.",
  clave: "Los 6 números que te entregaron. No los compartas.",
  recProveedor: "Escribe parte del nombre y elige de la lista. Si no está, escríbelo completo.",
  recDocNumero: "El número del reporte de esta recepción. Solo números.",
  recLlegada: "La hora en que se recibe al proveedor en la bodega. Se propone la hora actual.",
  barcodeInput: "Escanea la etiqueta. Si no tiene código, escribe parte del nombre.",
  scannerQty: "En la unidad del proveedor.",
  scannerLote: "Como está en la etiqueta o en la caja.",
  scannerCaducidad: "La fecha de vencimiento de la etiqueta. Si solo trae mes y año, pon el último día de ese mes.",
  scannerMotivoQc: "Por qué no se aprueba. Elige un motivo de arriba o escríbelo.",
  scannerResponsableQc: "Ya está tu nombre. Cámbialo si revisó otra persona.",
  scannerTempRecepcion: "Mide la temperatura del producto al recibirlo. Este producto la lleva por ser frío o congelado.",
};

function showFieldHelp(input) {
  const texto = AYUDAS[input.id];
  if (!texto) return;
  let hint = document.getElementById(`${input.id}Ayuda`);
  if (!hint) {
    hint = document.createElement("p");
    hint.id = `${input.id}Ayuda`;
    hint.className = "field-help";
    // Va debajo de la fila completa si el campo comparte fila (cantidad + unidad, tipo + número, escanear + Buscar).
    const ancla = input.closest(".qty-row, .doc-row, .scan-row, .pin-boxes, .clearable") || input;
    ancla.insertAdjacentElement("afterend", hint);
    const previo = input.getAttribute("aria-describedby");
    input.setAttribute("aria-describedby", previo ? `${previo} ${hint.id}` : hint.id);
  }
  hint.textContent = texto;
  hint.hidden = false;
}

// La ayuda NO se cierra al salir del campo: si se cerrara, lo de abajo subiría justo cuando
// el dedo toca un botón (p. ej. «Abrir recepción») y el toque caería en otro lado.
// Se cierra cuando se toca otro campo con ayuda.
function setupFieldHelp() {
  Object.keys(AYUDAS).forEach((id) => {
    const input = document.getElementById(id);
    if (!input) return;
    input.addEventListener("focus", () => {
      document.querySelectorAll(".field-help").forEach((h) => { if (h.id !== `${id}Ayuda`) h.hidden = true; });
      showFieldHelp(input);
    });
  });
}

// ---------- P06 · No perder trabajo ----------
const SESSION_KEY = "cyrano.sesion";

function isPendingEntry(entry) {
  return Boolean(entry.id) && String(entry.id).length > 8;
}

function pendingList() {
  return state.entries.filter(isPendingEntry);
}

// Recuerda la sesión en esta pestaña: recargar la página ya no saca al operador.
function saveSession() {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ user: state.user, sessionId: state.sessionId }));
  } catch (error) { /* almacenamiento no disponible: solo se pierde la comodidad */ }
}

function clearSession() {
  try { sessionStorage.removeItem(SESSION_KEY); } catch (error) { /* nada */ }
}

function readSession() {
  try { return JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null"); } catch (error) { return null; }
}

// Diálogo propio. Devuelve el valor del botón tocado ("cancel" si se cierra).
// Con `input`, muestra un campo de texto (p. ej. el motivo de una anulación) y
// devuelve { value, text }; los botones con requiresInput exigen el largo mínimo.
function askDialog({ title, text, actions, input = null, html = null }) {
  return new Promise((resolve) => {
    const dialog = elements.appDialog;
    elements.appDialogTitle.textContent = title;
    if (html !== null) elements.appDialogText.innerHTML = html; // armado con escapeHtml
    else elements.appDialogText.textContent = text;
    elements.appDialogText.classList.toggle("is-html", html !== null);
    elements.appDialogActions.innerHTML = "";
    dialog.querySelector(".dialog-field")?.remove();
    let field = null;
    let fieldError = null;
    if (input) {
      const wrap = document.createElement("div");
      wrap.className = "dialog-field";
      const label = document.createElement("label");
      label.textContent = input.label;
      label.htmlFor = "appDialogInput";
      field = document.createElement("textarea");
      field.id = "appDialogInput";
      field.rows = 3;
      field.maxLength = input.maxLength || 300;
      field.placeholder = input.placeholder || "";
      fieldError = document.createElement("p");
      fieldError.className = "dialog-field-error";
      field.addEventListener("input", () => { field.classList.remove("invalid"); fieldError.textContent = ""; });
      wrap.append(label, field, fieldError);
      elements.appDialogActions.before(wrap);
    }
    actions.forEach((action) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = action.label;
      if (action.variant) button.className = action.variant;
      button.addEventListener("click", () => {
        if (action.requiresInput && field && field.value.trim().length < (input.minLength || 1)) {
          field.classList.add("invalid");
          fieldError.textContent = input.minLengthMessage || `Escribe al menos ${input.minLength} caracteres.`;
          field.focus();
          return;
        }
        dialog.close(action.value);
      });
      elements.appDialogActions.appendChild(button);
    });
    dialog.addEventListener("close", () => {
      const value = dialog.returnValue || "cancel";
      resolve(input ? { value, text: field.value.trim() } : value);
    }, { once: true });
    dialog.returnValue = "";
    dialog.showModal();
    if (field) field.focus();
  });
}

// Guarda (o actualiza) un pendiente en el servidor.
async function syncPending(entry) {
  // P15: si la recepción todavía es solo del equipo, el pendiente espera a que se envíe.
  if (esLocal(entry.recepcion_id) || !connection.online) {
    state.unsynced.add(String(entry.id));
    persistLocal();
    return false;
  }
  try {
    const response = await apiFetch(`/api/pending/${encodeURIComponent(entry.id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_id: state.sessionId, datos: entry }),
    });
    if (!response.ok) throw new Error();
    state.unsynced.delete(String(entry.id));
    return true;
  } catch (error) {
    state.unsynced.add(String(entry.id));
    persistLocal();
    return false;
  }
}

// Trae los pendientes guardados del usuario (al entrar o al recargar).
async function loadPending() {
  const response = await apiFetch(`/api/pending?session_id=${encodeURIComponent(state.sessionId)}`);
  if (response.status === 401) {
    const error = new Error("La sesión venció. Vuelve a entrar con tu PIN.");
    error.sessionExpired = true;
    throw error;
  }
  if (!response.ok) throw new Error("No se pudieron cargar los pendientes guardados.");
  const pending = await response.json();
  state.entries = [...pending.filter(isPendingEntry), ...state.entries.filter((e) => !isPendingEntry(e))];
  return pending.length;
}

// ¿Hay un producto a medio llenar en el formulario?
function formHasData() {
  if (!state.selectedProduct) return false;
  return ["scanner"].some((prefix) =>
    document.getElementById(`${prefix}Qty`).value || document.getElementById(`${prefix}Lote`).value);
}

// Botón atrás de Android (U13): dentro de la app vuelve a la pantalla de escaneo
// en vez de salir; nunca saca al operador ni borra nada.
function armBackGuard() {
  history.pushState({ cyranoGuard: true }, "");
}

function onBackButton() {
  if (!state.user) return;
  if (elements.appDialog.open) {
    elements.appDialog.close("cancel");
  } else if (!document.getElementById("scannerPanel").classList.contains("active")) {
    showTab("scannerPanel");
  } else {
    const n = pendingList().length;
    notify(
      "Para salir usa el botón de apagado, arriba a la derecha." +
        (n ? ` Tus ${n} ingreso(s) pendientes están guardados.` : ""),
      "info"
    );
  }
  armBackGuard();
}

// Aviso del navegador antes de cerrar o recargar solo si algo se perdería de verdad:
// un producto a medio llenar o pendientes que no llegaron al servidor.
function onBeforeUnload(event) {
  if (!state.user) return;
  // P15: los pendientes sin enviar quedan guardados en el equipo; solo se avisa si no se pudieron guardar.
  if ((state.unsynced.size && !state.guardadoEnEquipo) || formHasData()) {
    event.preventDefault();
    event.returnValue = "";
  }
}

// ---------- P15 · Trabajo sin conexión ----------
// Sin red se sigue trabajando: el catálogo está guardado en el equipo y lo que se hace
// (abrir, confirmar, cerrar) va a una cola con la hora real en que pasó.
// Al volver la red, la cola se envía en orden; el servidor valida esas horas y marca los
// registros como «sin conexión». Todo queda guardado en el equipo (localStorage) por usuario.
const OFF = window.CyranoOffline;
state.cola = [];
state.mapa = {};
state.porEnviar = [];
state.guardadoEnEquipo = true;
let sincronizando = false;

function esLocal(id) { return String(id || "").startsWith("L"); }
function idServidor(id) { return esLocal(id) && state.mapa[id] ? state.mapa[id] : id; }
// Sin conexión, o con cambios esperando, lo nuevo va a la cola para respetar el orden.
function debeEncolar() { return !connection.online || state.cola.length > 0 || (state.reception && esLocal(state.reception.id)); }

function persistLocal() {
  if (!state.user) return;
  state.guardadoEnEquipo = OFF.guardarTrabajo(state.user.nombre, {
    reception: state.reception, pendientes: pendingList(), unsynced: [...state.unsynced],
    cola: state.cola, mapa: state.mapa, porEnviar: state.porEnviar, guardado_at: OFF.ahoraEc(),
  });
}

function encolar(op) {
  state.cola.push({ id: `op${Date.now()}${Math.random().toString(36).slice(2, 6)}`, creado_at: OFF.ahoraEc(), ...op });
  persistLocal();
  renderOfflineStatus();
  if (connection.online) syncQueue();
}

function renderOfflineStatus() {
  const n = state.cola.length;
  if (!connection.online) {
    elements.offlineDetail.textContent = `Sigues trabajando en este equipo${n ? ` (${n} cambio${n > 1 ? "s" : ""} por enviar)` : ""}. Se envía solo cuando vuelva la red.`;
    elements.offlineBanner.classList.remove("hidden");
    return;
  }
  const conError = state.cola.find((op) => op.error);
  if (conError) {
    elements.offlineDetail.textContent = `${n} cambio(s) hechos sin conexión no se pudieron enviar: ${conError.error} Avisa al supervisor.`;
    elements.offlineBanner.classList.remove("hidden");
    return;
  }
  elements.offlineBanner.classList.add("hidden");
}

async function refreshDeviceCatalog() {
  try {
    const response = await apiFetch(`/api/catalogo/equipo?huella=${encodeURIComponent(OFF.huellaCatalogo() || "")}`, { timeoutMs: 30000 });
    if (!response.ok) return;
    const datos = await response.json();
    if (!datos.sin_cambios && !OFF.guardarCatalogo(datos)) {
      notify("No hay espacio en este equipo para guardar el catálogo: sin conexión no se podrá buscar.", "warn");
    }
  } catch (error) { /* se intenta de nuevo al volver la red */ }
}

function abrirRecepcionSinConexion({ proveedor, documento_tipo, documento_numero, llegada }) {
  const idLocal = `L${Date.now()}`;
  const horaLlegada = OFF.horaHoyEc(llegada);
  state.reception = {
    id: idLocal, proveedor, documento_tipo, documento_numero, hora_llegada: horaLlegada,
    hora_inicio_descarga: null, inicio_automatico: 0, hora_fin: null, estado: "abierta", ingresos_confirmados: 0, sin_conexion: 1,
  };
  encolar({ tipo: "abrir", rec: idLocal, datos: { proveedor, documento_tipo, documento_numero, hora_llegada_iso: horaLlegada, sin_conexion: true } });
  elements.recProveedor.value = "";
  elements.recDocNumero.value = "";
  elements.recLlegada.value = "";
  llegadaManual = false;
  renderReception();
  notify(`Recepción abierta en este equipo: ${proveedor} · ${docLabel(documento_tipo)} ${documento_numero}. Se envía sola cuando vuelva la red.`, "warn");
  focusScanner();
}

function confirmarSinConexion(pendingEntries, payload) {
  const ahora = OFF.ahoraEc();
  payload.entries.forEach((e) => { e.registrado_at = ahora; });
  encolar({ tipo: "confirmar", rec: state.reception ? state.reception.id : null, datos: payload });
  state.porEnviar.push(...pendingEntries.map((e) => ({ ...e, registrado_at: ahora, por_enviar: true })));
  state.entries = state.entries.filter((entry) => !isPendingEntry(entry));
  pendingEntries.forEach((e) => state.unsynced.delete(String(e.id)));
  if (state.reception) state.reception.ingresos_confirmados = (state.reception.ingresos_confirmados || 0) + pendingEntries.length;
  persistLocal();
  notify(`${pendingEntries.length} ingreso(s) confirmados en este equipo (sin conexión). Se envían solos cuando vuelva la red.${state.reception ? " Cuando termines, toca «Cerrar recepción»." : ""}`, "warn", { persist: true });
  renderReception();
  loadEntries();
}

function cerrarRecepcionSinConexion() {
  const rec = state.reception;
  if (!rec) return;
  const fin = OFF.ahoraEc();
  encolar({ tipo: "cerrar", rec: rec.id, datos: { ocurrio_at: fin, sin_conexion: true } });
  const total = minutesBetween(rec.hora_llegada, fin);
  state.reception = null;
  renderReception();
  notify(`Recepción cerrada en este equipo a las ${hhmm(fin)}: ${rec.ingresos_confirmados || 0} producto(s), ${total} min desde la hora de recepción. Se envía sola cuando vuelva la red.`, "warn", { persist: true });
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// La recepción abierta sin conexión ya existe en el servidor: se cambia su id en todo lo guardado.
function aplicarMapa(idLocal, idSrv) {
  state.mapa[idLocal] = idSrv;
  if (state.reception && String(state.reception.id) === String(idLocal)) state.reception = { ...state.reception, id: idSrv };
  state.entries.forEach((e) => { if (String(e.recepcion_id) === String(idLocal)) e.recepcion_id = idSrv; });
  state.porEnviar.forEach((e) => { if (String(e.recepcion_id) === String(idLocal)) e.recepcion_id = idSrv; });
}

// Envía un cambio de la cola. "ok" | "offline" | "sesion" | "error" (queda con el motivo).
async function enviarOperacion(op) {
  const recId = idServidor(op.rec);
  if (op.tipo === "inicio") return "ok"; // v3: «Empezar descarga» ya no existe; si quedó en la cola de antes, se descarta
  if (op.tipo !== "abrir" && op.rec && esLocal(recId)) { op.error = "falta abrir la recepción en el servidor."; return "error"; }
  let url;
  let body = op.datos;
  if (op.tipo === "abrir") url = "/api/recepciones";
  else if (op.tipo === "cerrar") url = `/api/recepciones/${recId}/cerrar`;
  else {
    url = "/api/entries/bulk";
    body = { ...op.datos, entries: op.datos.entries.map((e) => ({ ...e, recepcion_id: idServidor(e.recepcion_id), session_id: state.sessionId })) };
  }
  let response;
  try {
    response = await apiFetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch (error) {
    return error.offline ? "offline" : "sesion";
  }
  const data = await response.json().catch(() => ({}));
  if (response.ok) {
    if (op.tipo === "abrir") aplicarMapa(op.rec, data.id);
    if (op.tipo === "confirmar") {
      const enviados = new Set(op.datos.entries.map((e) => String(e.linea_id)));
      state.porEnviar = state.porEnviar.filter((e) => !enviados.has(String(e.id)));
    }
    return "ok";
  }
  // Ya se había hecho (se perdió la respuesta anterior): se toma como enviado.
  if (op.tipo === "abrir" && response.status === 409) {
    const abierta = await apiFetch("/api/recepciones/abierta").then((r) => r.json()).catch(() => null);
    if (abierta && abierta.proveedor === op.datos.proveedor && abierta.documento_tipo === op.datos.documento_tipo
      && abierta.documento_numero === op.datos.documento_numero) {
      aplicarMapa(op.rec, abierta.id);
      return "ok";
    }
  }
  if (op.tipo === "cerrar" && response.status === 422 && /cerrada/i.test(data.detail || "")) return "ok";
  op.error = `${data.detail || `error ${response.status}`}.`.replace(/\.\.$/, ".");
  return "error";
}

async function syncQueue() {
  if (sincronizando || !state.cola.length || !state.sessionId) return 0;
  sincronizando = true;
  let enviados = 0;
  try {
    while (state.cola.length) {
      const resultado = await enviarOperacion(state.cola[0]);
      if (resultado !== "ok") break;
      state.cola.shift();
      enviados += 1;
      persistLocal();
    }
  } finally {
    sincronizando = false;
    persistLocal();
    renderOfflineStatus();
  }
  if (!enviados) return 0;
  // Los pendientes de una recepción que ya existe en el servidor también se guardan allá.
  for (const entry of pendingList().filter((e) => state.unsynced.has(String(e.id)) && !esLocal(e.recepcion_id))) {
    await syncPending(entry);
  }
  notify(state.cola.length
    ? `Se enviaron ${enviados} cambio(s) hechos sin conexión; faltan ${state.cola.length}.`
    : `Listo: se enviaron ${enviados} cambio(s) hechos sin conexión.`, state.cola.length ? "warn" : "ok");
  if (!state.cola.length) {
    await loadReception();
    await loadEntries();
  }
  return enviados;
}

// ---------- P02 · Recepción como unidad ----------
// U1: la app trabajaba producto por producto. Ahora primero se abre la recepción
// (proveedor, factura o guía, hora de llegada), los productos cuelgan de ella y al
// cerrarla se guarda la hora de fin. Las horas se guardan con zona (-05:00) en el servidor.

// "2026-11-10T08:15:00-05:00" → "08:15" (la hora ya viene en hora de Ecuador).
function hhmm(iso) {
  return iso ? String(iso).slice(11, 16) : "--:--";
}

function minutesBetween(a, b) {
  if (!a || !b) return null;
  return Math.round((new Date(b) - new Date(a)) / 60000);
}

// v3: «Hora de recepción» se mantiene en la hora actual mientras no haya recepción abierta y la
// persona no la haya cambiado a mano (antes se quedaba con la hora en que se mostró la pantalla).
let llegadaManual = false;
function refreshLlegada() {
  if (state.reception) return;
  if (!elements.recLlegada.value) llegadaManual = false;
  if (llegadaManual || document.activeElement === elements.recLlegada) return;
  const ahora = nowHHMM();
  if (elements.recLlegada.value !== ahora) elements.recLlegada.value = ahora;
}

function nowHHMM() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

// v3: las recepciones nuevas llevan número de reporte; las anteriores, factura o guía.
function docLabel(tipo) {
  return { guia: "Guía de remisión", factura: "Factura" }[tipo] || "Reporte";
}

// v3: la recepción se abre en «Recibir» y solo el escaneo la necesita. «Registrados» (con el Excel),
// «Etiquetas» y «Administración» se pueden usar a cualquier hora del día.
const TABS_CON_RECEPCION = [];
function lockTabsWithoutReception(sinRecepcion) {
  document.querySelectorAll(".tab").forEach((tab) => {
    const bloquear = sinRecepcion && TABS_CON_RECEPCION.includes(tab.dataset.target);
    tab.disabled = bloquear;
    tab.classList.toggle("tab-locked", bloquear);
    tab.title = bloquear ? "Primero abre una recepción" : "";
    if (bloquear && tab.classList.contains("active")) showTab("scannerPanel");
  });
}

function receptionPending() {
  if (!state.reception) return [];
  return pendingList().filter((entry) => String(entry.recepcion_id) === String(state.reception.id));
}

function renderReception() {
  const rec = state.reception;
  document.body.classList.toggle("no-reception", !rec);
  lockTabsWithoutReception(!rec);
  elements.receptionCard.classList.toggle("is-open", Boolean(rec));
  elements.receptionNew.classList.toggle("hidden", Boolean(rec));
  elements.receptionOpen.classList.toggle("hidden", !rec);
  if (!rec) {
    refreshLlegada();
    renderPendingCards();
    updateActionBar();
    return;
  }
  elements.recProveedorText.textContent = rec.proveedor;
  elements.recDocText.textContent = `${docLabel(rec.documento_tipo)} ${rec.documento_numero}`;
  elements.recLlegadaText.textContent = hhmm(rec.hora_llegada);
  elements.recFinText.textContent = hhmm(rec.hora_fin);
  elements.receptionActions.style.gridTemplateColumns = "1fr";
  const pend = receptionPending().length;
  elements.recCounts.textContent = `${pend} pendiente(s) · ${rec.ingresos_confirmados || 0} confirmado(s)`;
  renderPendingCards();
  updateActionBar();
}

async function loadReception() {
  // P15: con cambios por enviar, la recepción del equipo es la más nueva.
  if (state.cola.length) { renderReception(); return; }
  try {
    const response = await apiFetch(`/api/recepciones/abierta?session_id=${encodeURIComponent(state.sessionId)}`);
    if (response.ok) state.reception = await response.json();
  } catch (error) { /* sin conexión: se mantiene lo último conocido */ }
  renderReception();
}

async function loadProviderList() {
  try {
    const response = await apiFetch("/api/proveedores");
    if (!response.ok) return;
    state.providerNames = await response.json();
    try { localStorage.setItem("cyrano.proveedores", JSON.stringify(state.providerNames)); } catch (e) { /* sin espacio */ }
    elements.recProveedores.innerHTML = state.providerNames
      .map((name) => `<option value="${escapeHtml(name)}"></option>`).join("");
  } catch (error) {
    // P15: sin conexión, la lista guardada en el equipo.
    try { state.providerNames = JSON.parse(localStorage.getItem("cyrano.proveedores") || "[]"); } catch (e) { state.providerNames = []; }
    elements.recProveedores.innerHTML = state.providerNames
      .map((name) => `<option value="${escapeHtml(name)}"></option>`).join("");
  }
}

async function openReception() {
  const proveedor = elements.recProveedor.value.trim().replace(/\s+/g, " ");
  const numero = elements.recDocNumero.value.trim();
  const llegada = elements.recLlegada.value;
  if (!proveedor) { markInvalid(elements.recProveedor, "Falta el proveedor."); return; }
  if (!numero) { markInvalid(elements.recDocNumero, "Falta el número de reporte."); return; }
  // v3: solo números y mayor que 0.
  if (!/^\d{1,20}$/.test(numero) || Number(numero) === 0) { markInvalid(elements.recDocNumero, "El número de reporte lleva solo números (mayor que 0)."); return; }
  if (!llegada) { markInvalid(elements.recLlegada, "Falta la hora de recepción."); return; }
  if (llegada > nowHHMM()) { markInvalid(elements.recLlegada, "La hora de recepción no puede ser futura."); return; }

  const known = state.providerNames.some((name) => name.toLowerCase() === proveedor.toLowerCase());
  if (state.providerNames.length && !known) {
    const choice = await askDialog({
      title: "Proveedor fuera de la lista",
      text: `«${proveedor}» no está en la lista de proveedores (compras de SAP). Revisa cómo está escrito o úsalo igual si es un proveedor nuevo.`,
      actions: [
        { label: "Corregir", value: "fix" },
        { label: "Usarlo igual", value: "use", variant: "secondary" },
      ],
    });
    if (choice !== "use") { elements.recProveedor.focus(); return; }
  }

  const datosRecepcion = { proveedor, documento_tipo: "reporte", documento_numero: numero, llegada };
  if (debeEncolar()) { abrirRecepcionSinConexion(datosRecepcion); return; }
  try {
    const response = await withBusy(elements.openReceptionButton, "Abriendo…", () => apiFetch("/api/recepciones", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        session_id: state.sessionId,
        proveedor,
        documento_tipo: "reporte",
        documento_numero: numero,
        hora_llegada: llegada,
      }),
    }));
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || "No se pudo abrir la recepción");
    state.reception = data;
    elements.recProveedor.value = "";
    elements.recDocNumero.value = "";
    elements.recLlegada.value = "";
    llegadaManual = false;
    renderReception();
    notify(`Recepción abierta: ${data.proveedor} · ${docLabel(data.documento_tipo)} ${data.documento_numero}. Escanea los productos.`, "ok");
    focusScanner();
  } catch (error) {
    if (error.offline) { abrirRecepcionSinConexion(datosRecepcion); return; }
    notify(error.message, "error");
  }
}

async function closeReception() {
  const rec = state.reception;
  if (!rec) return;
  const pend = receptionPending().length;
  if (pend) {
    const choice = await askDialog({
      title: `Tienes ${pend} producto(s) sin confirmar`,
      text: "Confírmalos antes de cerrar la recepción: están en la lista de pendientes, abajo.",
      actions: [
        { label: "Ver pendientes", value: "ver" },
        { label: "Cancelar", value: "cancel", variant: "link" },
      ],
    });
    if (choice === "ver") showPendingList();
    return;
  }
  const sinProductos = !rec.ingresos_confirmados;
  const choice = await askDialog({
    title: `¿Cerrar la recepción de ${rec.proveedor}?`,
    text: `Se guarda la hora de fin (${nowHHMM()}) y ya no se pueden agregar productos.` +
      (sinProductos ? " Ojo: esta recepción no tiene productos confirmados." : ""),
    actions: [
      { label: "Cerrar recepción", value: "close" },
      { label: "Cancelar", value: "cancel", variant: "link" },
    ],
  });
  if (choice !== "close") return;
  if (debeEncolar()) { cerrarRecepcionSinConexion(); return; }
  try {
    const response = await withBusy(elements.closeReceptionButton, "Cerrando…", () => apiFetch(`/api/recepciones/${rec.id}/cerrar`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_id: state.sessionId }),
    }));
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || "No se pudo cerrar la recepción");
    const total = minutesBetween(data.hora_llegada, data.hora_fin);
    state.reception = null;
    renderReception();
    notify(`Recepción cerrada a las ${hhmm(data.hora_fin)}: ${data.ingresos_confirmados} producto(s), ${total} min desde la hora de recepción.`, "ok", { persist: true });
    window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (error) {
    if (error.offline) { cerrarRecepcionSinConexion(); return; }
    notify(error.message, "error");
  }
}

// ---------- P03 · Exportar a Excel ----------
function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// v3: la exportación se abre desde el ícono del encabezado, en una ventana con las fechas.
function openExportDialog() {
  if (!elements.exportDesde.value) elements.exportDesde.value = todayISO();
  if (!elements.exportHasta.value) elements.exportHasta.value = todayISO();
  setExportMessage("");
  if (typeof elements.exportDialog.showModal === "function") elements.exportDialog.showModal();
  else elements.exportDialog.setAttribute("open", "");
}

function closeExportDialog() {
  if (elements.exportDialog.open) elements.exportDialog.close();
}

// Los avisos van dentro de la ventana: la barra de mensajes queda detrás mientras está abierta.
function setExportMessage(text) {
  let box = document.getElementById("exportMessage");
  if (!box) {
    box = document.createElement("p");
    box.id = "exportMessage";
    box.className = "message error";
    box.setAttribute("role", "alert");
    elements.exportButton.insertAdjacentElement("beforebegin", box);
  }
  box.textContent = text;
  box.hidden = !text;
}

async function exportExcel() {
  const desde = elements.exportDesde.value;
  const hasta = elements.exportHasta.value;
  const fallo = (input, text) => {
    input.classList.add("invalid");
    input.setAttribute("aria-invalid", "true");
    setExportMessage(text);
    input.focus();
  };
  if (!desde) { fallo(elements.exportDesde, "Elige la fecha «desde»."); return; }
  if (!hasta) { fallo(elements.exportHasta, "Elige la fecha «hasta»."); return; }
  if (hasta < desde) { fallo(elements.exportHasta, "La fecha «hasta» no puede ser anterior a «desde»."); return; }
  setExportMessage("");
  try {
    const blob = await withBusy(elements.exportButton, "Preparando…", async () => {
      const query = new URLSearchParams({ session_id: state.sessionId, desde, hasta });
      const response = await apiFetch(`/api/export?${query.toString()}`);
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.detail || "No se pudo preparar el Excel");
      }
      return response.blob();
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `cyrano_recepciones_${desde}_a_${hasta}.xlsx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    closeExportDialog();
    notify(`Excel descargado: recepciones del ${desde} al ${hasta}.`, "ok");
  } catch (error) {
    setExportMessage(error.message);
  }
}

// ---------- v3 · PIN en 6 cajas ----------
// El campo real es uno solo (transparente, encima de las cajas): así funcionan el teclado numérico,
// el autocompletado y el envío con «Enter». Las cajas solo muestran un punto por número.
function renderPin() {
  const input = elements.claveInput;
  const limpio = input.value.replace(/\D/g, "").slice(0, 6);
  if (input.value !== limpio) input.value = limpio;
  const enfocado = document.activeElement === input;
  elements.pinBoxes.querySelectorAll(".pin-box").forEach((box, i) => {
    box.classList.toggle("filled", i < limpio.length);
    box.classList.toggle("current", enfocado && i === Math.min(limpio.length, 5));
  });
  elements.pinBoxes.classList.toggle("invalid", input.classList.contains("invalid"));
}

async function login() {
  const usuario = elements.usuarioInput.value.trim();
  const clave = elements.claveInput.value.trim();
  if (!usuario) { markInvalid(elements.usuarioInput, "Escribe tu usuario."); return; }
  if (!clave) { markInvalid(elements.claveInput, "Escribe tu PIN de 6 números."); renderPin(); return; }
  if (!/^\d{6}$/.test(clave)) { markInvalid(elements.claveInput, "El PIN tiene 6 números: completa las 6 cajas."); renderPin(); return; }

  try {
    state.sessionId = null;
    const response = await withBusy(elements.loginButton, "Entrando…", () => apiFetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usuario, clave }),
    }));
    const data = await response.json();
    if (!response.ok) {
      // P24: si falla, se borra el PIN (no el usuario) para volver a escribirlo.
      elements.claveInput.value = "";
      elements.claveInput.focus();
      renderPin();
      throw new Error(data.detail || "Usuario o PIN incorrecto.");
    }

    // P21: el identificador de sesión lo crea el servidor.
    state.sessionId = data.session_id;
    state.user = data;
    saveSession();
    await enterApp();
  } catch (error) {
    showMessage(elements.loginMessage, error.message, true);
  }
}

// Muestra la app para el usuario de la sesión (después de la clave o al recargar).
async function enterApp({ restored = false } = {}) {
  const data = state.user;
  try {
    state.isAdmin = Boolean(data.is_admin);
    elements.adminUserFilter.innerHTML = '<option value="">Todos</option>';
    elements.userName.textContent = data.nombre;
    elements.todayDate.textContent = data.fecha;
    elements.userBadge.classList.remove("hidden");
    elements.adminTab.classList.toggle("hidden", !state.isAdmin);
    elements.adminTab.parentElement.classList.toggle("tabs-4", state.isAdmin); // v3: 4 ítems en la barra de abajo
    elements.adminIntro.textContent = state.isAdmin
      ? "Aquí se revisa lo registrado, el catálogo, los lotes en cuarentena y la impresora."
      : "Esta parte es solo para el administrador.";
    elements.loginSection.classList.add("hidden");
    elements.mainSection.classList.remove("hidden");
    document.body.classList.add("logged-in"); // v3: deja lugar a la barra de navegación de abajo
    updateInstallButton();
    applyLabelsHelp();
    showTab("scannerPanel"); // v3: al entrar siempre se empieza en «Recibir», aunque antes se dejara otra pestaña
    elements.loginMessage.textContent = "";
    clearStatus();
    // P15: lo guardado en este equipo (recepción, pendientes y cambios por enviar).
    const local = OFF.leerTrabajo(data.nombre);
    state.cola = local.cola || [];
    state.mapa = local.mapa || {};
    state.porEnviar = local.porEnviar || [];
    if (local.reception) state.reception = local.reception;
    let recovered;
    try {
      recovered = await loadPending();
      // pendientes que no alcanzaron a llegar al servidor
      const enServidor = new Set(pendingList().map((e) => String(e.id)));
      (local.pendientes || []).filter((e) => (local.unsynced || []).includes(String(e.id)) && !enServidor.has(String(e.id)))
        .forEach((e) => { state.entries.unshift(e); state.unsynced.add(String(e.id)); recovered += 1; });
    } catch (error) {
      if (!error.offline) throw error;
      state.entries = [...(local.pendientes || []), ...state.entries.filter((e) => !isPendingEntry(e))];
      (local.unsynced || []).forEach((id) => state.unsynced.add(String(id)));
      recovered = pendingList().length;
    }
    await loadReception();
    await loadProviderList();
    await loadEntries();
    await loadPrinterConfig().catch(() => {});
    loadLabelFormat(); // v3: tamaño de la etiqueta de la Zebra para la vista previa
    loadControles(); // v3: controles de calidad por familia de producto
    if (state.isAdmin && connection.online) {
      await loadAdminSummary().catch(() => {});
    }
    refreshDeviceCatalog(); // P15: catálogo al día en el equipo (sin esperar)
    if (state.cola.length && connection.online) syncQueue();
    renderOfflineStatus();
    if (recovered) {
      notify(`Tienes ${recovered} ingreso(s) pendientes de confirmar${restored ? "" : " de una sesión anterior"}. Están en la lista de pendientes; confírmalos con «Confirmar».`, "warn");
    }
    // P20: el calendario de caducidad empieza mañana (no se aceptan productos vencidos).
    const manana = new Date(Date.now() + 86400000);
    const minCad = `${manana.getFullYear()}-${String(manana.getMonth() + 1).padStart(2, "0")}-${String(manana.getDate()).padStart(2, "0")}`;
    elements.scannerCaducidad.min = minCad;
    if (!elements.exportDesde.value) elements.exportDesde.value = todayISO();
    if (!elements.exportHasta.value) elements.exportHasta.value = todayISO();
    armBackGuard();
    // El panel de escaneo es el activo al entrar: enfocamos el campo para el escáner HID.
    focusScanner();
  } catch (error) {
    if (error.sessionExpired) {
      resetToLogin();
    }
    notify(error.message, "error");
  }
}

async function searchByBarcode() {
  const barcode = elements.barcodeInput.value.trim();
  if (!barcode) {
    markInvalid(elements.barcodeInput, "Escanea o escribe un código de barras.");
    return;
  }
  clearInvalid(elements.barcodeInput);
  notify(`Buscando el código ${barcode}…`, "busy", { persist: true });

  let products;
  let gs1 = null;
  let digitoValido = null;
  let data;
  try {
    // P15: sin conexión se busca directo en el catálogo guardado en el equipo.
    if (!connection.online && OFF.hayCatalogo()) {
      data = OFF.buscarPorCodigo(barcode, state.reception?.proveedor);
    } else {
      data = await withBusy(elements.searchBarcodeButton, "Buscando…", async () => {
        // P09: el servidor reconoce el GS1-128 (lote y caducidad) y busca por el GTIN de la caja.
        const response = await apiFetch(`/api/products/scan?code=${encodeURIComponent(barcode)}`);
        if (!response.ok) throw new Error("No se pudo buscar el producto. Intenta de nuevo.");
        return response.json();
      });
    }
  } catch (error) {
    if (error.offline && OFF.hayCatalogo()) {
      data = OFF.buscarPorCodigo(barcode, state.reception?.proveedor);
    } else {
      notify(error.offline
        ? "Sin conexión, y este equipo todavía no tiene el catálogo guardado: no se puede buscar hasta que vuelva la red."
        : error.message, "error");
      return;
    }
  }
  products = data.productos || [];
  gs1 = data.gs1 || null;
  digitoValido = data.digito_valido ?? null;

  clearStatus(); // la búsqueda terminó: se quita «Buscando…»
  // P08 / FH 18: no perder sin aviso lo escrito del producto anterior.
  if (!(await confirmDiscard())) {
    elements.barcodeInput.value = "";
    clearStatus();
    elements.scannerQty.focus({ preventScroll: true });
    return;
  }
  if (state.editingId) exitEdit({ silent: true });

  if (!products.length) {
    state.selectedProduct = null;
    applyQcControls(null);
    elements.scannerActions.classList.add("hidden");
    notify(digitoValido === false
      ? `El código ${barcode} se leyó mal (el último dígito no cuadra). Vuelve a escanear.`
      : `Código ${barcode} no encontrado en el catálogo.`, "error");
    renderNotFound(barcode, digitoValido);
    updateActionBar();
    return;
  }

  const product = products.length > 1 ? await chooseProduct(products, barcode) : products[0];
  if (!product) {
    clearStatus();
    focusScanner();
    return;
  }
  state.selectedProduct = product;
  // FH 5: la cantidad ya no se llena sola con «1»; FH 18: formulario limpio con cada producto.
  resetProductForm();
  applyQcControls(product);
  setQtyUnit("scanner", product);
  updateConversion("scanner");
  renderProductCard(elements.scannerResult, product, true);
  elements.scannerActions.classList.remove("hidden");
  clearStatus(); // la tarjeta resaltada es la respuesta (FH 2); el aviso sobraba y quitaba espacio
  revealCard(elements.scannerResult);
  if (gs1) applyGs1(gs1);
  updateActionBar();
  // P04: el campo cantidad queda listo para escribir (Flujo_tarea).
  elements.scannerQty.focus({ preventScroll: true });
}

// P09 / FH 13: con el GS1-128, lote y caducidad se llenan solos (se pueden corregir).
function applyGs1(gs1) {
  const leidos = [];
  if (gs1.lote) {
    elements.scannerLote.value = normalizarLote(gs1.lote);
    elements.scannerLote.classList.add("from-code");
    leidos.push("lote");
  }
  if (gs1.caducidad) {
    elements.scannerCaducidad.value = gs1.caducidad;
    elements.scannerCaducidad.classList.add("from-code");
    leidos.push(gs1.caducidad_fuente === "15" ? "fecha «consumir antes de»" : "caducidad");
    elements.scannerCaducidad.title = gs1.caducidad_fuente === "15" ? "Fecha «consumir preferentemente antes de» (IA 15) del código" : "Caducidad (IA 17) del código";
    updateCaducidadHint();
  }
  if (leidos.length) {
    elements.scannerResult.insertAdjacentHTML("beforeend",
      `<p class="from-code-note" title="Revisa que coincida con la etiqueta">${ICONS.ok} Del código: ${escapeHtml(leidos.join(" y "))}</p>`);
  }
}

// Código no encontrado: muestra lo que se leyó y dos salidas (FH 20).
function renderNotFound(barcode, digitoValido = null) {
  const card = elements.scannerResult;
  card.classList.remove("hidden");
  // P25: el dígito verificador GS1 dice si fue una mala lectura (el último número no cuadra).
  const causa = digitoValido === false
    ? "<p><strong>El último dígito no cuadra</strong>: casi seguro es una mala lectura. Limpia la etiqueta y vuelve a escanear."
    : "<p>Puede ser una mala lectura o un producto que no está en el catálogo.</p>";
  card.innerHTML = `
    <p class="not-found-title">${digitoValido === false ? "Código mal leído" : "Código no encontrado"}</p>
    <p>Código leído: <span class="not-found-code">${escapeHtml(barcode)}</span></p>
    ${causa}
    <div class="not-found-actions">
      <button type="button" data-nf="retry">Escanear de nuevo</button>
      <button type="button" class="secondary" data-nf="byname">Buscar por nombre</button>
    </div>
    <p class="not-found-help">Si es un producto nuevo, anota el código y avisa al supervisor.</p>
  `;
  card.querySelector('[data-nf="retry"]').addEventListener("click", () => {
    elements.barcodeInput.value = "";
    card.classList.add("hidden");
    clearStatus();
    elements.barcodeInput.scrollIntoView({ behavior: "smooth", block: "center" });
    focusScanner();
  });
  card.querySelector('[data-nf="byname"]').addEventListener("click", () => {
    card.classList.add("hidden");
    elements.barcodeInput.value = "";
    notify("Escribe el nombre del producto en el mismo campo y elige de la lista.", "info");
    focusScanner();
  });
  revealCard(card, "not-found");
}

// Rellena el formulario de la Opción B con un producto (igual que la búsqueda por catálogo).
// Reutilizado por la lista de productos del proveedor y por el autocompletado.
// P04 / U9: elegir un producto por nombre llena el mismo formulario que el escaneo.
function selectProduct(product) {
  state.selectedProduct = product;
  resetProductForm();
  applyQcControls(product);
  setQtyUnit("scanner", product);
  updateConversion("scanner");
  renderProductCard(elements.scannerResult, product, true);
  elements.scannerActions.classList.remove("hidden");
  clearStatus();
  revealCard(elements.scannerResult);
  updateActionBar();
  elements.scannerQty.focus({ preventScroll: true });
}

// ---------- Autocompletado en vivo (productos + proveedores) ----------

let autocompleteTimer = null;
let autocompleteResults = [];

function hideAutocomplete() {
  elements.autocompleteDropdown.classList.add("hidden");
  elements.autocompleteDropdown.innerHTML = "";
  autocompleteResults = [];
}

// El mismo campo sirve para escanear y para buscar por nombre: solo se busca por nombre
// cuando lo escrito tiene letras (el escáner manda solo números), desde 2 caracteres.
// ---------- v3 · Buscar solo al escanear o al escribir un código completo ----------
// Algunos lectores escriben el código sin «Enter»; y a mano la persona pone el número y espera.
// · Ráfaga (lector o pegar): los caracteres llegan casi juntos → se busca al terminar la ráfaga.
// · A mano: si el número ya es un código de barras del catálogo del equipo → se busca solo.
// El «Enter» y «Buscar» siguen funcionando igual (cancelan la búsqueda automática pendiente).
const autoScan = { tiempos: [], timer: null };
function onBarcodeTyping(event) {
  const term = elements.barcodeInput.value.trim();
  const ahora = performance.now();
  window.clearTimeout(autoScan.timer);
  if (!term) { autoScan.tiempos = []; return; }
  const pegado = event && (event.inputType === "insertFromPaste" || (event.data && event.data.length >= 4));
  autoScan.tiempos.push(ahora);
  if (autoScan.tiempos.length > 60) autoScan.tiempos.shift();
  if (looksLikeName(term)) return; // nombre: lo maneja el autocompletado
  const n = Math.min(autoScan.tiempos.length, term.length);
  const recientes = autoScan.tiempos.slice(-n);
  const rafaga = pegado || (n >= 6 && (recientes[n - 1] - recientes[0]) / (n - 1) < 40);
  if (rafaga && term.length >= 6) {
    autoScan.timer = window.setTimeout(() => autoSearch(term), 150);
    return;
  }
  if (/^\d{8,14}$/.test(term) && OFF.hayCatalogo() && OFF.buscarPorCodigo(term).productos.length) {
    autoScan.timer = window.setTimeout(() => autoSearch(term), 450);
  }
}
function autoSearch(term) {
  if (elements.barcodeInput.value.trim() !== term) return;
  autoScan.tiempos = [];
  hideAutocomplete();
  searchByBarcode();
}

// v3: botón «×» dentro del campo para borrar todo de un toque (proveedor, producto).
// Se oculta solo cuando el campo está vacío (CSS :placeholder-shown), aunque el valor cambie por código.
function addClearButton(input, alBorrar) {
  const envoltura = document.createElement("div");
  envoltura.className = "clearable";
  input.parentNode.insertBefore(envoltura, input);
  envoltura.appendChild(input);
  const boton = document.createElement("button");
  boton.type = "button";
  boton.className = "clear-button";
  boton.setAttribute("aria-label", "Borrar lo escrito");
  boton.title = "Borrar";
  boton.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12"/><path d="M18 6L6 18"/></svg>';
  boton.addEventListener("mousedown", (event) => event.preventDefault()); // no quita el foco del campo
  boton.addEventListener("click", () => {
    input.value = "";
    clearInvalid(input);
    if (alBorrar) alBorrar();
    input.focus();
  });
  envoltura.appendChild(boton);
}

function looksLikeName(term) {
  return /[a-záéíóúñ]/i.test(term) && term.length >= 2 && !/^\(?\d{2}\)?\d{8,}/.test(term);
}

function onAutocompleteInput() {
  const term = elements.barcodeInput.value.trim();
  window.clearTimeout(autocompleteTimer);
  if (!looksLikeName(term)) {
    hideAutocomplete();
    return;
  }
  // Pequeño debounce para no consultar en cada tecla.
  autocompleteTimer = window.setTimeout(() => runAutocomplete(term), 150);
}

async function runAutocomplete(term) {
  // P15: sin conexión, la búsqueda por nombre usa el catálogo del equipo.
  if (!connection.online && OFF.hayCatalogo()) {
    autocompleteResults = OFF.buscarPorTexto(term, state.reception?.proveedor);
    renderAutocomplete();
    return;
  }
  try {
    const response = await apiFetch(`/api/search?q=${encodeURIComponent(term)}`);
    const data = await response.json();
    autocompleteResults = (data.resultados || []).filter((item) => item.type === "producto");
    renderAutocomplete();
  } catch (error) {
    if (error.offline && OFF.hayCatalogo()) {
      autocompleteResults = OFF.buscarPorTexto(term, state.reception?.proveedor);
      renderAutocomplete();
      return;
    }
    hideAutocomplete();
  }
}

function renderAutocomplete() {
  const dropdown = elements.autocompleteDropdown;
  dropdown.classList.remove("hidden");

  if (!autocompleteResults.length) {
    dropdown.innerHTML = '<div class="autocomplete-empty">Sin coincidencias</div>';
    return;
  }

  dropdown.innerHTML = autocompleteResults
    .map((item, index) => {
      if (item.type === "producto") {
        return `
          <div class="autocomplete-item" data-index="${index}">
            <div class="item-text">
              <div class="item-title">${escapeHtml(formatProducto(item.codigo_cyrano, item.nombre_producto))}</div>
              ${presentacionText(item) ? `<div class="item-pres">${escapeHtml(presentacionText(item))}</div>` : ""}
              ${item.del_proveedor ? `<div class="item-del">${ICONS.ok} Lo trae este proveedor</div>` : `<div class="item-sub">${escapeHtml(provText(item))}</div>`}
            </div>
          </div>`;
      }
      return `
        <div class="autocomplete-item" data-index="${index}">
          <div class="item-text">
            <div class="item-title">${escapeHtml(item.proveedor)}</div>
            <div class="item-sub">Ver productos de este proveedor</div>
          </div>
          <span class="badge badge-proveedor">Proveedor</span>
        </div>`;
    })
    .join("");

  dropdown.querySelectorAll(".autocomplete-item").forEach((el) => {
    el.addEventListener("mousedown", (event) => {
      // mousedown (no click) para que se dispare antes del blur del input.
      event.preventDefault();
      const item = autocompleteResults[Number(el.dataset.index)];
      selectAutocompleteItem(item);
    });
  });
}

async function selectAutocompleteItem(item) {
  if (!item || item.type !== "producto") return;
  elements.barcodeInput.value = "";
  hideAutocomplete();
  if (!(await confirmDiscard())) return;
  if (state.editingId) exitEdit({ silent: true });
  selectProduct(item);
}

// P10: quién trae el producto, según las compras de SAP (MovCompras).
function provText(product) {
  const lista = product.proveedores && product.proveedores.length ? product.proveedores
    : (product.proveedor && product.proveedor !== "Sin asignar" ? [product.proveedor] : []);
  return lista.length ? `Lo trae: ${lista.join(" · ")}` : "Sin proveedor registrado";
}

// «1 caja = 22,71 L (6 × 3,785 L)»: la presentación, para no confundir caja con unidad (P19).
function presentacionText(product) {
  if (!product || !product.unidad_llega) return "";
  const factors = conversionFactors(product);
  return `1 ${product.unidad_llega} = ${fmtNum(convertQty(1, product))} ${unitText(product.unidad_planta)}` +
    (factors.length > 1 ? ` (${factors.join(" × ")})` : "");
}

function renderProductCard(container, product, isBarcode) {
  const presentacion = presentacionText(product);
  container.classList.remove("hidden");
  container.innerHTML = `
    <p class="product-name">${escapeHtml(product.nombre_producto)}</p>
    <p class="product-meta"><span class="product-code">${escapeHtml(product.codigo_cyrano)}</span>
      ${escapeHtml(presentacion)}${product.codigo_sap && product.codigo_sap !== product.codigo_cyrano ? ` · SAP ${escapeHtml(product.codigo_sap)}` : ""}</p>
    ${product.del_proveedor === false && state.reception ? `<p class="prov-note">${ICONS.warn}<span>No se le ha comprado a este proveedor. ${escapeHtml(provText(product).replace(/\.$/, ""))}.</span></p>` : ""}
  `;
}

async function saveEntry(type) {
  if (!state.reception) {
    notify("Primero abre una recepción: proveedor, número de reporte y hora de recepción.", "error");
    showTab("scannerPanel");
    scrollBelowStatus(elements.receptionCard);
    return;
  }
  if (!state.selectedProduct) {
    notify("Primero escanea o elige un producto.", "error");
    return;
  }

  const qtyInput = elements.scannerQty;
  const loteInput = elements.scannerLote;
  const caducidadInput = elements.scannerCaducidad;
  const amount = Number(qtyInput.value);
  if (!amount || amount <= 0) {
    markInvalid(qtyInput, `Falta la cantidad que llega, en ${pluralUnit(state.selectedProduct.unidad_llega)} (mayor que 0).`);
    return;
  }
  if (amount > REGLAS.topeCantidad) {
    markInvalid(qtyInput, `${fmtNum(amount)} ${pluralUnit(state.selectedProduct.unidad_llega)} pasa el tope de ${fmtNum(REGLAS.topeCantidad)}: revisa si está bien escrita.`);
    return;
  }

  // Lote y fecha de caducidad son obligatorios: cada entrada lleva su propio lote
  // (clave del FIFO en despacho), no el producto genérico.
  const lote = normalizarLote(loteInput.value);
  loteInput.value = lote;
  const fechaCaducidad = caducidadInput.value;
  if (!lote) {
    markInvalid(loteInput, "Falta el lote. Escríbelo tal como viene en la etiqueta.");
    return;
  }
  if (lote.length > REGLAS.loteMax) {
    markInvalid(loteInput, `El lote tiene ${lote.length} caracteres; el máximo es ${REGLAS.loteMax}.`);
    return;
  }
  if (!REGLAS.lotePatron.test(lote)) {
    markInvalid(loteInput, "El lote solo puede tener letras, números, guion (-), barra (/) y punto (.), sin espacios.");
    return;
  }
  if (!fechaCaducidad) {
    markInvalid(caducidadInput, "Falta la fecha de caducidad.");
    return;
  }
  if (fechaCaducidad <= todayISO()) {
    markInvalid(caducidadInput, `La caducidad (${fechaCaducidad}) ya pasó o es hoy: el producto está vencido.`);
    return;
  }
  const diasVence = daysUntil(fechaCaducidad);
  if (diasVence < REGLAS.diasMinVencimiento) {
    const choice = await askDialog({
      title: `Vence en ${diasVence} día(s)`,
      text: `La caducidad es ${fechaCaducidad}: menos de ${REGLAS.diasMinVencimiento} días. Revisa la fecha de la etiqueta. Si está bien y se acepta el producto, regístralo igual.`,
      actions: [
        { label: "Corregir la fecha", value: "fix" },
        { label: "Registrar igual", value: "ok", variant: "secondary" },
      ],
    });
    if (choice !== "ok") { caducidadInput.focus(); return; }
  }

  // Control de calidad, ligado al lote. El estado es obligatorio.
  const qc = readQc(type);
  if (!qc.estado_qc) {
    markInvalid(elements.scannerEstadoGroup, "Falta el estado de calidad: toca Aprobado, Cuarentena o Rechazado.");
    return;
  }
  if (qc.estado_qc !== QC_ESTADO_CONFIRMABLE && qc.motivo_qc.length < 3) {
    markInvalid(qcEl(type, "MotivoQc"), qc.estado_qc === "rechazado" ? "Escribe o elige el motivo del rechazo." : "Escribe o elige el motivo de la cuarentena.");
    return;
  }
  const temp = qc.temperatura_recepcion;
  if (temp !== null && (Number.isNaN(temp) || temp < REGLAS.tempMin || temp > REGLAS.tempMax)) {
    markInvalid(qcEl(type, "TempRecepcion"), `La temperatura debe estar entre ${REGLAS.tempMin} y ${REGLAS.tempMax} °C.`);
    return;
  }
  if (qc.temperatura_ok && temp !== null && (temp < REGLAS.tempOkMin || temp > REGLAS.tempOkMax)) {
    markInvalid(qcEl(type, "TempRecepcion"), `«Temperatura OK» está marcada pero la lectura es ${fmtNum(temp)} °C (aceptado: ${REGLAS.tempOkMin} a ${REGLAS.tempOkMax} °C).`);
    return;
  }
  // v3: los controles que aplican a la familia del producto son obligatorios (decisión de Mateo, 01-dic):
  // la temperatura, en cualquier estado; los puntos, para aprobar.
  const controles = controlesDe(state.selectedProduct.codigo_cyrano);
  if (controles.puntos.includes("temperatura") && temp === null) {
    markInvalid(qcEl(type, "TempRecepcion"), "Este producto lleva temperatura: escribe la temperatura de recepción en °C.");
    return;
  }
  if (qc.estado_qc === QC_ESTADO_CONFIRMABLE) {
    const faltan = controles.puntos.filter((p) => !qcEl(type, QC_PUNTOS[p]).checked).map((p) => QC_NOMBRES[p]);
    if (faltan.length) {
      markInvalid(document.querySelector("#qcControles .qc-checks"), `Para aprobar, marca: ${faltan.join(", ")}. Si algo no está bien, deja el lote en cuarentena o recházalo.`);
      return;
    }
  }

  const editing = state.editingId;
  const pendingEntry = {
    id: editing || newLineId(), // P07: al corregir se conserva el id de la línea
    producto_id: state.selectedProduct.id,
    nombre_producto: state.selectedProduct.nombre_producto,
    codigo_cyrano: state.selectedProduct.codigo_cyrano,
    cantidad_ingresada: amount,
    unidad_llega: state.selectedProduct.unidad_llega,
    cantidad_convertida: convertQty(amount, state.selectedProduct),
    unidad_planta: state.selectedProduct.unidad_planta,
    codigo_barra: state.selectedProduct.codigo_barra || "",
    lote,
    fecha_caducidad: fechaCaducidad,
    cantidad_por_caja: state.selectedProduct.cantidad_por_caja,
    factor_conversion: state.selectedProduct.factor_conversion,
    codigo_sap: state.selectedProduct.codigo_sap || "",
    session_id: state.sessionId,
    usuario_nombre: state.user?.nombre || "",
    recepcion_id: state.reception.id,
    ...qc,
  };

  if (editing) {
    state.entries = state.entries.map((e) => (e.id === editing ? pendingEntry : e));
  } else {
    state.entries = [pendingEntry, ...state.entries];
  }
  const synced = await syncPending(pendingEntry);
  void synced;
  // Aviso según el semáforo: si no está aprobado, no podrá confirmarse en el ingreso masivo.
  const agregado = `${formatProducto(pendingEntry.codigo_cyrano, pendingEntry.nombre_producto)} · ${fmtNum(amount)} ${pluralUnit(pendingEntry.unidad_llega, amount)} (${fmtNum(pendingEntry.cantidad_convertida)} ${unitText(pendingEntry.unidad_planta)}) · lote ${lote}`;
  if (editing) {
    exitEdit();
    notify(`Pendiente corregido: ${agregado}.`, synced ? "ok" : "warn");
  } else if (!synced) {
    notify(`Agregado sin conexión: ${pendingEntry.codigo_cyrano} · lote ${lote}. Se guardará solo cuando vuelva la red; no recargues la página.`, "warn");
  } else if (qc.estado_qc === QC_ESTADO_CONFIRMABLE) {
    notify(`Agregado: ${agregado}. Escanea el siguiente o toca «Confirmar» abajo.`, "ok");
  } else {
    notify(`Agregado con calidad «${qc.estado_qc}»: ${agregado}. No se podrá confirmar hasta que quede aprobado.`, "warn");
  }
  qtyInput.value = "";
  updateConversion(type);
  loteInput.value = "";
  document.getElementById("scannerCadHint").textContent = "";
  caducidadInput.value = "";
  resetQc(type);
  elements.scannerResult.classList.add("hidden");
  elements.scannerActions.classList.add("hidden");
  document.querySelector(".qc-details")?.removeAttribute("open");
  elements.barcodeInput.value = "";
  state.selectedProduct = null;
  applyQcControls(null);
  await loadEntries();
  updateActionBar();
  focusScanner();
}

async function loadEntries() {
  if (!state.sessionId) {
    elements.entriesTableBody.innerHTML = '<tr><td colspan="7">No hay ingresos</td></tr>';
    elements.pendingEntries.textContent = "Sin ingresos pendientes para etiquetar";
    return;
  }

  // v3: «Registrados» ya no tiene filtros: muestra lo que este usuario registró hoy (en cualquier sesión).
  const query = new URLSearchParams({ session_id: state.sessionId });
  const dia = document.getElementById("entriesDay");
  if (dia) dia.textContent = `Registros del día ${new Date().toLocaleDateString("es-EC", { timeZone: "America/Guayaquil" })}`;
  // Sin conexión se sigue mostrando lo último que se cargó, más los pendientes.
  let persistedEntries = state.entries.filter((entry) => !isPendingEntry(entry));
  try {
    const response = await apiFetch(`/api/entries?${query.toString()}`);
    if (response.ok) persistedEntries = await response.json();
  } catch (error) { /* el aviso «Sin conexión» ya está a la vista */ }

  const pendingEntries = state.entries.filter((entry) => entry.id && String(entry.id).length > 8);

  const allPending = state.entries.filter((entry) => entry.id && String(entry.id).length > 8);
  if (state.reception) window.setTimeout(renderReception, 0);
  // P15: confirmados sin conexión que todavía no llegan al servidor.
  const porEnviar = state.porEnviar;
  const entries = [...pendingEntries, ...porEnviar, ...persistedEntries];
  state.entries = [...allPending, ...persistedEntries];
  elements.entriesTableBody.innerHTML = "";

  if (!entries.length) {
    elements.entriesTableBody.innerHTML = '<tr><td colspan="7">No hay ingresos</td></tr>';
    elements.pendingEntries.textContent = "";
    renderPendingCards();
    renderLabels();
    updateActionBar();
    return;
  }

  const visibleEntries = [...entries];
  visibleEntries.forEach((entry) => {
    // El botón de imprimir solo aplica a ingresos ya guardados (tienen id de BD).
    // Las entradas pendientes usan un id de reloj (Date.now(), >8 dígitos).
    const isPorEnviar = Boolean(entry.por_enviar);
    const isPending = !isPorEnviar && String(entry.id).length > 8;
    const isVoided = entry.estado_registro === "anulado";
    // P22: un pendiente se puede quitar (aún no es un registro); un confirmado se anula con motivo.
    let actionHtml;
    if (isPorEnviar) {
      actionHtml = '<span class="voided-note por-enviar-note">Se envía al volver la red.</span>';
    } else if (isVoided) {
      actionHtml = `<span class="voided-note">Anulado por ${escapeHtml(entry.anulado_por || "—")} a las ${escapeHtml(hhmm(entry.anulado_at))}: ${escapeHtml(entry.anulado_motivo || "")}</span>`;
    } else if (isPending) {
      actionHtml = `<button class="btn-outline small-button" data-action="edit" data-entry-id="${escapeHtml(entry.id)}" title="Corregir este pendiente">Editar</button>` +
        `<button class="link-danger" data-action="delete" data-entry-id="${escapeHtml(entry.id)}" title="Quitar de la lista de pendientes">Quitar</button>`;
    } else {
      actionHtml = `<button class="void-button small-button" data-action="void" data-entry-id="${escapeHtml(entry.id)}" title="Anular este ingreso con un motivo">Anular</button>`;
    }
    // FH 10: el pendiente se distingue del confirmado con una etiqueta de color.
    const estadoHtml = isVoided
      ? '<span class="qc-badge qc-anulado">Anulado</span>'
      : `${isPending ? '<span class="pending-badge" title="Pendiente de confirmar">Por confirmar</span>' : ""}${isPorEnviar ? '<span class="por-enviar-badge" title="Confirmado sin conexión">Por enviar</span>' : ""}${qcBadge(entry.estado_qc)}${qcNote(entry)}`;
    const row = document.createElement("tr");
    if (isVoided) row.classList.add("is-voided");
    if (isPending) row.classList.add("is-pending");
    if (isPorEnviar) row.classList.add("is-por-enviar");
    row.innerHTML = `
      <td class="c-prod" data-label="Producto">${escapeHtml(formatProducto(entry.codigo_cyrano, entry.nombre_producto))}</td>
      <td class="c-cant" data-label="Cantidad">${fmtNum(entry.cantidad_ingresada)} ${escapeHtml(pluralUnit(entry.unidad_llega, entry.cantidad_ingresada))}</td>
      <td class="c-conv" data-label="Convertida">${fmtNum(entry.cantidad_convertida)} ${escapeHtml(unitText(entry.unidad_planta))}</td>
      <td class="c-lote" data-label="Lote">${escapeHtml(entry.lote || "—")}</td>
      <td class="c-cad" data-label="Caducidad">${escapeHtml(entry.fecha_caducidad || "—")}</td>
      <td class="c-acc" data-label="Estado y acciones"><span class="c-estado">${estadoHtml}</span><span class="c-botones${actionHtml.includes("voided-note") ? " c-nota" : ""}">${actionHtml}</span></td>
      <td class="c-bar" data-label="¿Código de barras?">${entry.codigo_barra ? "Sí" : "No"}</td>
    `;
    elements.entriesTableBody.appendChild(row);
  });

  document.querySelectorAll("[data-action='void']").forEach((button) => {
    button.addEventListener("click", () => voidEntry(Number(button.dataset.entryId)));
  });

  elements.entriesTableBody.querySelectorAll("[data-action='delete']").forEach((button) => {
    button.addEventListener("click", () => removePending(Number(button.dataset.entryId)));
  });
  elements.entriesTableBody.querySelectorAll("[data-action='edit']").forEach((button) => {
    button.addEventListener("click", () => editPending(Number(button.dataset.entryId)));
  });
  // P13: lo de etiquetas ya no se muestra en «Registrados»; va en su propia pestaña.
  elements.pendingEntries.textContent = "";
  renderPendingCards();
  renderLabels();
  updateActionBar();
}

// P22: un pendiente (aún no confirmado) se quita de la lista con un diálogo propio.
async function removePending(entryId) {
  const entry = state.entries.find((e) => e.id === entryId);
  const choice = await askDialog({
    title: "¿Quitar de pendientes?",
    text: entry ? `${formatProducto(entry.codigo_cyrano, entry.nombre_producto)} · lote ${entry.lote}. Todavía no está confirmado, así que se quita de la lista.` : "Se quita de la lista de pendientes.",
    actions: [
      { label: "Quitar", value: "quitar", variant: "secondary" },
      { label: "Cancelar", value: "cancel", variant: "link" },
    ],
  });
  if (choice !== "quitar") return;
  try {
    if (!state.unsynced.has(String(entryId))) {
      const response = await apiFetch(`/api/pending/${entryId}`, { method: "DELETE" });
      if (!response.ok) throw new Error("No se pudo quitar el pendiente");
    }
    state.unsynced.delete(String(entryId));
    state.entries = state.entries.filter((e) => e.id !== entryId);
    if (state.editingId === entryId) exitEdit({ silent: true });
    await loadEntries();
    notify("Pendiente quitado de la lista.", "ok", {
      action: entry ? { label: "Deshacer", run: () => restorePending(entry) } : null,
    });
  } catch (error) {
    notify(error.message, "error");
  }
}

// P07: los pendientes de la recepción están en «Recibir»; si no hay recepción abierta, en «Registrados».
function showPendingList() {
  if (state.reception && receptionPending().length) {
    showTab("scannerPanel");
    scrollBelowStatus(elements.pendingSection);
  } else {
    showTab("entriesPanel");
  }
}

// ---------- P07 · Corregir un pendiente sin borrarlo ----------
function productFromEntry(entry) {
  const pack = Number(entry.cantidad_por_caja) > 0 ? Number(entry.cantidad_por_caja) : 1;
  const factor = entry.factor_conversion ?? (entry.cantidad_convertida / (entry.cantidad_ingresada * pack));
  return {
    id: entry.producto_id,
    codigo_cyrano: entry.codigo_cyrano,
    nombre_producto: entry.nombre_producto,
    unidad_llega: entry.unidad_llega,
    unidad_planta: entry.unidad_planta,
    cantidad_por_caja: pack,
    factor_conversion: Number(factor),
    codigo_barra: entry.codigo_barra,
    codigo_sap: entry.codigo_sap || "",
  };
}

function editPending(entryId) {
  const entry = state.entries.find((e) => e.id === entryId);
  if (!entry) return;
  showTab("scannerPanel");
  state.editingId = entryId;
  const product = productFromEntry(entry);
  state.selectedProduct = product;
  setQtyUnit("scanner", product);
  elements.scannerQty.value = entry.cantidad_ingresada;
  elements.scannerLote.value = entry.lote || "";
  elements.scannerCaducidad.value = entry.fecha_caducidad || "";
  qcEl("scanner", "EstadoQc").value = entry.estado_qc || "";
  qcEl("scanner", "ResponsableQc").value = entry.responsable_qc || "";
  qcEl("scanner", "ObservacionesQc").value = entry.observaciones_qc || "";
  qcEl("scanner", "MotivoQc").value = entry.motivo_qc || "";
  qcEl("scanner", "TempRecepcion").value = entry.temperatura_recepcion ?? "";
  qcEl("scanner", "EmpaqueOk").checked = Boolean(entry.empaque_ok);
  qcEl("scanner", "SinHumedad").checked = Boolean(entry.sin_humedad);
  qcEl("scanner", "TemperaturaOk").checked = Boolean(entry.temperatura_ok);
  qcEl("scanner", "AspectoOlorOk").checked = Boolean(entry.aspecto_olor_ok);
  qcEl("scanner", "DocProveedorOk").checked = Boolean(entry.documentacion_proveedor_ok);
  applyQcControls(product);
  updateSemaforo("scanner");
  updateConversion("scanner");
  updateCaducidadHint();
  renderProductCard(elements.scannerResult, product, true);
  elements.scannerResult.insertAdjacentHTML("afterbegin", '<span class="editing-tag">Corrigiendo pendiente</span>');
  elements.scannerActions.classList.remove("hidden");
  revealCard(elements.scannerResult);
  notify("Corrige lo que haga falta y toca «Guardar cambios». Se conserva la misma línea.", "info", { persist: true });
  updateActionBar();
  elements.scannerQty.focus({ preventScroll: true });
}

function exitEdit({ silent = false } = {}) {
  state.editingId = null;
  if (!silent) {
    elements.scannerResult.classList.add("hidden");
    elements.scannerActions.classList.add("hidden");
    state.selectedProduct = null;
    applyQcControls(null);
  }
  updateActionBar();
}

function cancelEdit() {
  resetProductForm();
  exitEdit();
  clearStatus();
  focusScanner();
}

async function restorePending(entry) {
  state.entries = [entry, ...state.entries.filter((e) => e.id !== entry.id)];
  const ok = await syncPending(entry);
  await loadEntries();
  notify(ok ? "Pendiente recuperado." : "Pendiente recuperado de este equipo (no había conexión).", ok ? "ok" : "warn");
}

// FH 12: revisión antes de confirmar, en tabla y con totales por unidad de planta.
function reviewTableHtml(entries) {
  const totals = {};
  const esAprobado = (e) => (e.estado_qc || "").toLowerCase() === QC_ESTADO_CONFIRMABLE;
  entries.filter(esAprobado).forEach((e) => {
    const u = unitText(e.unidad_planta);
    totals[u] = (totals[u] || 0) + Number(e.cantidad_convertida || 0);
  });
  const retenidos = entries.filter((e) => (e.estado_qc || "").toLowerCase() === "cuarentena").length;
  const rechazados = entries.filter((e) => (e.estado_qc || "").toLowerCase() === "rechazado").length;
  const rows = entries.map((e) => `
    <tr class="${esAprobado(e) ? "" : "review-noinv"}">
      <td><strong>${escapeHtml(e.codigo_cyrano)}</strong> ${escapeHtml(e.nombre_producto)}${esAprobado(e) ? "" : `<br>${qcBadge(e.estado_qc)} <small>${escapeHtml(e.motivo_qc || "")}</small>`}</td>
      <td class="num">${escapeHtml(fmtNum(e.cantidad_ingresada))} ${escapeHtml(pluralUnit(e.unidad_llega, e.cantidad_ingresada))}<br><small>${escapeHtml(fmtNum(e.cantidad_convertida))} ${escapeHtml(unitText(e.unidad_planta))}</small></td>
      <td>${escapeHtml(e.lote)}<br><small>${escapeHtml(e.fecha_caducidad)}</small></td>
    </tr>`).join("");
  const totalText = Object.entries(totals).map(([u, v]) => `${fmtNum(v)} ${u}`).join(" · ");
  return `
    <table class="review-table">
      <thead><tr><th>Producto</th><th>Cantidad</th><th>Lote / vence</th></tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr><td colspan="3"><strong>${entries.length} línea(s)</strong> · a inventario: ${escapeHtml(totalText || "nada")}</td></tr></tfoot>
    </table>
    ${retenidos || rechazados ? `<p class="review-note review-warn">${retenidos ? `${retenidos} en cuarentena (retenido${retenidos > 1 ? "s" : ""})` : ""}${retenidos && rechazados ? " y " : ""}${rechazados ? `${rechazados} rechazado${rechazados > 1 ? "s" : ""}` : ""}: se registran con su motivo y no pasan a inventario.</p>` : ""}
    <p class="review-note">Se guardan en la base y salen de la lista de pendientes.</p>`;
}

// ---------- P22 · Anular un ingreso confirmado ----------
async function voidEntry(entryId) {
  const entry = state.entries.find((e) => e.id === entryId);
  const result = await askDialog({
    title: "Anular ingreso",
    text: `${entry ? `${formatProducto(entry.codigo_cyrano, entry.nombre_producto)} · lote ${entry.lote}. ` : ""}El registro no se borra: queda marcado como anulado, con el motivo, tu usuario y la hora.`,
    input: { label: "Motivo de la anulación *", placeholder: "Ej.: se contó mal, eran 3 cajas", minLength: 5, minLengthMessage: "Escribe el motivo (al menos 5 caracteres)." },
    actions: [
      { label: "Anular ingreso", value: "anular", requiresInput: true },
      { label: "Cancelar", value: "cancel", variant: "link" },
    ],
  });
  if (result.value !== "anular") return;
  try {
    const response = await apiFetch(`/api/entries/${entryId}/anular`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ motivo: result.text }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || "No se pudo anular el ingreso");
    notify(`Ingreso anulado a las ${hhmm(data.anulado_at)}. Queda en la lista tachado, con el motivo.`, "ok");
    await loadReception();
    await loadEntries();
  } catch (error) {
    notify(error.message, "error");
  }
}

// ---------- P04 · Pendientes en la misma pantalla y una acción principal fija ----------
function renderPendingCards() {
  const pend = receptionPending();
  elements.pendingSection.classList.toggle("hidden", !state.reception || !pend.length);
  elements.pendingCount.textContent = pend.length ? `${pend.length}` : "";
  elements.pendingCards.innerHTML = pend.map((entry) => `
    <li class="pending-card">
      <div class="pending-text">
        <strong>${escapeHtml(formatProducto(entry.codigo_cyrano, entry.nombre_producto))}</strong>
        <span>${escapeHtml(fmtNum(entry.cantidad_ingresada))} ${escapeHtml(pluralUnit(entry.unidad_llega, entry.cantidad_ingresada))} (${escapeHtml(fmtNum(entry.cantidad_convertida))} ${escapeHtml(unitText(entry.unidad_planta))}) · lote ${escapeHtml(entry.lote)} · vence ${escapeHtml(entry.fecha_caducidad)}</span>
        ${(entry.estado_qc || "").toLowerCase() !== QC_ESTADO_CONFIRMABLE ? `<span>${qcBadge(entry.estado_qc)} ${escapeHtml(entry.motivo_qc || "")}</span>` : ""}
      </div>
      <span class="pending-actions">
        <button type="button" class="btn-outline small-button" data-action="edit" data-entry-id="${escapeHtml(entry.id)}">Editar</button>
        <button type="button" class="link-danger" data-action="delete" data-entry-id="${escapeHtml(entry.id)}">Quitar</button>
      </span>
    </li>`).join("");
  elements.pendingCards.querySelectorAll("[data-action='delete']").forEach((button) => {
    button.addEventListener("click", () => removePending(Number(button.dataset.entryId)));
  });
  elements.pendingCards.querySelectorAll("[data-action='edit']").forEach((button) => {
    button.addEventListener("click", () => editPending(Number(button.dataset.entryId)));
  });
  // Recuadro «Confirmar» en Registrados (todos los pendientes del usuario)
  const totalPend = pendingList().length;
  elements.confirmBox.classList.toggle("hidden", !totalPend);
  elements.confirmBoxCount.textContent = String(totalPend);
  elements.bulkButton.textContent = `Confirmar ${totalPend} ingreso(s)`;
  persistLocal(); // P15: lo que hay en pantalla queda guardado en el equipo
}

// Una sola acción principal a la vista (U14): guardar el producto abierto o confirmar la lista.
function updateActionBar() {
  const onReceive = document.getElementById("scannerPanel").classList.contains("active");
  const pend = receptionPending().length;
  const saving = Boolean(state.selectedProduct) && !elements.scannerActions.classList.contains("hidden");
  const show = Boolean(state.user && state.reception && onReceive && (saving || pend));
  elements.actionBar.classList.toggle("hidden", !show);
  document.body.classList.toggle("has-action-bar", show);
  elements.saveScannerButton.classList.toggle("hidden", !saving);
  elements.saveScannerButton.textContent = state.editingId ? "Guardar cambios" : "Guardar producto";
  elements.cancelEditButton.classList.toggle("hidden", !(saving && state.editingId));
  elements.confirmBarButton.classList.toggle("hidden", saving || !pend);
  elements.confirmBarButton.textContent = `Confirmar ${pend} ingreso(s)`;
}

// v3: vista previa de la etiqueta de la Zebra, con la misma proporción y distribución que el ZPL
// (diseño en 812 × 406 puntos = 4 × 2" a 203 dpi, escalado al tamaño del rollo).
state.labelFormat = { ancho_mm: 101.6, alto_mm: 50.8, impresora: "Zebra ZD230" };
async function loadLabelFormat() {
  try {
    const response = await apiFetch("/api/etiquetas/formato");
    if (response.ok) state.labelFormat = await response.json();
  } catch (error) { /* sin red se usa el tamaño por defecto */ }
  const texto = document.getElementById("labelSizeText");
  if (texto) texto.textContent = `${fmtNum(state.labelFormat.ancho_mm)} × ${fmtNum(state.labelFormat.alto_mm)} mm`;
}

function labelPreviewHtml(entry) {
  const f = state.labelFormat;
  const cuarentena = (entry.estado_qc || "").toLowerCase() === "cuarentena";
  return `
    <figure class="zebra-preview">
      <div class="zebra-label" style="--w:${f.ancho_mm};--h:${f.alto_mm}">
        <div class="zl-name">${escapeHtml(entry.nombre_producto || "")}</div>
        <div class="zl-line zl-l2">Código: ${escapeHtml(entry.codigo_cyrano || "")}&nbsp;&nbsp;&nbsp;Lote: ${escapeHtml(entry.lote || "")}</div>
        <div class="zl-line zl-l3">Vence: ${escapeHtml(entry.fecha_caducidad || "")}${entry.usuario_nombre ? `&nbsp;&nbsp;&nbsp;Recibió: ${escapeHtml(entry.usuario_nombre)}` : ""}</div>
        <div class="zl-bars"><svg class="zl-barcode${cuarentena ? " zl-short" : ""}" data-code="${escapeHtml(entry.codigo_cyrano || "")}"></svg></div>
        ${cuarentena ? '<div class="zl-aviso">EN CUARENTENA - NO USAR</div>' : ""}
      </div>
      <figcaption>Así sale en la ${escapeHtml(f.impresora)} · ${fmtNum(f.ancho_mm)} × ${fmtNum(f.alto_mm)} mm</figcaption>
    </figure>`;
}

function drawLabelBarcodes(root) {
  root.querySelectorAll(".zl-barcode").forEach((svgEl) => {
    const code = svgEl.getAttribute("data-code");
    if (!code || svgEl.dataset.drawn) return;
    try {
      // Como en el ZPL: Code 128 (subconjunto B), módulo de 3 puntos, alto 105 (85 con aviso), número debajo.
      JsBarcode(svgEl, code, { format: "CODE128B", width: 3, height: svgEl.classList.contains("zl-short") ? 85 : 105,
        displayValue: true, fontSize: 26, margin: 0, textMargin: 2 });
      const ancho = Number(svgEl.getAttribute("width")) || 300;
      svgEl.style.width = `${Math.min(100, (ancho / 772) * 100)}%`; // 772 = ancho útil del ZPL (812 − 2 × 20)
      svgEl.style.height = "auto";
      svgEl.dataset.drawn = "1";
    } catch (error) { /* código que Code 128 no acepta: se ve sin barras */ }
  });
}

function toggleLabelPreview(button) {
  const item = button.closest(".label-item");
  const box = item.querySelector(".label-preview-box");
  const abrir = box.classList.contains("hidden");
  box.classList.toggle("hidden", !abrir);
  button.textContent = abrir ? "Ocultar etiqueta" : "Ver etiqueta";
  if (abrir) drawLabelBarcodes(box);
}

async function bulkSave() {
  if (state.editingId) {
    notify("Termina o cancela la corrección del pendiente antes de confirmar.", "warn");
    return;
  }
  const pendingEntries = state.entries.filter((entry) => entry.id && String(entry.id).length > 8);
  if (!pendingEntries.length) {
    notify("No hay ingresos pendientes para confirmar.", "warn");
    return;
  }

  // P16: cuarentena y rechazo ya no bloquean: se registran con su motivo y no pasan a inventario.
  const choice = await askDialog({
    title: `Revisa y confirma ${pendingEntries.length} ingreso(s)`,
    html: reviewTableHtml(pendingEntries),
    actions: [
      { label: `Confirmar ${pendingEntries.length} ingreso(s)`, value: "ok" },
      { label: "Revisar otra vez", value: "cancel", variant: "link" },
    ],
  });
  if (choice !== "ok") return;

  const payload = {
    entries: pendingEntries.map((entry) => ({
      producto_id: entry.producto_id,
      cantidad_ingresada: entry.cantidad_ingresada,
      lote: entry.lote,
      fecha_caducidad: entry.fecha_caducidad,
      estado_qc: entry.estado_qc,
      responsable_qc: entry.responsable_qc,
      observaciones_qc: entry.observaciones_qc,
      motivo_qc: entry.motivo_qc || "",
      empaque_ok: entry.empaque_ok,
      sin_humedad: entry.sin_humedad,
      temperatura_ok: entry.temperatura_ok,
      aspecto_olor_ok: entry.aspecto_olor_ok,
      documentacion_proveedor_ok: entry.documentacion_proveedor_ok,
      temperatura_recepcion: entry.temperatura_recepcion,
      session_id: state.sessionId,
      usuario_nombre: state.user?.nombre || "",
      recepcion_id: entry.recepcion_id,
      linea_id: String(entry.id),
    })),
    pending_ids: pendingEntries.map((entry) => String(entry.id)),
  };
  if (debeEncolar()) { confirmarSinConexion(pendingEntries, payload); return; }
  notify(`Guardando ${pendingEntries.length} ingreso(s)…`, "busy", { persist: true });
  let response;
  try {
    response = await withBusy(elements.confirmBarButton, "Guardando…", () => apiFetch("/api/entries/bulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }));
  } catch (error) {
    if (error.offline) { confirmarSinConexion(pendingEntries, payload); return; }
    notify(`${error.message} Los ingresos siguen en la lista pendiente.`, "error");
    return;
  }
  if (response.ok) {
    const result = await response.json().catch(() => ({}));
    state.entries = state.entries.filter((entry) => String(entry.id).length <= 8);
    state.unsynced.clear();
    const yaGuardados = result.ya_guardados ? ` (${result.ya_guardados} ya estaban guardados)` : "";
    notify(`${result.guardados ?? pendingEntries.length} ingreso(s) confirmados y guardados${yaGuardados}.${state.reception ? " Cuando termines, toca «Cerrar recepción»." : ""}`, "ok", { persist: true });
    await loadReception();
    await loadEntries();
  } else {
    const data = await response.json().catch(() => ({}));
    notify(`${data.detail || "No se pudo confirmar el ingreso"}. Los ingresos siguen en la lista pendiente.`, "error");
  }
}

async function loadAdminSummary() {
  const userFilter = elements.adminUserFilter.value;
  const query = userFilter ? `?usuario=${encodeURIComponent(userFilter)}` : "";
  let summary;
  try {
    const response = await apiFetch(`/api/admin/summary${query}`);
    summary = await response.json();
    if (!response.ok) throw new Error(summary.detail || "No se pudo cargar el resumen");
  } catch (error) {
    notify(error.message, "error");
    return;
  }
  const entries = summary.ultimos_ingresos || [];
  const users = summary.usuarios || [];
  const e = escapeHtml;
  elements.adminUserFilter.innerHTML = '<option value="">Todos los usuarios</option>' + users.map((user) => `<option value="${e(user)}" ${userFilter === user ? "selected" : ""}>${e(user)}</option>`).join("");
  elements.adminSummary.innerHTML = `
    <p><strong>Usuarios:</strong> ${e(summary.totales.usuarios)}</p>
    <p><strong>Productos:</strong> ${e(summary.totales.productos)}</p>
    <p><strong>Ingresos:</strong> ${e(summary.totales.ingresos)}</p>
    <p><strong>Filtro:</strong> ${e(summary.filtro_actual || "todos")}</p>
    ${summary.datos_guardados === false
      ? '<p class="catalog-reject">Los datos de este servidor son temporales: se borran cuando se reinicia. En Railway hay que conectar un disco (volumen) al servicio.</p>'
      : '<p class="panel-help">Los datos quedan guardados aunque el servidor se reinicie.</p>'}
    <h3>Catálogo</h3>
    <div id="catalogInfo" class="catalog-info">Cargando…</div>
    <h3>Auditoría (últimos 30 eventos)</h3>
    <ul class="audit-list" id="auditList"><li>Cargando…</li></ul>
    <h3>Últimos ingresos</h3>
    <ul>
      ${entries.map((entry) => `<li>${entry.estado_registro === "anulado" ? '<span class="qc-badge qc-anulado">Anulado</span>' : qcBadge(entry.estado_qc)} ${e(formatProducto(entry.codigo_cyrano, entry.nombre_producto))} · ${e(fmtNum(entry.cantidad_ingresada))} ${e(entry.unidad_llega)} · lote ${e(entry.lote || "—")} · ${e(entry.created_at)} · usuario: ${e(entry.usuario_resuelto || entry.usuario || entry.usuario_nombre || "desconocido")}</li>`).join("")}
    </ul>
  `;
  loadAuditList();
  loadCatalogInfo();
  loadQuarantine();
}

// P16: lotes en cuarentena; el administrador los libera (pasan a inventario) o los rechaza.
async function loadQuarantine() {
  const list = document.getElementById("quarantineList");
  if (!list) return;
  try {
    const response = await apiFetch("/api/admin/cuarentena");
    const items = await response.json();
    if (!response.ok) throw new Error(items.detail || "No se pudo leer la cuarentena");
    list.innerHTML = items.length ? items.map((x) => `
      <li class="label-item">
        <div class="label-info">
          <strong>${escapeHtml(formatProducto(x.codigo_cyrano, x.nombre_producto))}</strong>
          <span>Lote ${escapeHtml(x.lote)} · ${escapeHtml(fmtNum(x.cantidad_ingresada))} ${escapeHtml(pluralUnit(x.unidad_llega, x.cantidad_ingresada))} · ${escapeHtml(x.proveedor || "")}</span>
          <span>Motivo: ${escapeHtml(x.motivo_qc || "—")} · ${escapeHtml(x.usuario_nombre || "")}, ${escapeHtml((x.created_at || "").slice(0, 16).replace("T", " "))}</span>
        </div>
        <div class="quarantine-actions">
          <button type="button" class="btn-outline" data-resolver="aprobado" data-id="${escapeHtml(x.id)}">Liberar</button>
          <button type="button" class="void-button" data-resolver="rechazado" data-id="${escapeHtml(x.id)}">Rechazar</button>
        </div>
      </li>`).join("") : '<li class="labels-empty">No hay lotes en cuarentena.</li>';
    list.querySelectorAll("[data-resolver]").forEach((b) => b.addEventListener("click", () => resolveQuarantine(Number(b.dataset.id), b.dataset.resolver)));
  } catch (error) {
    list.innerHTML = `<li class="labels-empty">${escapeHtml(error.message)}</li>`;
  }
}

async function resolveQuarantine(entryId, estado) {
  const liberar = estado === "aprobado";
  const result = await askDialog({
    title: liberar ? "Liberar el lote" : "Rechazar el lote",
    text: liberar ? "El lote pasa a inventario (queda como aprobado)." : "El lote no entra al inventario (queda como rechazado).",
    input: { label: liberar ? "¿Por qué se libera? *" : "¿Por qué se rechaza? *", placeholder: liberar ? "Ej.: análisis de laboratorio conforme" : "Ej.: humedad confirmada en el análisis", minLength: 3, minLengthMessage: "Escribe el motivo." },
    actions: [
      { label: liberar ? "Liberar" : "Rechazar", value: "ok", requiresInput: true },
      { label: "Cancelar", value: "cancel", variant: "link" },
    ],
  });
  if (result.value !== "ok") return;
  try {
    const response = await apiFetch(`/api/admin/ingresos/${entryId}/calidad`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ estado, motivo: result.text }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || "No se pudo guardar la decisión");
    notify(data.message, "ok");
    await loadAdminSummary();
    await loadEntries();
  } catch (error) {
    notify(error.message, "error");
  }
}

// P25: versión del catálogo, avisos de calidad y últimas cargas (solo administrador).
const CATALOG_ESTADOS = { aplicado: ["ok", "Aplicado"], parcial: ["warn", "Cargado en parte"], rechazado: ["error", "Rechazado"] };
async function loadCatalogInfo() {
  const box = document.getElementById("catalogInfo");
  if (!box) return;
  try {
    const response = await apiFetch("/api/admin/catalogo");
    const c = await response.json();
    if (!response.ok) throw new Error(c.detail || "No se pudo leer el catálogo");
    const e = escapeHtml;
    const av = c.avisos || {};
    const [tono, texto] = CATALOG_ESTADOS[c.estado] || ["info", c.estado || "—"];
    const lista = (items, fmt) => items && items.length ? `<ul>${items.map((x) => `<li>${fmt(x)}</li>`).join("")}</ul>` : "";
    const aviso = (titulo, items, fmt, ayuda) => items && items.length
      ? `<details class="catalog-warning"><summary>${e(titulo)}: <strong>${items.length}</strong></summary><p class="panel-help">${e(ayuda)}</p>${lista(items, fmt)}</details>` : "";
    const rechazo = c.ultimo_rechazo || "";
    box.innerHTML = `
      <p><strong>Versión ${e(c.version || "—")}</strong> · ${e(fmtNum(c.filas || 0))} productos · <span class="catalog-state catalog-${e(tono)}">${e(texto)}</span></p>
      <p class="panel-help">Cargada el ${e((c.cargado_at || "").replace("T", " ").slice(0, 16))}${c.fuente ? ` · fuente: ${e(c.fuente)}` : ""}</p>
      ${rechazo ? `<p class="catalog-reject">${e(rechazo)}</p>` : ""}
      ${aviso("Código de barras con dígito inválido", av.digito_invalido, (x) => `${e(x.codigo)} ${e(x.nombre)} · ${e(x.codigo_barra)} (el último dígito debería ser ${e(x.digito_esperado)})`, "Al escanear la etiqueta real no se van a encontrar. Hay que corregir el código en el Libro11 con Cyrano.")}
      ${aviso("Código de barras en productos distintos", av.barras_repetidas, (x) => `${e(x.codigo_barra)}: ${e(x.productos.join(" | "))}`, "Al escanearlo, la app pide elegir el producto. Hay que confirmar con Cyrano cuál es el correcto.")}
      ${aviso("Código con dos nombres", av.codigos_con_dos_nombres, (x) => `${e(x.codigo)}: ${e(x.nombres.join(" | "))}`, "El mismo código SAP aparece con nombres distintos en el Libro11.")}
      ${c.codigos_total ? `<p class="panel-help">Con proveedor (de las compras en SAP): ${e(fmtNum(c.codigos_con_proveedor))} de ${e(fmtNum(c.codigos_total))} códigos. Los demás dicen «Sin proveedor registrado».</p>` : ""}
      ${av.nombres_limpiados ? `<p class="panel-help">Se limpiaron espacios sobrantes en ${e(av.nombres_limpiados)} nombre(s).</p>` : ""}
    `;
  } catch (error) {
    box.textContent = error.message;
  }
}

// P22: eventos de la auditoría para el administrador.
const AUDIT_ACCIONES = { alta: "registró", anulacion: "anuló", apertura: "abrió la recepción", inicio_descarga: "marcó el inicio de descarga", cierre: "cerró la recepción", liberacion: "liberó de cuarentena", rechazo_cuarentena: "rechazó tras cuarentena" };
async function loadAuditList() {
  const list = document.getElementById("auditList");
  if (!list) return;
  try {
    const response = await apiFetch("/api/admin/auditoria?limite=30");
    const events = await response.json();
    if (!response.ok) throw new Error(events.detail || "No se pudo cargar la auditoría");
    list.innerHTML = events.length ? events.map((ev) => {
      const d = ev.detalle || {};
      const extra = [d.producto, d.lote ? `lote ${d.lote}` : "", d.proveedor, d.documento, d.motivo ? `motivo: ${d.motivo}` : ""].filter(Boolean).join(" · ");
      return `<li><strong>${escapeHtml(hhmm(ev.fecha))}</strong> ${escapeHtml(ev.usuario)} ${escapeHtml(AUDIT_ACCIONES[ev.accion] || ev.accion)} (${escapeHtml(ev.entidad)} ${escapeHtml(ev.entidad_id ?? "")})${extra ? ` — ${escapeHtml(extra)}` : ""}</li>`;
    }).join("") : "<li>Sin eventos todavía.</li>";
  } catch (error) {
    list.innerHTML = `<li>${escapeHtml(error.message)}</li>`;
  }
}

async function refreshAdminData() {
  try {
    // P25 / T22: la recarga dice si aplicó el catálogo nuevo o por qué no.
    const response = await withBusy(elements.refreshAdminButton, "Recargando…", () => apiFetch("/api/admin/reload", { method: "POST" }));
    const data = await response.json();
    const tono = !response.ok || data.resultado === "rechazado" ? "error" : data.resultado === "parcial" ? "warn" : data.resultado === "sin cambios" ? "info" : "ok";
    notify(data.message || data.detail, tono, { persist: tono === "error" || tono === "warn" });
  } catch (error) {
    notify(error.message, "error");
    return;
  }
  await loadAdminSummary();
}


function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (ch) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]
  ));
}

// ---------- Impresión ZPL en la Zebra ZD230 ----------

// P13: la IP de la impresora solo la ve el administrador (en «Administración»).
async function loadPrinterConfig() {
  if (!state.isAdmin) return;
  try {
    const response = await apiFetch("/api/print/config");
    if (!response.ok) return;
    const cfg = await response.json();
    elements.printerConfig.textContent = `IP ${cfg.ip}, puerto ${cfg.port}. Se cambia con las variables ZEBRA_IP y ZEBRA_PORT del servidor.`;
  } catch (error) {
    /* silencioso: la config es informativa */
  }
}

// P13: ingresos que se pueden etiquetar = confirmados y vigentes de la sesión.
function labelableEntries() {
  // P16: un lote rechazado no entra a la bodega, así que no lleva etiqueta.
  return state.entries.filter((entry) => String(entry.id).length <= 8 && entry.estado_registro !== "anulado"
    && (entry.estado_qc || "").toLowerCase() !== "rechazado");
}

// Una etiqueta por bulto: se propone la cantidad recibida (redondeada hacia arriba), hasta 50.
function suggestedLabels(entry) {
  return Math.min(50, Math.max(1, Math.ceil(Number(entry.cantidad_ingresada) || 1)));
}

function labelStamp(entry) {
  const n = entry.etiqueta_cantidad ? `${entry.etiqueta_cantidad} etiqueta(s) ` : "";
  return `Ya se imprimió: ${n}en la Zebra, ${hhmm(entry.etiqueta_impresa_at)} · ${entry.etiqueta_impresa_por || ""}`;
}

// v3: el texto de ayuda de «Etiquetas» va en un aviso con X; al cerrarlo la pantalla sube y
// queda cerrado en este equipo para ese usuario.
function labelsHelpKey() {
  return `cyrano.avisoEtiquetas.${(state.user && state.user.nombre) || ""}`;
}
function applyLabelsHelp() {
  let cerrado = false;
  try { cerrado = localStorage.getItem(labelsHelpKey()) === "cerrado"; } catch (error) { /* sin almacenamiento: se muestra */ }
  elements.labelsHelp.classList.toggle("hidden", cerrado);
}
function closeLabelsHelp() {
  elements.labelsHelp.classList.add("hidden");
  try { localStorage.setItem(labelsHelpKey(), "cerrado"); } catch (error) { /* se vuelve a ver al recargar */ }
}

function renderLabels() {
  const list = elements.labelsList;
  if (!list) return;
  // v3: lo registrado hoy (confirmado), con o sin código de barras; lo que falta arriba y lo impreso abajo.
  const confirmados = labelableEntries();
  const porImprimir = confirmados.filter((entry) => !entry.etiqueta_impresa_at);
  const impresos = confirmados.filter((entry) => entry.etiqueta_impresa_at);
  const sinConfirmar = state.entries.filter((entry) => isPendingEntry(entry));
  if (!confirmados.length && !sinConfirmar.length) {
    list.innerHTML = '<li class="labels-empty">Todavía no registraste productos hoy. Cuando guardes y confirmes un producto en «Recibir», aparece aquí para imprimir su etiqueta.</li>';
    return;
  }
  const info = (entry) => `
        <div class="label-info">
          <strong>${escapeHtml(formatProducto(entry.codigo_cyrano, entry.nombre_producto))}</strong>
          <span>Lote ${escapeHtml(entry.lote || "—")} · vence ${escapeHtml(entry.fecha_caducidad || "—")} · ${fmtNum(entry.cantidad_ingresada)} ${escapeHtml(pluralUnit(entry.unidad_llega, entry.cantidad_ingresada))}</span>
          ${entry.codigo_barra ? "" : '<span class="label-nobar">Sin código de barras</span>'}
          ${(entry.estado_qc || "").toLowerCase() === "cuarentena" ? '<span class="label-nobar">En cuarentena: la etiqueta lo dice</span>' : ""}
        </div>`;
  list.innerHTML = [
    ...porImprimir.map((entry) => {
      const id = escapeHtml(entry.id);
      return `
      <li class="label-item">
        ${info(entry)}
        <div class="label-actions">
          <label for="labelQty-${id}">Etiquetas</label>
          <input id="labelQty-${id}" type="number" inputmode="numeric" min="1" max="50" step="1" value="${suggestedLabels(entry)}" />
          <button type="button" class="print-button print-icon" data-print="${id}" aria-label="Imprimir etiquetas" title="Imprimir">${ICONS.print}</button>
        </div>
        <button type="button" class="link-button label-preview-toggle">Ver etiqueta</button>
        <div class="label-preview-box hidden">${labelPreviewHtml(entry)}</div>
      </li>`;
    }),
    ...sinConfirmar.map((entry) => `
      <li class="label-item label-wait">
        ${info(entry)}
        <p class="label-note">Sin confirmar: confírmalo en «Recibir» y aquí se activa «Imprimir».</p>
      </li>`),
    ...impresos.map((entry) => `
      <li class="label-item label-done">
        ${info(entry)}
        <p class="label-note label-ok">${ICONS.ok} ${escapeHtml(labelStamp(entry))}</p>
        <button type="button" class="link-button label-preview-toggle">Ver etiqueta</button>
        <div class="label-preview-box hidden">${labelPreviewHtml(entry)}</div>
      </li>`),
  ].join("");
  list.querySelectorAll("[data-print]").forEach((button) => {
    button.addEventListener("click", () => {
      const input = document.getElementById(`labelQty-${button.dataset.print}`);
      printLabel(Number(button.dataset.print), input, button);
    });
  });
  list.querySelectorAll(".label-preview-toggle").forEach((button) => button.addEventListener("click", () => toggleLabelPreview(button)));
}

// Imprime las etiquetas de un ingreso en la Zebra.
async function printLabel(entryId, qtyInput, button) {
  const cantidad = Number(qtyInput?.value);
  if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > 50) {
    markInvalid(qtyInput, "Escribe cuántas etiquetas: un número entero de 1 a 50.");
    return;
  }
  clearInvalid(qtyInput);
  const testMode = Boolean(state.isAdmin && elements.printTestMode?.checked);
  await withBusy(button, "…", async () => { // v3: el botón es solo el ícono, no cabe un texto largo
    try {
      const response = await apiFetch("/api/print/label", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entry_id: entryId, cantidad, test_mode: testMode }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "No se pudo imprimir la etiqueta.");
      if (data.test_mode) {
        elements.zplPreview.classList.remove("hidden");
        elements.zplPreview.innerHTML =
          `<p><strong>Modo prueba (solo administrador)</strong>: ZPL de ${data.cantidad} etiqueta(s); no se envió a la impresora. ` +
          `Se puede revisar en labelary.com.</p><pre>${escapeHtml(data.zpl)}</pre>`;
        notify("ZPL generado en modo prueba; no se imprimió.", "info");
      } else {
        elements.zplPreview.classList.add("hidden");
        notify(data.message || "Etiquetas enviadas a la impresora.", "ok");
        await loadEntries(); // v3: el producto pasa a «Ya se imprimió»
      }
    } catch (error) {
      notify(error.message, "error", { persist: true });
      if (/ya se imprimieron/.test(error.message)) await loadEntries();
    }
  });
}

// ---------- Escáner HID del EDA52 ----------

// Re-enfoca (y selecciona) el campo de escaneo si el panel de escaneo está visible,
// para dejarlo listo antes/después de cada lectura del escáner integrado.
function focusScanner() {
  const panel = document.getElementById("scannerPanel");
  if (panel && panel.classList.contains("active")) {
    elements.barcodeInput.focus({ preventScroll: true });
    elements.barcodeInput.select();
  }
}

// FH 8: si hay pendientes, avisa antes de salir. Los guardados en el servidor no se pierden.
async function logout() {
  const pending = pendingList();
  if (pending.length) {
    const lost = pending.filter((entry) => state.unsynced.has(String(entry.id))).length;
    const choice = await askDialog({
      title: `Tienes ${pending.length} ingreso(s) sin confirmar`,
      text: lost
        ? `${lost} no se pudieron enviar por falta de conexión: quedan guardados en este equipo y aparecen otra vez cuando entres con tu usuario aquí mismo. Lo mejor es confirmarlos antes de salir.`
        : "Quedan guardados y vuelven a aparecer cuando entres otra vez con tu PIN. Lo mejor es confirmarlos antes de salir.",
      actions: [
        { label: "Ver pendientes", value: "ver" },
        { label: "Salir (quedan guardados)", value: "salir", variant: "secondary" },
        { label: "Cancelar", value: "cancel", variant: "link" },
      ],
    });
    if (choice === "ver") {
      showPendingList();
      return;
    }
    if (choice !== "salir") return;
  }
  if (state.cola.length) {
    const choice = await askDialog({
      title: `Hay ${state.cola.length} cambio(s) hechos sin conexión sin enviar`,
      text: "Quedan guardados en este equipo y se envían cuando vuelvas a entrar con tu usuario aquí mismo y haya red. No los borres ni uses otro equipo para esa recepción.",
      actions: [
        { label: "Salir (quedan guardados)", value: "salir", variant: "secondary" },
        { label: "Cancelar", value: "cancel", variant: "link" },
      ],
    });
    if (choice !== "salir") return;
  }
  persistLocal();
  apiFetch("/api/logout", { method: "POST" }).catch(() => {}); // si no hay red, la sesión vence sola
  resetToLogin();
  notify(
    pending.length
      ? "Sesión cerrada. Los pendientes quedaron guardados para cuando vuelvas a entrar."
      : "Sesión cerrada.",
    "info"
  );
}

function resetToLogin() {
  clearSession();
  state.unsynced.clear();
  state.reception = null;
  llegadaManual = false;
  document.body.classList.remove("no-reception");
  state.user = null;
  state.selectedProduct = null;
  applyQcControls(null);
  state.entries = [];
  state.isAdmin = false;
  state.sessionId = null;
  elements.claveInput.value = "";
  renderPin();
  elements.barcodeInput.value = "";
  hideAutocomplete();
  elements.scannerQty.value = "";
  elements.scannerLote.value = "";
  elements.scannerCaducidad.value = "";
  resetQc("scanner");
  elements.userBadge.classList.add("hidden");
  elements.loginSection.classList.remove("hidden");
  updateInstallButton();
  elements.mainSection.classList.add("hidden");
  document.body.classList.remove("logged-in");
  elements.scannerResult.classList.add("hidden");
  elements.scannerActions.classList.add("hidden");
  elements.actionBar.classList.add("hidden");
  document.body.classList.remove("has-action-bar");
  elements.entriesTableBody.innerHTML = '<tr><td colspan="7">No hay ingresos</td></tr>';
  elements.pendingEntries.textContent = "Sin ingresos pendientes para etiquetar";
  elements.adminSummary.innerHTML = "";
}

async function loadAdminUsers() {
  const response = await apiFetch("/api/admin/summary");
  const summary = await response.json();
  const entries = summary.ingresos_filtrados || [];
  const users = [...new Set(entries.map((entry) => entry.usuario_nombre).filter(Boolean))];
  const currentValue = elements.adminUserFilter.value;
  elements.adminUserFilter.innerHTML = '<option value="">Todos</option>';
  users.forEach((user) => {
    const option = document.createElement("option");
    option.value = user;
    option.textContent = user;
    if (currentValue === user) {
      option.selected = true;
    }
    elements.adminUserFilter.appendChild(option);
  });
}

function attachEvents() {
  elements.statusClose.addEventListener("click", clearStatus);
  elements.retryButton.addEventListener("click", retryConnection);
  elements.openReceptionButton.addEventListener("click", openReception);
  elements.exportButton.addEventListener("click", exportExcel);
  elements.exportOpenButton.addEventListener("click", openExportDialog);
  elements.exportClose.addEventListener("click", closeExportDialog);
  [elements.exportDesde, elements.exportHasta].forEach((input) => input.addEventListener("input", () => setExportMessage("")));
  ["input", "focus", "blur"].forEach((tipo) => elements.claveInput.addEventListener(tipo, renderPin));
  elements.labelsHelpClose.addEventListener("click", closeLabelsHelp);
  elements.closeReceptionButton.addEventListener("click", closeReception);
  window.addEventListener("offline", () => setOnline(false));
  window.addEventListener("online", checkServer);
  elements.scannerQty.addEventListener("input", () => updateConversion("scanner"));
  document.querySelectorAll("input, select, textarea").forEach((field) => {
    field.addEventListener("input", () => clearInvalid(field));
    field.addEventListener("change", () => clearInvalid(field));
  });
  elements.loginForm.addEventListener("submit", (event) => {
    event.preventDefault();
    login();
  });
  elements.logoutButton.addEventListener("click", logout);
  elements.searchBarcodeButton.addEventListener("click", searchByBarcode);
  // Escáner HID del EDA52: inyecta el código + Enter. Capturamos el Enter para procesar
  // sin recargar y re-enfocamos el campo para dejarlo listo para el siguiente escaneo.
  elements.barcodeInput.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    window.clearTimeout(autoScan.timer); // v3: con «Enter» se busca ya, sin esperar la búsqueda automática
    const term = elements.barcodeInput.value.trim();
    // Si se está buscando por nombre y hay resultados, Enter elige el primero.
    if (looksLikeName(term) && autocompleteResults.length) {
      selectAutocompleteItem(autocompleteResults[0]);
      return;
    }
    if (looksLikeName(term)) {
      runAutocomplete(term);
      return;
    }
    hideAutocomplete();
    searchByBarcode();
  });
  // Semáforo QC en vivo al cambiar el estado.
  qcEl("scanner", "EstadoQc").addEventListener("change", () => updateSemaforo("scanner"));
  // P04: estado de calidad con un toque.
  elements.scannerEstadoGroup.querySelectorAll(".seg").forEach((button) => {
    button.addEventListener("click", () => {
      const select = qcEl("scanner", "EstadoQc");
      select.value = button.dataset.estado;
      select.dispatchEvent(new Event("change"));
      clearInvalid(elements.scannerEstadoGroup);
      // P16: si pide motivo, se baja hasta el cuadro para que no quede tapado por la barra de Guardar.
      if (button.dataset.estado !== QC_ESTADO_CONFIRMABLE) {
        window.setTimeout(() => qcEl("scanner", "MotivoBox").scrollIntoView({ behavior: "smooth", block: "end" }), 50);
      }
    });
  });
  // Enter pasa al siguiente campo. Si el escáner dispara sobre cantidad o lote (el operador
  // escaneó el siguiente producto sin guardar), se trata como un escaneo y no como un dato.
  const pareceCodigo = (valor) => /^\(?\d{2}\)?\d{8,}/.test(valor) || /^\d{8,}$/.test(valor);
  [[elements.scannerQty, elements.scannerLote], [elements.scannerLote, elements.scannerCaducidad]].forEach(([field, next]) => {
    field.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      const valor = String(field.value).trim();
      if (pareceCodigo(valor)) {
        field.value = "";
        if (field === elements.scannerQty) updateConversion("scanner");
        elements.barcodeInput.value = valor;
        searchByBarcode().then(() => notify("Eso parecía un código de barras: se buscó como producto nuevo. El anterior no se guardó.", "warn"));
        return;
      }
      next.focus();
    });
  });
  elements.barcodeInput.addEventListener("input", onAutocompleteInput);
  elements.barcodeInput.addEventListener("input", onBarcodeTyping);
  elements.searchBarcodeButton.addEventListener("click", () => window.clearTimeout(autoScan.timer));
  addClearButton(elements.barcodeInput, () => { window.clearTimeout(autoScan.timer); autoScan.tiempos = []; hideAutocomplete(); });
  addClearButton(elements.recProveedor);
  ["input", "change"].forEach((tipo) => elements.recLlegada.addEventListener(tipo, () => { llegadaManual = Boolean(elements.recLlegada.value); }));
  window.setInterval(refreshLlegada, 15000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshLlegada(); });
  elements.barcodeInput.addEventListener("blur", () => {
    // Delay para permitir el toque sobre un item antes de ocultar.
    window.setTimeout(hideAutocomplete, 150);
  });
  elements.saveScannerButton.addEventListener("click", () => saveEntry("scanner"));
  elements.confirmBarButton.addEventListener("click", bulkSave);
  elements.cancelEditButton.addEventListener("click", cancelEdit);
  elements.scannerCaducidad.addEventListener("input", updateCaducidadHint);
  [elements.scannerLote, elements.scannerCaducidad].forEach((f) => f.addEventListener("input", () => f.classList.remove("from-code")));
  elements.scannerCaducidad.addEventListener("change", updateCaducidadHint);
  // v3: el número de reporte solo acepta números (se quita lo demás al escribir o pegar).
  // v3: al marcar un control o escribir la temperatura se quita el aviso rojo.
  document.querySelectorAll("#qcControles [data-punto] input").forEach((input) =>
    input.addEventListener("change", () => clearInvalid(document.querySelector("#qcControles .qc-checks"))));
  elements.recDocNumero.addEventListener("input", () => {
    const limpio = elements.recDocNumero.value.replace(/\D+/g, "");
    if (limpio !== elements.recDocNumero.value) elements.recDocNumero.value = limpio;
  });
  elements.bulkButton.addEventListener("click", bulkSave);
  elements.adminUserFilter.addEventListener("change", loadAdminSummary);
  setupFieldHelp(); // P12
  elements.refreshAdminButton.addEventListener("click", refreshAdminData);
  // P16: los atajos de motivo llenan el campo (se puede seguir escribiendo).
  document.querySelectorAll("#scannerMotivoChips .chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      const input = document.getElementById("scannerMotivoQc");
      input.value = chip.dataset.motivo;
      clearInvalid(input);
    });
  });
  document.querySelectorAll(".tab").forEach((button) => {
    // Al abrir la pantalla de escaneo, showTab enfoca el campo para el escáner HID.
    button.addEventListener("click", () => showTab(button.dataset.target));
  });
}

attachEvents();
// P15: la app abre aunque se recargue sin red (solo en https o en localhost: así lo exige el navegador).
// v3 · PWA: el navegador avisa que la app se puede instalar; se guarda el aviso y se muestra el botón.
var avisoInstalar = null; // var: se usa en enterApp aunque esta línea esté al final
// Se muestra arriba, como ícono, solo en la pantalla de ingreso y solo si el navegador permite instalar.
function updateInstallButton() {
  const enIngreso = !elements.loginSection.classList.contains("hidden");
  elements.installButton.classList.toggle("hidden", !(avisoInstalar && enIngreso));
}
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  avisoInstalar = event;
  updateInstallButton();
});
window.addEventListener("appinstalled", () => {
  avisoInstalar = null;
  updateInstallButton();
  notify("La app quedó instalada: ábrela desde su ícono «Cyrano Recepción».", "ok");
});
elements.installButton.addEventListener("click", async () => {
  if (!avisoInstalar) return;
  avisoInstalar.prompt();
  await avisoInstalar.userChoice.catch(() => null);
  avisoInstalar = null;
  updateInstallButton();
});

if ("serviceWorker" in navigator && (location.protocol === "https:" || ["localhost", "127.0.0.1"].includes(location.hostname))) {
  navigator.serviceWorker.register("/sw.js").catch(() => { /* sin service worker, la app funciona igual con red */ });
}
window.addEventListener("popstate", onBackButton);
window.addEventListener("beforeunload", onBeforeUnload);

// Al recargar la página, se recupera la sesión de esta pestaña y sus pendientes.
(function restoreSession() {
  const saved = readSession();
  if (!saved || !saved.user || !saved.sessionId) return;
  state.user = saved.user;
  state.sessionId = saved.sessionId;
  enterApp({ restored: true });
})();
