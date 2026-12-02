/* P15 · La app abre aunque se recargue sin red.
 * Red primero para todo lo que no es /api: con red siempre se ve la última versión y
 * se guarda una copia; sin red se usa la copia. Las llamadas a /api nunca se guardan
 * (lo hecho sin conexión lo maneja app.js con su cola).
 */
const CACHE = "cyrano-app-v3c"; // v3c: hora de recepción viva, búsqueda al escanear y botón para borrar

// Guarda la página y todo lo que ella carga (app.js, offline.js, styles.css, JsBarcode…),
// con su versión (?v=…), leyendo la página misma: así no hay que tocar este archivo en cada cambio.
async function guardarApp() {
  const cache = await caches.open(CACHE);
  const pagina = await fetch("/", { cache: "no-store" });
  const html = await pagina.clone().text();
  await cache.put("/", pagina);
  const archivos = [...html.matchAll(/(?:src|href)="(\/[^"#]+)"/g)].map((m) => m[1]).filter((u) => !u.startsWith("/api/"));
  // v3: también el ícono grande, que solo aparece dentro del manifiesto.
  archivos.push("/icons/icono-512.png", "/icons/icono-maskable-512.png");
  await Promise.all(archivos.map((u) => fetch(u, { cache: "no-store" }).then((r) => (r.ok ? cache.put(u, r) : null)).catch(() => null)));
}

self.addEventListener("install", (event) => {
  event.waitUntil(guardarApp().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  event.respondWith(
    fetch(event.request)
      .then((respuesta) => {
        if (respuesta.ok) {
          const copia = respuesta.clone();
          caches.open(CACHE).then((c) => c.put(event.request, copia));
        }
        return respuesta;
      })
      .catch(() => caches.match(event.request).then((r) => r || (event.request.mode === "navigate" ? caches.match("/") : undefined)))
  );
});
