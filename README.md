# Bitácora

App de viajes para el móvil: plan por días, gastos y presupuesto, fotos y vídeos, mapa, guía del destino, maleta, notas, documentos, buscador de vuelos y alojamiento, y asistentes de IA.

Es una aplicación web instalable (PWA). Funciona en iPhone y Android, sin tienda de aplicaciones, y se abre sin conexión.

## Ponerla en marcha

1. En GitHub, abre **Settings → Pages** y en **Source** elige **GitHub Actions**. Solo hace falta una vez.
2. En la pestaña **Actions**, abre **Publicar** y pulsa **Run workflow** (o **Re-run jobs** si ya hay una ejecución fallida).
3. Abre en el móvil la dirección que aparece al terminar.
4. Instálala. En iPhone, desde Safari: **Compartir → Añadir a pantalla de inicio**. En Android, desde Chrome: menú **⋮ → Instalar aplicación**.

Si la publicación falla con un aviso sobre reglas del entorno `github-pages`, añade la rama en **Settings → Environments → github-pages → Deployment branches**.

## Preparar un viaje

Al crear un viaje se pone el destino, las fechas, el presupuesto y unos apuntes con lo que se quiere hacer. **Crear y buscar todo** encuentra vuelo y alojamiento dentro del presupuesto, elige qué ver, lo reparte por días y hace la maleta.

El resultado queda en la pestaña **Preparar**. Desde ahí se cambia por otra opción, se abre la web donde se compra y se marca como reservado. Una búsqueda nueva no toca lo reservado ni lo que se haya editado a mano.

## Asistentes de IA

**Sin clave**, Bitácora prepara la pregunta con los datos del viaje y se abre en la app de Claude, donde cuenta como uso normal del plan (Pro incluido). La respuesta se queda en Claude.

**Con clave**, contestan dentro de Bitácora y pueden guardar cosas en el viaje.

Usan la API de Claude con tu clave, que se crea en la [consola de Claude](https://platform.claude.com/settings/keys) y se pega en **Ajustes**. Los planes Max, Ultra y Team incluyen [crédito mensual de API](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers): se activa en `claude.ai/settings/billing` vinculando la consola donde está la clave. Con los planes Free y Pro hay que comprar saldo en la consola. Una app externa no puede gastar el uso normal de la suscripción.

En modo **Automático**, Haiku clasifica cada pregunta y la app usa lo más barato que la resuelva bien (`src/lib/models.ts`):

| Pregunta | Modelo | Esfuerzo |
| --- | --- | --- |
| Sencilla: frases, apuntar gastos, datos del viaje | Haiku 5.5 | bajo |
| Consulta: precios, vuelos, zonas, horarios | Haiku 5.5 | medio |
| Compleja: itinerarios, presupuesto entero, visados, salud | Sonnet 5.6 | medio |

Debajo de cada respuesta se ve el modelo y el coste aproximado, y se puede repetir con un modelo mejor. En Ajustes se puede fijar un modelo.

La clave se guarda en el móvil, solo se envía a la API de Anthropic y no se incluye en las copias de seguridad. No la escribas nunca en este repositorio.

## Tus datos

Viajes, fotos, vídeos y documentos se guardan en el propio móvil. No hay servidor ni cuenta. Si se borra la app, se pierden: en **Ajustes → Tus datos** puedes descargar una copia y restaurarla en otro móvil.

Los servicios externos reciben solo lo necesario para responder: el nombre o las coordenadas de un sitio, las monedas que conviertes, al preparar un viaje la ruta, las fechas, el número de viajeros y el tope por noche (Kiwi.com y trivago) y, si usas los asistentes, tus mensajes, los adjuntos y los datos del viaje abierto.

## Límites

- No reserva ni paga. Encuentra las opciones y abre la web donde se compran.
- Los precios son los del momento de la búsqueda y cambian a menudo: hay que confirmarlos antes de comprar.
- Las horas de las visitas son orientativas. No se conocen los horarios de cada sitio.
- Vuelos y alojamiento salen de los servicios públicos que [Kiwi.com](https://mcp.kiwi.com) y [trivago](https://mcp.trivago.com) ofrecen para asistentes de IA. Podrían cambiar o dejar de funcionar, y las condiciones de Kiwi.com no permiten el uso comercial: esta app es para uso personal.
- No sincroniza entre móviles. Para pasar los datos se usa la copia de seguridad.

## Desarrollo

```bash
npm install
npm run dev      # servidor local
npm test         # pruebas
npm run build    # compila en dist/
```

React, TypeScript y Vite. Los datos se guardan en IndexedDB (`src/lib/db.ts`), la preparación automática en `src/lib/autoplan.ts` y `src/lib/prices.ts`, los asistentes en `src/lib/agents.ts` y los tres aspectos en `src/styles.css`.

## Fuentes

Precios de vuelos de [Kiwi.com](https://www.kiwi.com) y de alojamiento de [trivago](https://www.trivago.com). Mapas y direcciones de [OpenStreetMap](https://www.openstreetmap.org/copyright) (ODbL). Tiempo de [Open-Meteo](https://open-meteo.com/) (CC BY 4.0). Textos y fotos de Wikipedia y Wikivoyage (CC BY-SA). Cambio de moneda de [Exchange Rate API](https://www.exchangerate-api.com) y [Frankfurter](https://frankfurter.dev). Aeropuertos de [OurAirports](https://ourairports.com) (dominio público).
