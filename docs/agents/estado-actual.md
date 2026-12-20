<!-- Foto del presente. Gaviota lo REESCRIBE completo al cerrar cada sesión; el historial va a las bitácoras y a git. -->

# Dónde quedamos

**Hoy:** 2026-12-20 · **Faltan 8 días** para el viaje (28 dic). **Publicado** (versión 0.3.0).

## Qué hay en vivo
- **Página:** https://isramoralesv.github.io/california-2027/ (repo público `isramoralesv/california-2027`, GitHub
  Pages desde `main`). Un día por pantalla, ☰ (Mapa del día, Agregar/cambiar/quitar, Antes de salir, Datos).
- **Worker:** https://california-2027.nido-fiel-server.workers.dev (Cloudflare, KV `california-2027-datos`
  id `e36cd071…`, secreto `ANTHROPIC_API_KEY` puesto; **falta el secreto `PIN`**, lo pone Isra).
  El plan vivo está en la KV (`plan`); `datos/plan.json` es la base. Si se edita `plan.json` a mano, subirlo con
  `npx wrangler kv key put plan --binding DATOS --path ../datos/plan.json --remote` (pisa cambios hechos en la página).
- **Cambiar el plan con Claude:** botón ✏️ Cambiar junto a «El plan», «＋ Agregar algo a este día», ✏️ en cada bloque y
  la entrada del menú. Claude propone, Isra acepta con PIN, todos lo ven en ≤ 60 s. Deshacer existe en el Worker.
- **Baños:** botón 🚻 flotante siempre visible (los 4 más cercanos y «Ver en el mapa»), todos en el mapa (61) con
  «Solo baños», «🚻 Baño cerca» en cada parada, y Claude los menciona siempre.
- **Mapa:** botón «🏠 Ir a casa» (Google Maps a la dirección de la casa).
- **CBX y seguro:** boleto Family Round Trip Pack 6P (28 dic / 4 ene) y seguro médico Panamerican, marcados «Listo» en
  Antes de salir. Números en `privado/reservaciones.md` (fuera de git).
- **Llave de Claude:** `california-2027`, espacio Default de la org «Crad» en Claude Console, vence 19 ene 2027.
  Límite 40 consultas/día. Copia local en `worker/.dev.vars` (ignorado).

## Lo que espera a Isra
1. **Poner su PIN:** Terminal → `cd ~/Documents/GitHub/viaje-california/worker && npx wrangler secret put PIN`.
2. Probar la página en su celular y compartir el enlace con la familia (WhatsApp).
3. **21 dic:** I-94 de los 6 y check-in del vuelo de ida.
4. Minivan de 7 plazas (Avis CBX u otra) — «al final lo vemos».
5. Cena de Año Nuevo: escoger entre las 4 opciones del 31 dic.
6. Revisar en el voucher del seguro a quiénes cubre y el teléfono de asistencia.

## Qué sigue (Gaviota)
- Tras el PIN: probar en la página publicada aceptar un cambio y deshacer.
- Pulir: decir «Siguiente» en lugar de «Ahora» antes de llegar; 33 baños quedaron `verificado: false` (ver nota de cada uno).
- Avisos de baños: Mission Bay abierto solo hasta fin de 2026; Living Coast cierra lunes y martes.
