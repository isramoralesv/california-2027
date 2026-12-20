<!-- Foto del presente. Gaviota lo REESCRIBE completo al cerrar cada sesión; el historial va a las bitácoras y a git. -->

# Dónde quedamos

**Hoy:** 2026-12-20 · **Faltan 8 días** para el viaje (28 dic). Nada publicado todavía.

## Qué hay (local)
- **Página** (`index.html`, `app.js`, `motor.js`, `estilos.css`, `sw.js`): un día por pantalla, menú ☰ (Mapa del día a
  pantalla completa, Antes de salir, Datos del viaje), sugerencias cercanas por ubicación, funciona sin señal.
- **Plan inteligente** (`motor.js`, 9 pruebas en `pruebas/`): con hora y ubicación recorre lo movible, marca «Ya no
  alcanza» con alternativas cercanas, avisa si van tarde a algo fijo (solo vuelos y CBX). Las alternativas
  (`alternativa: true`) no empujan al resto; los bloques `traslado` son el camino mismo.
- **Claude** por el Worker (`worker/`): `/editar` (modo replanear o editar: agregar, mover, quitar, con días completos
  en JSON validado), `/pregunta`, `/plan` (GET/PUT con PIN, deshacer). Opus 5.5 con respaldo automático, caché del
  plan, límite de 40 consultas al día. Probado local con llave falsa (errores controlados).
- **Datos**: `datos/plan.json` (casi todo como «sugerencia»; fijo solo llegada/salida), `datos/sitios.json` (18 sitios
  con coordenadas y `cierra`), `datos/lugares.json` (74 lugares, 12 zonas).
- Commit `4bd08a9` (0.1.0) solo tiene el contexto y Gaviota; todo lo demás está sin commit.

## Lo que espera a Isra
- **Llave de Claude**: abrió console.anthropic.com; debe crearla, cargar saldo y pegarla con `pbpaste` en
  `worker/.dev.vars` (nunca en el chat). Después probar Claude real en local.
- **Minivan**: la ve al final (rentadoras dentro de CBX: Avis confirma minivanes; Budget, Hertz, Sixt).
- **Año Nuevo**: 4 alternativas como sugerencias (Living Coast 6–9 PM, Gaylord + ice!, fuegos de SeaWorld 9 PM gratis
  desde Mission Bay, en casa).
- Elegir PIN de Isra; aprobar publicar (crear KV, `wrangler deploy`, repo `california-2027` y GitHub Pages).
- 21 dic: I-94 (los 6) y check-in del vuelo de ida.

## Próximos pasos
1. Probar `/editar` y `/pregunta` con la llave real.
2. Con aprobación: KV `california-2027-datos`, `wrangler deploy`, secretos `ANTHROPIC_API_KEY` y `PIN`, poner la URL en
   `WORKER_PROD` de `app.js`.
3. Con aprobación: repo público y GitHub Pages; probar en el celular de Isra.

## Cómo probar en local
- Página: `python3 -m http.server 8642 --bind 127.0.0.1` y abrir `http://127.0.0.1:8642/`.
- Worker: `cd worker && npx wrangler dev --port 8787 --ip 127.0.0.1 --local` (PIN de prueba en `.dev.vars`).
- Simular hora y lugar: `?simular=2027-01-03T14:30&pos=33.5017,-117.6631#2027-01-03`.
- Pruebas del motor: `node --test pruebas/motor.test.mjs`.

## Trampas vivas
- Repo público: revisar el diff antes de cada commit (nada de reservaciones, llaves, PIN ni teléfonos personales).
- El service worker viejo puede servir archivos viejos al probar: en Playwright, desregistrar y borrar cachés.
- No correr el PUT del plan al Worker en paralelo con una prueba de la página (carrera).
- `.marca` es la cabecera; los puntos del mapa usan `.punto-mapa`.
- La casa no tiene coordenadas en el repo: el motor usa el centro de los lugares de Chula Vista.
