<!-- Foto del presente. Gaviota lo REESCRIBE completo al cerrar cada sesión; el historial va a las bitácoras y a git. -->

# Dónde quedamos

**Hoy:** 2026-12-20 · **Faltan 8 días** para el viaje (28 dic).

## Qué hay
- `CLAUDE.md` con todo el viaje y las decisiones de Isra.
- Gaviota y sus dos especialistas (`docs/agents/`), skill `/gaviota` y hook que lo recuerda en cada mensaje.
- `scripts/version.mjs`, `package.json` (0.1.0) y `CHANGELOG.md`.
- Repositorio git propio en esta carpeta (sin commits todavía). Aún no existe el repo `california-2027` en GitHub.
- `referencia/`: dos prototipos de votación (solo de estilo y contenido).

## Lo que espera a Isra
- Mañana **21 dic**: abren el I-94 (30 USD por persona, los 6) y el check-in en línea del vuelo de ida.
- Silla de auto para Diego y confirmar la renta del auto (dónde y a qué hora).
- Aprobar la 1.ª versión de la página antes de publicarla.

## Próximos pasos (propuesta de Gaviota)
1. **1.ª versión local**: plan por día + lista curada con coordenadas + botones de mapa + sugerencias por cercanía.
2. Crear el repo público `california-2027` en GitHub y publicar en GitHub Pages (con aprobación de Isra).
3. Sacar la llave de Claude en Chrome (Isra la crea y la paga) y montar el Worker: chat + edición en vivo.

## Decisiones de Isra vigentes
En `CLAUDE.md` § «Decisiones tomadas».

## Cómo trabajar
- Commit solo cuando Isra lo pida, sin atribución de IA; antes `node scripts/version.mjs mayor|medio|bajo "…"`.
- Publicar solo con su aprobación.

## Trampas vivas
- Repo público: revisar el diff antes de cada commit (nada de reservaciones, llaves, PIN ni teléfonos personales).
- La carpeta padre `~/Documents/GitHub` también es un repo git sin commits; este proyecto tiene el suyo propio.
