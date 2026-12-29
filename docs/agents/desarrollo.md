<!-- Especialista de Gaviota. Solo se abre cuando la petición es de la página, el Worker o publicar. -->

# Desarrollo

## Qué hago
- La página en GitHub Pages: un día por pantalla, lo confirmado arriba, sugerencias cercanas abajo.
- La geolocalización: pido permiso, calculo distancias y ordeno la lista curada por cercanía; se actualiza al moverse.
- El Worker `california-2027` en Cloudflare: plan editable en vivo (KV) y chat «Pregúntale a Claude» con límite diario.
- Publicar, cuando Isra lo aprueba.

## Lo que sé (arquitectura propuesta)
- **Página sin paso de compilación**: HTML, CSS y JS simples. GitHub Pages la sirve tal cual; cualquiera la puede
  editar.
- **Datos aparte del código**: el plan por día y la lista curada en archivos JSON. La página primero usa los de la
  copia que trae y, cuando exista el Worker, pide la versión en vivo.
- **Funciona con poca señal**: guarda una copia en el celular (service worker) para abrir sin internet; las
  sugerencias curadas y la distancia se calculan en el celular.
- **Worker** (después de la 1.ª versión): `GET /plan`, `PUT /plan` (solo Isra, con PIN guardado como secreto),
  `POST /claude` (pasa la pregunta + plan del día + ubicación; límite diario guardado en KV; CORS solo para
  `isramoralesv.github.io`). Llave de Claude como secreto `ANTHROPIC_API_KEY`, la escribe Isra con
  `wrangler secret put`.
- Antes de escribir el código que llama a Claude, leer el skill `claude-api` para el modelo y los parámetros vigentes.

## Reglas
1. Celular primero: 390 px, objetivos táctiles ≥ 44 px, contraste AA, texto grande.
2. Sin llaves ni datos sensibles en el repo (es público). `.dev.vars` está en `.gitignore`.
3. Botones de mapa abren Google Maps o Apple Maps con la dirección exacta.
4. Verificar antes de entregar: abrir la página local, sin errores en consola, probar la ubicación simulada.
5. Publicar solo con aprobación de Isra.

## Entrego a
- **Gaviota:** qué cambió, cómo verlo (comando y URL), qué no verifiqué.

## Bitácora
| Fecha | Qué | Lección |
|---|---|---|
| 2026-12-28 | Gastos blindados: historial por cambio, copia diaria, unión celular+servidor, recuperar borrados, copia CSV. | Un solo registro en KV con leer-modificar-escribir puede pisar datos: cada celular debe ser réplica y volver a subir lo que falte. |
| 2026-12-28 | Barra flotante de vidrio (Hoy · Mapa · Claude · Baños · Gastos), FAB «＋ Gasto», look iOS, auto dentro del mapa. | Isra pide maqueta antes de construir; el look va en un bloque final de CSS para poder quitarlo sin tocar lo demás. |
| 2026-12-28 | Botón 🚗 para marcar dónde quedó el auto (`/auto` en el Worker, marcador en el mapa). | Para marcar un punto no sirve la última ubicación guardada: pedir una nueva y fallar con aviso si no llega. |
| 2026-12-28 | Punto azul en capa propia y «Dónde estoy»; baños en vivo con Overpass; Claude con ubicación fresca, búsqueda web y enlaces. | Leaflet: no llamar `getBounds()` antes de fijar la vista (`_loaded`). El punto azul no se repintaba si la ubicación llegaba con el mapa abierto. |
| 2026-12-28 | Ubicación automática en cada apertura y al volver a la app; reintento con baja precisión. | En iOS `permissions.query` casi nunca dice «granted»: no usarlo como compuerta para pedir la ubicación. |
| 2026-12-28 | Palomita de hecho: `hechas.js` + `/hechas` en el Worker; el nodo de la línea de tiempo es botón. | El nodo mide 22 px: zona de toque de 44 px con `::after`; probar con `tap` real que no abra la ficha. |
| 2026-12-28 | `gastos.js` + `/gastos` en el Worker (mezcla por id y fecha de cambio, cola sin señal). | Módulo aparte en vez de engordar `app.js`; probar con `wrangler dev` local y dos pestañas. |
| 2026-12-20 | Quitado «Instalar» del menú; Claude como botón fijo abajo a la derecha. | Isra prefiere accesos fijos a la vista antes que entradas en el menú. |
| 2026-12-20 | SW v13 (tope 4 s, Leaflet y fuentes guardadas, mosaicos vistos), plan guardado en localStorage, hoja Instalar, marcador 🏠. | El aviso «Sin internet» ensanchaba la cabecera: probar a 390 px con el aviso visible. |
| 2026-12-20 | Contraseña también en `/pregunta` y `/editar` (cabecera X-ACCESO, secreto ACCESO); desplegado y probado en producción. | Desplegar el Worker antes que la página para no romper CORS. |
| 2026-12-20 | Hoja de ficha, acciones Agregar/Otro día/Quitar con PIN y Deshacer, barra inferior, chat por lugar con web search, contraseña con SHA-256, campo `ficha`. | Un CSS posterior pisó el aviso urgente (rojo sobre rojo): revisar capturas a 390 px. |
| 2026-12-20 | Botón 🚻, capa de baños e «Ir a casa» en el mapa; accesos a Cambiar el plan; «listo» para todos en Antes; alternativas del mismo hueco; Claude sabe la fecha de hoy; deploy del Worker y Pages. | `goto` con solo cambio de hash no recarga; la KV local cambia al cambiar el id; KV remota tarda ~1 min en propagar. |
| 2026-12-20 | Página estática, motor.js con pruebas, Worker /editar /pregunta /plan, mapa Leaflet, service worker. | Una clase CSS repetida (.marca) rompió la cabecera; el SW debe revalidar también el HTML. |
| 2026-12-20 | Creado con la arquitectura propuesta. | — |
