# Viaje familiar a California — contexto del proyecto

Proyecto de Isra: una página web para compartir con su familia el plan del viaje
del 28 de diciembre de 2026 al 4 de enero de 2027. Este archivo junta todo lo
decidido hasta ahora en la conversación con Claude.

## Empieza aquí

> **Toda respuesta en este proyecto es como Gaviota**, aunque Isra no escriba `/gaviota`: **cada respuesta empieza con
> «Soy Gaviota y …»**, sigue el mandato de `docs/agents/gaviota.md` y cierra con qué quedó, cómo verlo, qué no
> verificaste y **las decisiones de Isra con AskUserQuestion (opción múltiple), nunca en texto**. Un hook
> (`.claude/hooks/gaviota.sh`) lo recuerda en cada mensaje.

Antes de cualquier petición no trivial:
1. Lee `docs/agents/estado-actual.md`: dónde quedamos y qué sigue.
2. Lee `docs/agents/gaviota.md`: quién es Gaviota, su equipo y cómo trabaja.
3. Abre solo el especialista del tema (`plan-lugares.md` o `desarrollo.md`).

Al cerrar la sesión, Gaviota reescribe `estado-actual.md` y la bitácora de quien participó.

## Cómo trabajar con Isra
- Instrucciones y comandos siempre para macOS (zsh, Homebrew).
- Preguntas **en opción múltiple** (AskUserQuestion), recomendación primero, máx. 4, una decisión por pregunta.
- Español de México.
- Commit y push **solo cuando Isra lo pida**, **sin atribución de IA** (sin `Co-Authored-By`). Cada commit sube la
  versión con `node scripts/version.mjs mayor|medio|bajo "qué cambió"` (anota en `CHANGELOG.md`).
- Publicar (GitHub Pages o `wrangler deploy`) solo si Isra lo pidió o lo aprobó en esa petición.
- **Nunca borrar nada** (instrucción de Isra, 28 dic): ni datos, ni archivos, ni registros, sin que él lo pida de forma
  explícita. **Los gastos son su único respaldo:** en el Worker y en la página solo se marcan como borrados, jamás se
  eliminan; antes de tocar la KV `gastos` se hace copia (`gastos:respaldo:*`), y esas copias y el historial
  `gasto:<id>:<mod>` no se borran ni se pisan. Tampoco pisar la KV con `wrangler kv key put gastos`.
- El repo es **público**: nunca códigos de reservación, llaves, PIN, teléfonos personales ni pasaportes.

## Lo que se quiere construir
Una web app limpia y fácil, más simple que los prototipos de `referencia/`:

1. **Un día por pantalla**, con navegación entre días.
2. **Arriba: lo confirmado** del día (horarios, lugar, dirección, enlaces a mapa).
3. **Abajo: sugerencias según la ubicación** del celular de quien la consulta
   (restaurantes, parques, baños, cafés, cosas para un niño de 4 años),
   ordenadas por cercanía y actualizadas al moverse.
4. **"Pregúntale a Claude"**: preguntas libres que la API de Claude responde
   sabiendo el plan del día y la ubicación.
5. **Tiempo real**: por definir (ver Decisiones pendientes).

### Arquitectura propuesta
- **GitHub Pages** para la página: gratis, la familia no necesita cuenta, permite
  geolocalización (HTTPS) y fotos reales.
- **Cloudflare Worker** (u otra función serverless) como intermediario que guarda
  la llave de la API de Claude. La llave nunca va en el código de la página.
  Ponerle un límite diario de uso.
- **API de Claude** para el chat (y opcionalmente para sugerencias en vivo).
- Las páginas de Claude (artifacts) no sirven para esto: bloquean la ubicación del
  celular y exigen cuenta de Claude para guardar datos.

### Decisiones tomadas (20 dic 2026)
1. Sugerencias cercanas: **ambas**. Lista curada con coordenadas (funciona sin
   señal) + botón para que Claude busque en vivo.
2. Tiempo real: **ambas**. Sugerencias según la ubicación + Isra edita el plan
   durante el viaje y todos lo ven al momento.
3. Llave de la API de Claude: hay que sacarla en console.anthropic.com
   (Isra pidió hacerlo desde Chrome). La llave va directo al secreto del
   Worker; nunca a un archivo ni al código.
4. Repositorio: **california-2027** (usuario `isramoralesv`), **público**, con
   la página en **GitHub Pages** (isramoralesv.github.io/california-2027).
   Cloudflare solo para el Worker (llave de Claude, límite diario y el plan
   editable en vivo). Isra ya tiene cuenta de Cloudflare: solo tocar recursos
   con nombre `california-2027*`, nunca los de otros proyectos (CRAD, Nido,
   Balloons by Clau).
5. Dirección de la casa: **completa** en la página, con botón a mapa.
   Aun así, nada de códigos de reservación, teléfonos personales ni pasaportes.
6. Isra quiere un coordinador al estilo de Helio (balloons_byclau) y Simón
   (nido): skill + hook + `docs/agents/`.

7. **Plan inteligente** (20 dic): la página compara hora y ubicación con el plan,
   recorre lo movible si van atrasados, marca lo que ya no alcanza y propone
   algo cercano que sí quepa; lo pendiente se puede pasar a otro día.
   Dos niveles **desde ya**: reglas en el celular (sin señal, gratis) +
   botón «Replanear con Claude». **Isra acepta el cambio con PIN y todos lo
   ven** (Worker + KV). **Solo vuelos y CBX son fijos**; todo lo demás se
   puede mover (Isra no quiso fijar siesta, comida ni luz del día).

8. **Mapa interactivo** por día (20 dic): paradas del plan numeradas, lugares
   cercanos y la ubicación del celular (Leaflet + OpenStreetMap).
9. **Desayunos en casa** (20 dic), salvo el 28 (la casa se entrega a las 3 PM).
   **Súper cada ~3 días**: 28 dic en la noche, 31 dic temprano y 3 ene opcional.
10. **Cena de Año Nuevo**: quieren cenar fuera si encuentran algo apto para
    Diego; si no, en casa. Está en investigación.
11. **Renta de auto**: Isra no encuentra en CBX; se investiga. Son 6 con silla
    para Diego → minivan de 7 plazas.

12. **Entrada por persona y apartado privado** (29 dic): cada quien entra con su propia contraseña (la revisa el Worker);
    la de Isra también autoriza cambiar el plan (ya no hay PIN). Isra y Carla tienen un apartado privado de compras que
    nadie más ve. Contraseñas, presupuestos y montos **nunca** van al repo: viven como secretos y datos del Worker.

### Prioridad por fechas
El viaje empieza el 28 dic. Primera versión (plan por día + lista curada)
lo antes posible; después Claude y la edición en vivo.

## Viajeros
6 personas: 5 adultos y Diego, de 4 años.
Israel (Isra), Carla, Diego, Ezequiel, Fernando y Guadalupe.
Viajan en dos reservaciones de Viva Aerobus.

## Vuelos (Viva Aerobus)
- **Ida:** lunes 28 dic 2026, VB 1232. MEX (AICM Terminal 1, mostradores en
  puerta 5) 5:00 AM → TIJ 6:38 AM. Duración 3 h 38 min.
- **Regreso:** lunes 4 ene 2027, VB 5070. TIJ 7:32 PM → NLU (AIFA) 12:46 AM
  del martes 5. Llega al AIFA, no al AICM.
- Los códigos de reservación están en `privado/reservaciones.md` (fuera de git).
  **Nunca ponerlos en la página ni en el repo público.**
- Incluye 1 artículo personal y 15 kg documentados. Check-in en línea 7 días antes.
- Seguro de viaje y protección por imprevistos de Viva: +52 55 9302 9670.

## Hospedaje y cruce
- Casa: **712 Colorado Avenue, Chula Vista, CA 91910**, del 28 dic al 4 ene.
- Cruzan por **CBX** (Cross Border Xpress) ida y vuelta: **ya comprado** el
  Family Round Trip Pack 6P (28 dic y 4 ene), con seguro médico Panamerican del
  28 dic al 4 ene. Número de boleto y de orden en `privado/reservaciones.md`;
  el QR y el voucher están en el correo de Isra. CBX abre 24 h.
- El 4 de enero, estar en CBX como a las 4:00 PM.
- Renta de auto: por confirmar (dónde y a qué hora).

## Pendientes antes de salir
- I-94 de los 6: en línea desde el 21 dic en i94.cbp.dhs.gov (o app CBP One).
  30 USD por persona; pagar al momento; llevar comprobante. Necesario para ir a
  más de 25 millas de la frontera (Los Ángeles, Julian, Laguna Beach, Carlsbad).
- Check-in en línea del vuelo de ida: desde el 21 dic.
- Silla de auto para Diego (obligatoria en California a su edad).

## Restricciones y gustos
- Plan familiar con un niño de 4 años: trayectos cortos, siestas, nada de días
  largos seguidos.
- **Solvang descartado** por el tiempo de manejo.
- Ya conocen San Diego (lo vieron en un día). Quieren al menos un día en
  Los Ángeles y pueblitos cercanos.
- Un día de compras en outlets, de preferencia con Nordstrom Rack.

## Plan actual por día (borrador)
| Día | Plan |
|---|---|
| Lun 28 | Vuelo 5:00 AM, llegada 6:38, CBX y auto ~7:30. Desayuno, Bayfront de Chula Vista (o desfile del Holiday Bowl, ver eventos). Entrada a la casa ~3 PM y siesta. Tacos cerca. |
| Mar 29 | Compras en Las Americas Premium Outlets desde las 10 AM. Atardecer en Coronado opcional. |
| Mié 30 | Julian: salir 8:30 AM, mina antigua, pay de manzana, bajar antes de oscurecer. Ropa abrigadora. |
| Jue 31 | Sesame Place San Diego (10 min de la casa) y cena de Año Nuevo en casa. |
| Vie 1 | Mañana libre; focas en La Jolla en la tarde. |
| Sáb 2 | Los Ángeles: salir 6:30 AM. Observatorio Griffith, Paseo de la Fama, muelle de Santa Monica. Regreso ~7 PM. |
| Dom 3 | Misión de San Juan Capistrano y Laguna Beach; empacar en la tarde. |
| Lun 4 | Salida de la casa, últimas compras en Las Americas (10 AM–2 PM), entregar auto, CBX 4 PM, vuelo 7:32 PM. |

Alternativas que se manejaron en la votación: zoológico de San Diego (Jungle Bells),
SeaWorld, LEGOLAND + Carlsbad Village, Temecula, Disneyland, Universal Studios,
Coronado, Old Town, Balboa Park, Birch Aquarium, Oceanside.

## Eventos de temporada en sus fechas
- **28 dic:** desfile de globos del Holiday Bowl en el malecón del centro. Un
  Confirmado en holidaybowl.com: **desfile 8:00 AM** (carrera de 5 km 7:45 AM),
  calles cerradas 6:30–11:45 AM. Choca con la llegada (CBX ~7 AM).
  Poco estacionamiento: mejor transporte público o de aplicación.
  Partido del Holiday Bowl a las 2:00 PM.
- **27 dic – 3 ene:** Sesame Place San Diego abierto con "A Very Furry Christmas".
- **31 dic:** Año Nuevo infantil en LEGOLAND; fiesta familiar con fuegos
  artificiales en SeaWorld.
- **1 ene:** Desfile de las Rosas en Pasadena, 8–10 AM.
- **1–3 ene:** Floatfest en Pasadena (carros del desfile de cerca). Encaja con
  el día de Los Ángeles.
- **Hasta 3 ene:** Winter Wonder en Belmont Park, Lightscape en el Jardín
  Botánico, Jungle Bells en el zoológico, celebración navideña en SeaWorld.
- **Diciembre:** luces navideñas en la misión de San Juan Capistrano (solo diciembre).

## Outlets
- **Las Americas Premium Outlets** (recomendado): 4211 Camino de la Plaza,
  San Diego. Lunes a domingo 10 AM–8 PM. 15 min de la casa, sin I-94, más de
  150 tiendas, área de juegos. Nordstrom Rack sin confirmar en su directorio.
- **Nordstrom Rack Mission Valley**: 1640 Camino Del Rio N, San Diego.
  Confirmado. Junto a Fashion Valley. 20 min.
- **Carlsbad Premium Outlets**: 5620 Paseo Del Norte, Carlsbad. L–J 10–7,
  V–S 10–8, D 11–7. 50 min, requiere I-94.

## Carpeta `referencia/`
- `votacion-en-claude.html`: prototipo de votación en tiempo real hecho como
  página de Claude (usa la base de datos de Claude; requiere cuenta).
- `votacion-whatsapp-github.html`: prototipo para GitHub Pages con fotos de
  Wikipedia y votos enviados por WhatsApp.

Son referencia de contenido y estilo (colores mar y atardecer, fuente Sora +
Nunito Sans), no la base del código nuevo.
