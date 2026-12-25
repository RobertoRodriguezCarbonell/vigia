# Vigía — monitor de uptime open source (diseño de la fase 1)

Fecha: 2026-12-25 · Estado: pendiente de aprobación · "Vigía" es un nombre provisional.

## 1. Intención y porqué

Vigía es un monitor de uptime autoalojado: vigila webs, APIs, bases de datos y
servicios, avisa cuando algo cae y enseña el historial.

El motivo del proyecto es **aprender y hacer portfolio**, no competir con Uptime
Kuma, Gatus u OpenStatus. Cada decisión se mide con dos preguntas: ¿qué enseña?
y ¿qué demuestra a quien mire el repositorio? Aun así debe ser una aplicación
de verdad, que el autor use para sus propios proyectos y que cualquier otra
persona pueda montar y usar.

No hay un punto final definido: el proyecto crece por fases. Este documento
cubre la fase 1.

## 2. Objetivos, no-objetivos y anti-objetivos

**Objetivos**

- Coste cero para el autor: cada usuario pone su propia infraestructura.
- Montaje fácil en dos destinos: VPS con Docker, y Vercel + Neon.
- Uso cómodo para personas no técnicas una vez montado: lenguaje llano,
  asistente inicial, página de estado pública comprensible.
- UX/UI muy cuidada, apoyada en referencias de Mobbin.
- Proyecto open source ejemplar: tests, CI, versiones, documentación.
- Tocar muchas áreas técnicas: concurrencia, redes, series temporales,
  notificaciones, empaquetado, despliegue dual.

**No-objetivos (fase 1)**

- Servicio alojado para terceros.
- Varios usuarios, equipos o roles.
- Ping (ICMP), MySQL, MongoDB, Docker.
- Sondas remotas o chequeos desde varias regiones.
- API pública, monitores definidos en archivo, insignias.
- Ventanas de mantenimiento, varias páginas de estado, suscriptores.

**Anti-objetivos** (sería un fracaso aunque funcione)

- Que se comporte distinto en Docker y en Vercel sin que el usuario lo sepa.
- Que dé falsas alarmas con facilidad.
- Una primera versión amplia pero a medio terminar.
- Que montarlo exija leer mucha documentación o tocar muchas variables.

## 3. Restricciones

- En Vercel Hobby las tareas programadas de **Vercel Schedules** corren como
  máximo una vez cada 15 minutos (documentación de la CLI de Schedules,
  consultada el 2026-12-25); en Pro, cada minuto. Se usa Schedules y no los
  Cron Jobs antiguos, que pueden tener un límite distinto. Las funciones
  serverless no pueden hacer ICMP.
- **Riesgo sin verificar:** un tick frecuente mantiene despierta la base de
  datos de Neon y puede agotar el cómputo del plan gratuito. La primera tarea
  del despliegue en Vercel es medirlo con una prueba real y ajustar la
  cadencia recomendada y los avisos de la interfaz según el resultado.
- Tamaño de referencia para los planes gratuitos: unos 20 monitores.
- El mismo código debe funcionar contra Neon y contra un Postgres en contenedor.
- TypeScript de punta a punta; el autor trabaja con Next.js, Neon y Vercel.
- Desarrollo primero en local; el autor desplegará su propia instancia cuando
  lo vea estable.
- Tickets en GitHub Issues. Flujo de desarrollo con las skills de Matt Pocock
  que el autor ya usa (wayfinder, to-spec, to-tickets, implement).

## 4. Enfoques considerados

**A. Web + worker separados con el mismo motor — elegido.**
La app Next.js lleva interfaz, API y página de estado. El motor de chequeos es
un paquete aparte con dos formas de arrancar: bucle continuo (worker en Docker)
o invocación suelta (endpoint disparado por una tarea programada en Vercel).
Cuesta más diseño, pero cumple los dos destinos de despliegue y es la parte que
más enseña.

**B. Solo Docker, todo en un proceso — descartado.**
Lo más simple, pero deja fuera Vercel, que es requisito.

**C. Central + sondas remotas — aplazado a la fase 3.**
Lo más potente (multirregión, redes privadas), demasiado para empezar. El
worker de A se diseña de forma que C sea una ampliación y no una reescritura.

El autor eligió A.

## 5. Arquitectura

Monorepo (pnpm + Turborepo):

| Paquete | Qué hace |
|---|---|
| `apps/web` | Next.js (App Router): panel, asistente inicial, página de estado, API interna, endpoint de tick y de heartbeat |
| `apps/worker` | Proceso Node de larga duración que ejecuta ticks en bucle |
| `packages/engine` | Motor: selección de monitores pendientes, ejecutores por tipo, máquina de estados, incidentes, agregados |
| `packages/db` | Esquema y migraciones (Drizzle), acceso a datos |
| `packages/notify` | Canales de aviso y cola de entregas |

El motor no depende de Next.js ni del worker; ambos lo llaman.

### 5.1 El tick

Cada monitor guarda `next_check_at`. Un **tick** hace:

1. Reclama los monitores vencidos con `SELECT … FOR UPDATE SKIP LOCKED`, de
   modo que dos ticks simultáneos nunca ejecuten el mismo chequeo.
2. Ejecuta los chequeos con un límite de concurrencia y un tiempo límite por
   chequeo.
3. Guarda el resultado, actualiza el estado del monitor y su `next_check_at`.
4. Marca como caídos los heartbeats que no han llegado a tiempo.
5. Envía los avisos pendientes y reintenta los fallidos.
6. De vez en cuando, calcula agregados y borra resultados antiguos.

Dos formas de dispararlo:

- **Modo worker (Docker):** bucle que lanza un tick cada pocos segundos.
  Intervalo mínimo de monitor: 30 s.
- **Modo serverless (Vercel):** `GET /api/tick` protegido con un secreto,
  invocado por una tarea programada de Vercel o por un disparador externo.
  Cada invocación ejecuta un tick dentro de un presupuesto de tiempo.

En modo serverless, el intervalo real es el mayor entre el configurado y la
cadencia del disparador. La aplicación mide la cadencia real de los ticks y la
interfaz **muestra el intervalo efectivo** y avisa cuando es peor que el
configurado. Esto responde al anti-objetivo de comportarse distinto en
silencio.

La documentación explica cómo afinar en Vercel Hobby con un disparador externo
gratuito que llame a `/api/tick`.

Las combinaciones mixtas están admitidas (por ejemplo, Docker contra Neon, o
web en Vercel con el worker en otro sitio). Como el reclamo de monitores
impide duplicados, pueden convivir varios disparadores sin configuración
especial, y el intervalo efectivo se calcula siempre a partir de los ticks
reales, vengan de donde vengan.

### 5.2 Tipos de monitor (fase 1)

| Tipo | Comprueba |
|---|---|
| HTTP | Código de respuesta, texto esperado, tiempo de respuesta, caducidad del certificado TLS |
| TCP | Que el puerto acepte conexión |
| Postgres | Conexión y una consulta simple |
| Redis | Conexión y `PING` |
| DNS | Que el registro resuelva al valor esperado |
| Heartbeat | Que el servicio externo haya llamado a `/api/heartbeat/<token>` dentro del plazo |

Cada tipo es un ejecutor con la misma interfaz (configuración validada →
resultado con estado, latencia y mensaje), para que añadir tipos en la fase 2
sea aditivo.

### 5.3 Estados e incidentes

- Estados: pendiente, arriba, degradado, caído, pausado.
- **Reintentos:** cuando un chequeo falla, se repite dentro del mismo tick con
  unos segundos de espera, hasta N veces (configurable por monitor). Solo si
  fallan todos pasa a caído. Así una caída se confirma en un solo tick, también
  con la cadencia de 15 minutos de Vercel Hobby. Pasa a arriba con el primer
  éxito.
- **Degradado:** el servicio responde, pero más lento que el umbral del
  monitor o con el certificado a punto de caducar (umbral en días). Envía un
  aviso de advertencia, se ve en el panel y en la página de estado, **no abre
  incidente y no cuenta como tiempo caído**.
- Al pasar a caído se abre un incidente; al recuperarse se cierra y queda su
  duración.
- Solo se avisa en las transiciones, nunca en cada fallo.
- **Periodos sin datos** (worker parado, tarea programada que no se disparó,
  monitor pausado): cuentan como "sin datos", se excluyen del cálculo de
  disponibilidad y se muestran en gris en las barras.
- No hay supresión de avisos cuando falla la red del propio monitor y caen
  todos a la vez; queda para una fase posterior y se documenta.

### 5.4 Datos

Postgres con Drizzle y el controlador `pg` estándar, válido para Neon y para
contenedor. Tablas principales: usuario, monitores, resultados de chequeo,
incidentes, canales de aviso, entregas de aviso, página de estado, ajustes.

- Resultados en bruto: se conservan 30 días (configurable).
- Agregados diarios por monitor (chequeos, fallos, latencia media y p95): se
  conservan sin límite y alimentan las cifras de disponibilidad a 24 h, 7, 30
  y 90 días.
- Las credenciales guardadas (cadenas de conexión de bases de datos vigiladas,
  tokens de canales) se cifran en reposo con AES-256-GCM usando una clave de
  entorno.
- Las migraciones se aplican solas: al arrancar en Docker y durante el build
  en Vercel.

### 5.5 Acceso

Una única cuenta de administrador (email y contraseña, con Better Auth), creada
en el asistente inicial. El registro queda cerrado después. El modelo de datos
no impide añadir equipos en la fase 2.

Una instalación recién desplegada es pública antes de configurarse, así que el
asistente pide un **código de instalación** definido en una variable de
entorno. Sin él no se puede crear la cuenta. Si el administrador pierde la
contraseña, la restablece con un comando (Docker) o cambiando una variable de
entorno y redesplegando (Vercel); no depende de tener SMTP configurado.

El administrador puede apuntar monitores a redes internas a propósito; no se
restringen destinos en la fase 1 y se documenta.

### 5.6 Interfaz

Next.js App Router, Tailwind, shadcn/ui, gráficas con Recharts, textos con
next-intl en español e inglés, tema claro y oscuro. El panel se refresca por
sondeo cada pocos segundos (sin websockets, para que funcione igual en Vercel).

**Idioma (decidido por el autor).** La internacionalización existe desde el
primer commit de la aplicación, con inglés y español; ninguna pantalla se
construye con textos fijos. El administrador elige el idioma por defecto de la
instalación de forma sencilla: es el primer paso del asistente inicial y se
puede cambiar después en Ajustes. Ese idioma por defecto se aplica a la
aplicación y a la página de estado pública. Antes de configurarlo, se usa el
idioma del navegador. Cualquier visitante puede cambiar de idioma con un
selector visible.

Pantallas:

- **Asistente inicial:** elegir idioma → crear cuenta → primer monitor → canal de aviso
  opcional.
- **Panel:** lista de monitores con estado, tiempo sin caerse, disponibilidad
  y minigráfica.
- **Detalle de monitor:** disponibilidad por periodos, gráfica de tiempos de
  respuesta, incidentes, últimos chequeos, editar y pausar.
- **Incidentes:** historial global.
- **Avisos:** canales, con botón de prueba.
- **Página de estado:** configuración (nombre, logo, monitores visibles,
  activarla o desactivarla) y la página pública en `/status`. En la fase 1 es
  de solo lectura y automática: estado actual, barras de 90 días e incidentes
  generados por el motor. Los incidentes escritos a mano y sus actualizaciones
  quedan para la fase 2.
- **Ajustes:** cuenta, idioma, retención, estado del motor (último tick,
  cadencia real).

Antes de escribir los tickets de interfaz se hace una pasada de referencias en
Mobbin por cada pantalla y se acuerda la dirección visual con el autor.

### 5.7 Avisos

Canales: email por SMTP, webhook genérico, Discord, Slack y Telegram. Cada
canal es un adaptador con la misma interfaz. Las entregas se guardan en una
tabla con su estado y se reintentan con espera creciente. Cada monitor elige
qué canales le aplican.

### 5.8 Despliegue

- **Docker:** una sola imagen publicada en GHCR con dos puntos de entrada (web
  y worker). `docker-compose.yml` levanta web, worker y Postgres con un único
  archivo `.env` de pocas variables.
- **Vercel:** botón "Deploy" que crea el proyecto, conecta Neon y pide solo
  los secretos imprescindibles. La tarea programada que llama a `/api/tick`
  va en la configuración del proyecto.

## 6. Calidad y proyecto

- Tests unitarios del motor con Vitest y reloj simulado (máquina de estados,
  reintentos, selección de vencidos).
- Tests de integración contra un Postgres real en CI.
- Tests de extremo a extremo con Playwright para asistente inicial, crear
  monitor, caída y recuperación, y página de estado.
- GitHub Actions: lint, tipos, tests y build en cada PR; imagen Docker y
  versión publicadas al etiquetar.
- Licencia MIT, README con capturas y guía de montaje, CONTRIBUTING,
  plantillas de issue.

## 6.1 Orden de construcción de la fase 1

La fase 1 no es una entrega única, sino hitos en orden. Cada uno queda
terminado y probado antes del siguiente:

1. **Rebanada fina en local con Docker:** monitor HTTP, motor completo
   (tick, reintentos, estados, incidentes), panel y detalle mínimos, aviso por
   webhook y email.
2. **Resto de tipos de monitor** y resto de canales de aviso.
3. **Página de estado, asistente inicial e idiomas.**
4. **Pulido de interfaz** con las referencias de Mobbin.
5. **Despliegue en Vercel + Neon**, empezando por la prueba de consumo.
6. **Publicación:** imagen, documentación y primera versión.

Si hay que recortar, sale primero DNS, después Telegram y Slack.

## 7. Fases posteriores (orientativo)

- **Fase 2:** MySQL, MongoDB, ping (solo Docker), contenedores Docker;
  ventanas de mantenimiento; varias páginas de estado con dominio propio y
  suscriptores; equipos y roles; API pública con claves y monitores en
  archivo; insignias.
- **Fase 3:** sondas remotas multirregión, integraciones de guardia, push,
  informes de disponibilidad.

## 8. Decisiones tomadas por Claude (no por el autor)

El autor eligió: enfoque A, alcance de la fase 1, Next.js/Neon/Vercel como
base, issues de GitHub, skills de Matt Pocock, Mobbin como referencia.

Lo siguiente lo decidió Claude y está abierto a corrección:

- Monorepo con pnpm y Turborepo; Drizzle; Better Auth; shadcn/ui; Recharts;
  next-intl; Vitest y Playwright.
- Sondeo en lugar de websockets.
- Retención de 30 días en bruto y agregados diarios.
- Una sola imagen Docker con dos puntos de entrada.
- Licencia MIT.
- Sin restricción de destinos de red en la fase 1.
- Cuenta única de administrador.
- Reintentos dentro del mismo tick.
- Estado "degradado" que avisa pero no cuenta como caída.
- Periodos sin datos excluidos de la disponibilidad.
- Código de instalación para proteger el asistente inicial.
- Página de estado de solo lectura en la fase 1.
- Combinaciones mixtas de despliegue admitidas.
- Orden de hitos y qué se recorta primero.
- Tamaño de referencia de 20 monitores en planes gratuitos.

## 9. Lo que queda para quien lo construya

- Esquema exacto de tablas e índices.
- Valores por defecto (intervalo, tiempo límite, reintentos, concurrencia).
- Diseño visual de cada pantalla, tras la pasada por Mobbin.
- Detalle de los agregados y de la limpieza.
- Instalación de las skills de Matt Pocock en el repositorio (el autor indica
  la fuente exacta).
- Nombre definitivo del proyecto.

## 10. Siguiente paso

Con el diseño aprobado: crear el repositorio, instalar las skills, y pasar
este documento por to-spec y to-tickets para generar los issues de GitHub.
