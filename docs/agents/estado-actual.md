<!-- Foto del presente. Gaviota lo REESCRIBE completo al cerrar cada sesión; el historial va a las bitácoras y a git. -->

# Dónde quedamos

**Hoy:** 2026-12-28 · **Día 1 del viaje.** **Publicado: 0.19.1** (Gastos y palomita de hecho). **Worker desplegado el 28 dic** desde la sesión de Claude con un token que Isra pegó en el chat (pendiente: que lo borre al terminar el viaje). **Publicado: 0.5.2** (app instalable y sin internet, 🏠 en el mapa, Claude en el menú; antes: rediseño, contraseña, costos).

## Qué hay en vivo
- **Página:** https://isramoralesv.github.io/california-2027/ (repo público `isramoralesv/california-2027`, Pages desde `main`).
- **Worker:** https://california-2027.nido-fiel-server.workers.dev (KV `california-2027-datos`, secretos
  `ANTHROPIC_API_KEY`, `PIN` (lo puso Isra) y `ACCESO` (huella de la contraseña de la familia) puestos). El plan vivo está en la KV (`plan`) y hoy es igual a
  `datos/plan.json` de 0.4.0. Subir el plan: `npx wrangler kv key put plan --binding DATOS --path ../datos/plan.json --remote`
  (pisa cambios hechos en la página: antes comparar con `curl …/plan`).
- **Llave de Claude:** `california-2027` (org «Crad», Default), vence 19 ene 2027; límite 40 consultas/día.

## Lo nuevo en 0.4.0
- **Contraseña de entrada:** pantalla al abrir; el celular la recuerda. En el código solo va su huella SHA-256 (con
  sal `california-2027:` y en minúsculas, así que no importan mayúsculas ni espacios). Es una barrera ligera: los
  JSON y `GET /plan` siguen abiertos para quien los busque directo. El chat y Replanear (`/pregunta`, `/editar`)
  sí piden la contraseña: la página manda otra huella (sal `california-2027-worker:`, cabecera `X-ACCESO`) que el
  Worker compara con el secreto `ACCESO`. Si se cambia la contraseña: nueva huella en `app.js` y `wrangler secret put ACCESO`.
- **Rediseño UX en blanco** (sin modo oscuro): línea de tiempo con tarjetas y etiquetas (Fijo / En el plan / Sugerencia),
  «o bien» y grupos «Opciones · elijan una», panel inteligente solo si hay aviso.
- **Ficha (hoja de abajo)** al tocar actividad o lugar: llegada, costo, horario, tiempo, baño, Cómo llegar, Qué hay,
  Para Diego, 56 videos de YouTube verificados + buscar en TikTok/YouTube, y chat con Claude sobre el lugar (busca en
  internet). Acciones: Agregar al plan / Otro día (día + mañana/tarde/noche) / Quitar / Pedir cambio, con PIN y Deshacer.
- **Barra de abajo:** ‹ día · 🚻 Baño · 💬 Claude · día ›.
- **Datos:** 24 sitios con ficha completa (6 nuevos: living-coast, gaylord-pacific, seaworld-fuegos,
  nordstrom-plaza-bonita, doheny, rose-parade) y bloques ligados. Bloque con `ficha` = muestra la ficha de ese sitio sin
  trayecto (Desfile de las Rosas por TV). Precio Living Coast 27 USD; ice! sin precio fijo.
- **Worker:** el chat de lugar siempre busca en internet precios/horarios (desplegado).
- Service worker `california-2027-v11`. Pruebas del motor 10/10.

## Lo nuevo en 0.5.0
- **Sin internet:** `sw.js` v13 guarda al instalar la página, datos, iconos, Leaflet y las fuentes; red con tope de 4 s.
  Mosaicos del mapa y miniaturas: solo los ya vistos (caché `california-2027-extras`, tope 1500; nunca descarga en masa,
  por la política de OpenStreetMap). El último plan del Worker queda en `localStorage` (`plan-guardado`) y se usa sin
  señal; aviso «Sin señal · plan del d/m» en la cabecera. Probado sin red: abre al instante, mapa con lo visto, chat avisa.
- **Claude:** botón fijo redondo 💬 abajo a la derecha (sobre la barra de días); ya no está en el menú ni en la barra.
- **Instalar:** sin botón en el menú (Isra no lo quiso); se instala desde el navegador (Safari: Compartir → Agregar a inicio;
  Chrome: ⋮ → Instalar app). Manifest en blanco.
- **Casa en el mapa:** marcador 🏠 con `plan.casa.lat/lng` (32.621998, -117.092035; OpenStreetMap, coincidencia exacta,
  con el OK de Isra); también se usa para calcular trayectos desde la casa.

## Seguridad y apartado privado «Compras» (29 dic, publicado en 0.19.0; Worker desplegado)
- **Entrada por persona:** «¿Quién eres?» + contraseña propia (Isra, Carla, Ezequiel, Fernando, Lupita). La revisa el
  Worker (`POST /entrar`, PBKDF2) y devuelve una sesión firmada de 30 días (`Authorization: Bearer`). Ya no hay contraseña
  compartida ni PIN: la huella que estaba en `app.js` se quitó y los secretos `ACCESO` y `PIN` quedaron sin uso.
- **Secretos del Worker:** `USUARIOS` (personas, huellas y permisos) y `SESION_CLAVE` (firma; cambiarla cierra la sesión de
  todos). Las contraseñas no están en el repo: Isra las tiene anotadas. Para cambiarlas: regenerar `USUARIOS`.
- **Permisos:** `plan` (Isra: cambiar el plan, sin PIN) y `compras` (Isra y Carla). Todo lo demás pide sesión, incluido
  `GET /plan`. Freno de intentos: 10 fallos por IP cada 15 min y 40 por persona cada hora.
- **Compras** (`compras.js`, se carga solo con permiso; KV `compras`, historial `compra:<id>:<mod>`, respaldo diario
  `compras:respaldo:<fecha>`): presupuestos en pesos de Isra, Carla y Diego, regalos aparte, tickets divididos por persona,
  dólar por ticket. En su barra ocupa el lugar de Baños (que pasa al menú ☰). A quien no tiene permiso el Worker le
  contesta 404. Nada se borra.
- **Endurecimiento:** CSP y `no-referrer` en la página, cabeceras de seguridad y tope de tamaño en el Worker, CORS solo
  para GitHub Pages (el origen local va en `worker/.dev.vars`, fuera de git), enlaces de datos solo http(s), CSV sin
  fórmulas, la página no se puede incrustar, «Cerrar sesión» en el menú. «Deshacer» ya no borra el plan anterior.
- **Sin verificar en producción:** desde la sesión de Claude no se alcanza `workers.dev` ni la página; se probó en local
  con `wrangler dev` (33 comprobaciones de punta a punta). Falta que Isra entre desde su iPhone.
- **Para probar en local:** `worker/.dev.vars` con `USUARIOS`, `SESION_CLAVE` y `ORIGENES` (incluye `http://127.0.0.1:8642`).

## Inicio: deslizar, confirmaciones y botón de actividad (29 dic, 0.18.0–0.18.2)
- Deslizar una actividad a la izquierda descubre «Quitar» (solo para quien puede cambiar el plan); confirma con el
  diálogo propio `confirmar.js` (también en borrar gasto y ticket). Vuelos y CBX no se quitan.
- El plan inteligente ignora lo ya palomeado (`proyectar(…, hecha)`); 12 pruebas del motor.
- Botones flotantes: en Inicio «＋ Actividad» (pide el cambio a Claude); «＋ Gasto» solo en Gastos; «🚗 Auto» en el mapa.

## Gastos: nunca se borra nada (instrucción de Isra, 28 dic)
- Los gastos son el **único respaldo** de Isra. Regla en `CLAUDE.md`: nunca borrar nada sin que lo pida.
- Copia manual en la KV: `gastos:respaldo:manual-2026-12-29a` (8 gastos al momento). No borrarla.
- Publicado en 0.13.0 (otra copia: `gastos:respaldo:manual-2026-12-29b`): el Worker guarda historial `gasto:<id>:<mod>` y copia diaria
  `gastos:respaldo:<fecha>`, y rechaza guardar si se perderían gastos; la página suma lo del servidor a lo del celular
  (nunca reemplaza) y vuelve a subir lo que le falte al servidor; «Borrar» solo oculta y hay lista «Borrados» para
  recuperar; botón «📤 Guardar una copia» (CSV).

## Pantallas y pasada de diseño (29 dic, publicado en 0.14.0)
- **Mapa, Baños y Gastos son pantallas completas** (clase `.pantalla`), no hojas: título grande, sin botón de cerrar; se
  cambia con la barra y «Hoy» regresa al día. Claude, la ficha de un lugar y el auto siguen siendo hojas.
- **«＋ Gasto» flota solo en Inicio y en Gastos** (Isra lo pidió así el 29 dic, tras probarlo en todas); no sale en mapa, baños, formulario «Anotar», fichas, auto ni PIN.
- **Diseño:** tarjetas blancas sin borde punteado, listas agrupadas (lugares, baños, gastos), portada y aviso más limpios,
  leyenda del mapa plegable, baños muestra 12. Todo en bloques al final de `estilos.css`. Solo página: el Worker no cambió.
- **En el mapa el botón flotante es «🚗 Auto»** (abajo a la derecha); «Dónde estoy» arriba a la derecha, «Ir a casa» abajo a la izquierda.
- **Menú ☰ por grupos** (publicado en 0.15.0): El viaje (Datos, Antes de salir) · Cambiar el plan, solo Isra · La app
  (Guardar copia de gastos, Actualizar la app con la versión). Se quitó «Mapa del día» porque ya está en la barra.
- **Chat de Claude con menú «Qué puede hacer»** (`PUEDE_CLAUDE` en `app.js`): 8 tarjetas; unas mandan la pregunta y otras
  la dejan escrita para completarla (`data-llenar`). Con conversación abierta quedan como fila de atajos.

## Rutas con paradas en Claude (29 dic, publicado en 0.13.0)
- «Llévame a casa pasando por un Walmart y un KFC»: Claude busca sucursales de camino y termina con
  `[[RUTA: destino; parada 1; parada 2]]`; el Worker (`conRuta`) lo vuelve enlace de Google Maps con origen = ubicación
  del celular y `waypoints`; la página lo pinta como botón «🚗 Abrir la ruta en Maps (N paradas)».
- Probado solo con respuesta simulada; falta probar con Claude real y en el iPhone.

## Cambios de efectivo por fecha y doble confirmación (29 dic, publicado en 0.16.0, Worker desplegado)
- Isra decidió **por fecha**: lista `cambios` ({id, fecha, valor, mod, borrado}) en la KV `gastos`; cada gasto USD en
  efectivo usa el cambio más reciente a su fecha (`tcDe`); antes del primero, el primero. El `tc` único de antes solo
  sirve mientras no haya cambios. Historial en `gasto:cambio:<id>:<mod>`. Los cambios se corrigen o se «quitan» (marca).
- **Ticket del lunes 28: $19.70 por dólar.** Ya está en el servidor como dato único (19.7); en la app sale como «Todo el viaje» y se le pone fecha tocándolo.
- Borrar un gasto pide **dos confirmaciones** seguidas.
 (28 dic, publicado en 0.11.0)
- **Barra de abajo flotante de vidrio:** Hoy · Mapa · Claude (centro) · Baños · Gastos, con iconos de línea (SVG). Se quitaron
  las flechas de día (quedan los días de arriba y deslizar) y los botones flotantes viejos.
- **Botón flotante «＋ Gasto»** en todas las pantallas → abre «Anotar». **«Gastos» de la barra → «Cómo vamos».**
- **Look iOS** (bloque al final de `estilos.css`): tipografía del sistema, fondo gris agrupado, tarjetas y hojas más
  redondeadas, cabecera y menú de vidrio. Isra pidió «look de iOS 27».
- **Auto:** el botón 🚗 pasó de la barra al mapa (arriba a la derecha).
- **La barra se ve siempre** (z-index 55): sobre el mapa y las hojas. Tocarla cierra lo abierto y abre lo pedido
  (`cerrarTodo`); resalta la sección abierta. Solo la tapan el PIN y la pantalla de contraseña.

## Dónde quedó el auto (28 dic, publicado en 0.11.0, Worker desplegado)
- Botón 🚗 «Auto» en la barra de abajo → hoja para marcar «Me estacioné aquí» (ubicación del momento + nota opcional).
  Ya marcado: hora, distancia, «Cómo volver al auto» (Google Maps a pie), «Verlo en el mapa» (marcador 🚗) y quitar la marca.
- Lo ve toda la familia: Worker `GET/POST /auto` (KV `auto`, gana la marca más reciente). Sin señal queda en el celular.

## Mapa, baños en vivo y Claude con enlaces (28 dic, publicado en 0.8.0, Worker desplegado)
- **Mapa:** el punto azul va en su propia capa (`pintarYo`), se mueve con el mapa abierto y hay botón «📍 Dónde estoy».
  La ubicación se vuelve a pedir cada minuto.
- **Baños en vivo:** al abrir 🚻 o el mapa se consulta Overpass (OpenStreetMap) alrededor de donde están: baños públicos
  (3 km) y comida rápida, cafés, gasolineras, bibliotecas, súper y plazas (1.2 km). Se mezclan con los 61 curados, se
  guardan en `localStorage` (`banos-vivos`) y no se repite la zona en 12 h. En el mapa llevan borde punteado.
  **No se pudo probar contra Overpass real desde la sesión** (la conexión se corta): probado con respuesta simulada.
- **Claude:** antes de cada pregunta se toma la ubicación del momento; `/pregunta` siempre puede buscar en internet y
  responde con enlaces (Mapa y fotos, TikTok, menú o sitio). La página pinta los enlaces como botones. Sin imágenes.
  Comida (0.8.1): siempre dos partes, «Comida rápida» y «Comida local», 2–3 lugares cada una del más barato al más
  caro, con nivel $/$$/$$$ y precio aproximado por persona. Cada pregunta tarda y cuesta un poco más por la búsqueda.

## Ubicación automática (28 dic)
- Se pide sola cada vez que se abre la página o se vuelve a la app (`visibilitychange`, `pageshow`), ya no solo tras tocar
  «Usar mi ubicación». Si el GPS tarda, reintenta a los 8 s con ubicación aproximada. Sin permiso: muestra cómo activarlo.
- En iPhone, Safari puede preguntar el permiso en cada apertura si está en «Preguntar»; se quita en Ajustes › Safari › Ubicación › Permitir.

## Despliegue del Worker (28 dic)
- `.github/workflows/desplegar-worker.yml`: despliega al cambiar `worker/` en `main` o con «Run workflow».
  Necesita el secreto `CLOUDFLARE_API_TOKEN` en GitHub (lo pone Isra; opcional `CLOUDFLARE_ACCOUNT_ID`).
  El secreto no está puesto: el flujo fallará en Actions hasta que Isra lo guarde (no afecta la página).
- Entorno de Claude «california-2027»: permite `api.cloudflare.com` para desplegar con wrangler desde la sesión.

## Palomita de hecho (28 dic, publicada en 0.7.0, Worker desplegado)
- El círculo de cada actividad es un botón: al tocarlo queda ✓ verde, la tarjeta gris y el título tachado; otro toque lo
  desmarca. Cualquiera de la familia, sin PIN; lo ven todos (se refresca cada minuto). Código en `hechas.js`.
- Worker: `GET/POST /hechas` (KV `hechas`, clave «fecha|título», pide X-ACCESO). Sin señal queda en el celular y sube solo.
- Si Isra cambia el título de una actividad, su palomita se pierde (se reconoce por día y título). SW `v18`.

## Gastos (28 dic, publicado en 0.6.0, Worker desplegado)
- Botón verde 💵 fijo sobre el de Claude → hoja con dos pestañas: **Anotar** y **Cómo vamos**. Código en `gastos.js`.
- Campos: quién pagó (Isra, Ezequiel, Lupita, Carla, Fernando), en qué, cuánto, dólares/pesos, efectivo/tarjeta,
  para quién fue (personas, o Todos), notas. Tarjeta en dólares: «cuánto cobró el banco en pesos» por gasto (pendiente
  hasta llenarlo). Efectivo en dólares: un solo «Dólar en efectivo» en Cómo vamos.
- **Solo registra, no reparte** (decisión de Isra): total en pesos, cuánto pagó cada quien y la lista. Cualquiera de la
  familia corrige o borra; sin PIN.
- Worker: `GET/POST /gastos` (KV `gastos`, pide X-ACCESO). Sin señal se guarda en el celular (`gastos-cola`) y sube solo.
- **Orden para publicar:** primero `wrangler deploy` del Worker, luego la página. SW `v17`.

## Lo que espera a Isra
1. Mandar el enlace y la contraseña a la familia por WhatsApp.
2. **21 dic:** I-94 de los 6 y check-in del vuelo de ida.
3. Cena de Año Nuevo: elegir entre las 4 opciones del 31.
4. Minivan de 7 plazas; voucher del seguro (a quién cubre).

## Qué sigue (Gaviota)
- Costos confirmados en local (sin publicar): estacionamiento de 9 lugares, mina de Julian ($20/$10, Diego $2), pay de
  Julian, ice! del 26 dic al 3 ene. Siguen por confirmar: tarifa exacta del lote de Griffith, rebanada de pay, ice! el 31.
- Avisos para la familia: lote de Mariner's Point cierra a las 10 PM (fuegos a las 9); Griffith gratis antes de las 10 AM
  y solo tarjeta; mina de Julian llevar efectivo; Las Americas cierra a las 6 PM el 31.
- Replanear con Claude no conoce el campo `ficha`: si Claude rehace el 1 de enero, el desfile puede volver a mostrar trayecto.
- Avisos: Heal the Bay (muelle de Santa Monica) sin horario de fin de semana; Mission Bay baños hasta fin de 2026.
