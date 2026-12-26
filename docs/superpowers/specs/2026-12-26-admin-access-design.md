# Acceso de administrador con código de instalación

Diseño corto del issue #6. Desarrolla la sección 5.5 del diseño de la fase 1.

## Por qué

Hoy cualquiera que alcance la web puede gestionar monitores, y por eso Docker
la publica solo en `127.0.0.1`. Una instalación recién desplegada es pública
antes de configurarse, así que crear la cuenta también tiene que estar
protegido.

## Objetivos

- El primer visitante crea la única cuenta de administrador con un código de
  instalación definido en una variable de entorno.
- Con la cuenta creada, el registro queda cerrado.
- El administrador entra y sale con email y contraseña.
- Todas las pantallas de gestión y las rutas internas exigen sesión.
- La contraseña perdida se restablece sin email: un comando en Docker, una
  variable de entorno en Vercel.
- El modelo de datos no impide añadir más usuarios después.

## Fuera de alcance

Paso de idioma del asistente, página de estado pública, `/api/tick`, equipos y
roles, recuperación de contraseña por email.

## Lo que sería un fracaso

- Que una acción de servidor o una ruta quede sin comprobar la sesión aunque
  su pantalla redirija.
- Que se pueda crear una segunda cuenta por la API de autenticación.
- Que Docker y Vercel se comporten distinto sin que quien administra lo sepa.

## Enfoques considerados

1. **Better Auth con email y contraseña (elegido).** Lo fija el diseño de la
   fase 1. Trae tablas de usuario, sesión y cuenta, hash de contraseñas y
   cookies de sesión; añadir usuarios o equipos más adelante no exige rehacer
   nada.
2. **Sesiones hechas a mano** (tabla de usuario, scrypt y una cookie firmada).
   Menos dependencias, pero es código de seguridad propio que mantener y que
   habría que sustituir al llegar equipos y roles.
3. **Autenticación básica HTTP con credenciales en variables de entorno.** Lo
   más simple, pero no hay cuenta ni cierre de sesión y contradice el modelo
   de datos pedido.

## Diseño

- **Datos.** Tablas de Better Auth (`user`, `session`, `account`,
  `verification`) en el esquema de Drizzle, con su migración. Sin restricción
  de fila única en `user`.
- **Asistente `/setup`.** Pide código de instalación, email y
  contraseña. Solo crea la cuenta si no existe ningún usuario y el código
  coincide con `VIGIA_SETUP_CODE` (comparación en tiempo constante). Sin esa
  variable no se puede crear la cuenta y la pantalla explica cómo definirla.
  Dos altas simultáneas no pueden crear dos cuentas.
- **Registro cerrado.** El alta pública de Better Auth está desactivada; la
  cuenta se crea solo desde el asistente, en el servidor.
- **Entrar y salir.** `/login` con email y contraseña; botón de salir en la
  cabecera.
- **Protección.** Cada pantalla y cada acción de gestión comprueba la sesión
  en el servidor con una única función. Sin administrador se redirige a
  `/setup`; sin sesión, a `/login`. Cambiar idioma y tema sigue abierto a
  cualquier visitante.
- **Contraseña perdida en Docker.** Un comando dentro del contenedor que fija
  una contraseña nueva y cierra las sesiones abiertas.
- **Contraseña perdida en Vercel.** Se define `VIGIA_RESET_CODE` y se
  redespliega. Mientras exista, `/reset` permite fijar una contraseña nueva
  con ese código; sin la variable, la pantalla no existe. La contraseña nunca
  se escribe en una variable de entorno. Funciona igual en Docker.
- **Secreto de sesiones.** `VIGIA_SECRET`, obligatorio.
- **Despliegue.** `.env.example`, `docker-compose.yml` y README documentan las
  variables nuevas y dejan de decir que no hay inicio de sesión.

## Decisiones de Claude, abiertas a corrección

- Código de restablecimiento en lugar de contraseña en variable de entorno.
- `VIGIA_SECRET` como variable obligatoria en lugar de un secreto generado y
  guardado en la base de datos.
- Comprobación de sesión en cada pantalla y acción, no solo en un filtro de
  rutas.

## Lo que queda para quien lo construya

Nombres exactos de archivos y funciones, textos de las pantallas en inglés y
español, y la forma concreta del comando de Docker.
