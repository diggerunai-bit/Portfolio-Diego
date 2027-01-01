# Bitácora

App de viajes para el móvil: plan por días, gastos y presupuesto, fotos y vídeos, mapa, guía del destino, maleta, notas, documentos, buscador de vuelos y alojamiento, y asistentes de IA.

Es una aplicación web instalable (PWA). Funciona en iPhone y Android, sin tienda de aplicaciones, y se abre sin conexión.

## Ponerla en marcha

1. En GitHub, abre **Settings → Pages** y en **Source** elige **GitHub Actions**. Solo hace falta una vez.
2. En la pestaña **Actions**, abre **Publicar** y pulsa **Run workflow** (o **Re-run jobs** si ya hay una ejecución fallida).
3. Abre en el móvil la dirección que aparece al terminar.
4. Instálala. En iPhone, desde Safari: **Compartir → Añadir a pantalla de inicio**. En Android, desde Chrome: menú **⋮ → Instalar aplicación**.

Después se actualiza sola al abrirla. Si ya la estabas usando, sale un aviso con el botón **Actualizar**. En **Ajustes → Versión de la app** se ve cuál tienes y se puede buscar otra.

Si la publicación falla con un aviso sobre reglas del entorno `github-pages`, añade la rama en **Settings → Environments → github-pages → Deployment branches**.

## Preparar un viaje

Al crear un viaje se pone el destino, las fechas, el presupuesto y unos apuntes con lo que se quiere hacer. **Crear y buscar todo** compara cómo llegar (avión, tren, autobús y coche), encuentra alojamiento dentro del presupuesto, elige qué ver, lo reparte por días y hace la maleta.

- **Fechas flexibles**: dices cuántas noches y el calendario marca cada día con €, €€ o €€€ según lo que cuesta salir ese día, contando vuelo y alojamiento. Debajo, cada semana con su precio y cuál es la más barata y la más cara. También se pueden poner fechas exactas. Esos precios son orientativos: suman el vuelo más barato de cada día en Kiwi.com y, por semanas, el alojamiento de trivago que encaja con el nivel y el presupuesto del viaje. Al tocar un día se hace la búsqueda de verdad y se enseña su total; si el viaje se crea en los diez minutos siguientes, sale a ese mismo precio.
- **Presupuesto**: una cifra, con cuatro niveles, o **Lo más barato posible**. Con esta segunda opción solo cuenta el precio. Primero, el vuelo, tren o autobús que menos cueste: mira todos los aeropuertos a los que se puede ir por carretera, tanto cerca de casa como del destino, aunque la vuelta sea por otro, y suma lo que cuesta ir si no son los de siempre. Después, la cama más barata entre trivago y lastminute.com, en el destino y, si el vuelo deja lejos, también junto al aeropuerto. La ida y la vuelta se compran por separado cuando así se ahorran al menos 5 € por persona. Con el precio ya calculado mira las mismas noches saliendo hasta tres días antes o después y, si se ahorra de verdad (10 € o un 5 %), lo ofrece con su precio comprobado: las fechas solo cambian si se toca. El tope es opcional, pero si se pone no se pasa nunca: lo que no cabe no entra en el plan y se dice cuánto falta. Además busca al menos una actividad para cada día: free tours, en los que cuenta 10 € de voluntad por persona, y actividades de pago de hasta 25 €, con buena nota, las más baratas primero y a horas que caben entre la llegada y la vuelta. Donde no hay, quedan los sitios que ver.
- **Cómo ir**: con «Da igual» propone lo que mejor equilibra precio y tiempo para el nivel del viaje. También se puede fijar avión, tren, bus o coche. Se sale de la ciudad puesta en Ajustes o, si no hay, de la del aeropuerto.
- **Qué planes**: «Mezcla» reserva más o menos uno de cada tres días enteros para una ruta señalizada; «Naturaleza», todos los que pueda, y completa con parajes cercanos. Las rutas difíciles se enseñan, pero no se añaden solas.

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

La clave se guarda en el móvil, solo se envía a la API de Anthropic (la de YouTube, a Google) y no se incluye en las copias de seguridad. No la escribas nunca en este repositorio.

## Tus datos

Viajes, fotos, vídeos y documentos se guardan en el propio móvil. No hay servidor ni cuenta. Si se borra la app, se pierden: en **Ajustes → Tus datos y copias** puedes descargar una copia y restaurarla en otro móvil.

Los servicios externos reciben solo lo necesario para responder: el nombre o las coordenadas de un sitio, las monedas que conviertes, al preparar un viaje la ruta, las fechas, el número de viajeros y el tope por noche (Kiwi.com, lastminute.com y trivago), el destino, las fechas y cuántos sois si buscas lo más barato (GuruWalk), las coordenadas de salida y llegada y la fecha (Transitous y el servidor de rutas de OpenStreetMap), las de casa y el destino para saber qué aeropuertos quedan cerca por carretera, si buscas lo más barato (el mismo servidor de OpenStreetMap), las del destino si se piden rutas de montaña (Private.coffee), el destino, el aeropuerto, el mes, las noches y cuántos sois al abrir el calendario (Kiwi.com y trivago) o al comparar con unos días antes y después (también lastminute.com), el nombre del destino si conectas YouTube (Google) y, si usas los asistentes, tus mensajes, los adjuntos y los datos del viaje abierto.

## Límites

- No reserva ni paga. Encuentra las opciones y abre la web donde se compran.
- Los precios son los del momento de la búsqueda y cambian a menudo: hay que confirmarlos antes de comprar.
- **Los precios de tren, autobús y coche son estimaciones** por kilómetro: ninguna compañía los publica en abierto. Tren, según el precio medio de la alta velocidad que da la CNMC; autobús, según tarifas habituales de larga distancia; coche, solo gasolina (6,5 l/100 km a 1,5 €/l), sin peajes. Fuera de España pueden alejarse más.
- Los horarios de tren y autobús son los que publica cada compañía. Puede faltar alguna. Se conocen unos tres meses antes: para fechas más lejanas se enseña el mismo día de otra semana, y se avisa.
- Las rutas de montaña salen de OpenStreetMap. Distancia, desnivel, tiempo y dificultad son orientativos y no se sabe si un camino está cortado o nevado: hay que mirarlo antes de salir. El servidor que las busca es gratuito y a ratos está lleno: la app sigue intentándolo por detrás y las añade cuando contesta.
- Las horas de las visitas son orientativas. No se conocen los horarios de cada sitio.
- Los vuelos se buscan a la vez en Kiwi.com y lastminute.com, en todos los aeropuertos cercanos al destino, y del mismo vuelo se queda el que lo vende más barato. Entre los dos cubren cientos de aerolíneas, también de bajo coste, pero ningún buscador las tiene todas: hay enlaces para comparar en Google Flights, Skyscanner y Kayak.
- Los hoteles de lastminute.com no tienen enlace propio: al tocar «Preparar la reserva», la app vuelve a mirar el precio y pide una página de pago, que se abre con un segundo toque. No se manda ningún dato personal ni se paga nada hasta esa página. El precio de su listado es orientativo, así que solo se enseñan los que se han confirmado por habitación, y no se ofrecen las camas en dormitorios solo para mujeres o solo para hombres.
- Con lo más barato posible se miran aeropuertos a un máximo de 400 km por carretera de casa y 200 km del destino (600 y 300 en vuelos largos), hasta 20 por lado. El traslado normal del aeropuerto a la ciudad decide entre dos vuelos parecidos, pero no se suma al precio. Lo que cuesta ir a los demás es una estimación, igual que ir y venir si la cama queda lejos.
- TikTok no deja que otras aplicaciones busquen vídeos: se abre su buscador con la búsqueda hecha. YouTube sí, con una clave gratuita de Google (**Ajustes → Vídeos de YouTube**); sin ella se abre YouTube con los más vistos primero. Los datos de YouTube se borran a los 30 días.
- Vuelos y alojamiento salen de los servicios públicos que [Kiwi.com](https://mcp.kiwi.com), [lastminute.com](https://technology.lastminute.com/mcp) y [trivago](https://mcp.trivago.com) ofrecen para asistentes de IA, y las actividades, del de [GuruWalk](https://ai.guruwalk.com/docs/walkers). Podrían cambiar o dejar de funcionar, y las condiciones de Kiwi.com no permiten el uso comercial, igual que [Transitous](https://transitous.org/api/): esta app es para uso personal.
- No sincroniza entre móviles. Para pasar los datos se usa la copia de seguridad.

## Versión de ordenador

La misma app, con barra lateral, el mapa junto al plan y atajos (Ctrl + 1…5 cambia de apartado, Ctrl + N crea un viaje). `npm run instalador` deja el instalador de Windows en `instalador/`, y `npm run escritorio` la abre sin instalar. La ventana está en `electron/` y lo que cambia en pantallas anchas, en `src/desktop.css`. Los viajes no se comparten con el móvil: se pasan con una copia desde Ajustes.

## Desarrollo

```bash
npm install
npm run dev      # servidor local
npm test         # pruebas
npm run build    # compila en dist/
```

React, TypeScript y Vite. Los datos se guardan en IndexedDB (`src/lib/db.ts`), la preparación automática en `src/lib/autoplan.ts`, con los precios en `src/lib/prices.ts`, el tren, autobús y coche en `src/lib/routes.ts` y la montaña en `src/lib/outdoors.ts`, los asistentes en `src/lib/agents.ts` y los tres aspectos en `src/styles.css`. Las piezas de la interfaz están en `src/ui`: el paso entre pantallas en `nav.ts`, los menús en `menu.tsx` y el movimiento en `motion.tsx`. Si el móvil pide menos movimiento, la app no anima nada.

## Fuentes

Precios de vuelos de [Kiwi.com](https://www.kiwi.com) y [lastminute.com](https://www.lastminute.com) y de alojamiento de [trivago](https://www.trivago.com) y [lastminute.com](https://www.lastminute.com). Actividades de [GuruWalk](https://www.guruwalk.com). Vídeos de [YouTube](https://www.youtube.com/t/terms). Horarios de tren y autobús de [Transitous](https://transitous.org) y [sus fuentes](https://transitous.org/sources/). Mapas, direcciones, carreteras y rutas de montaña de [OpenStreetMap](https://www.openstreetmap.org/copyright) (ODbL; [corregir el mapa](https://www.openstreetmap.org/fixthemap)), con los servidores de [FOSSGIS](https://routing.openstreetmap.de) y [Private.coffee](https://overpass.private.coffee). Tiempo de [Open-Meteo](https://open-meteo.com/) (CC BY 4.0). Textos y fotos de Wikipedia y Wikivoyage (CC BY-SA). Cambio de moneda de [Exchange Rate API](https://www.exchangerate-api.com) y [Frankfurter](https://frankfurter.dev). Aeropuertos de [OurAirports](https://ourairports.com) (dominio público).

## Licencia

[MIT](LICENSE). Dudas o avisos sobre el uso de los servicios: en los [issues](https://github.com/diggerunai-bit/Portfolio-Diego/issues) del repositorio.
