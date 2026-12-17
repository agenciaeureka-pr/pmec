# PMEC – Plataforma de gestión Área 12

Plataforma web interna de Project Management & Engineer Corp. (PMEC) para los proyectos residenciales del Área 12.

Hay dos versiones de la misma interfaz:

| Carpeta | Versión | Datos y login |
| --- | --- | --- |
| `web/` | **App web propia** publicada en GitHub Pages | Supabase: base de datos con reglas por rol y proyecto, login con usuario y PIN verificado en el servidor, documentos en un bucket privado |
| `artifact/` | Versión original como artifact de claude.ai | Capacidades de claude.ai (`db`, `assets`, `downloads`). El PIN es solo una capa dentro de la página |

La instalación de la versión web está en [docs/INSTALACION.md](docs/INSTALACION.md).

## Estructura

```
web/                 página de la app (index.html, config.js, vendor/supabase.js)
supabase/
  migrations/        esquema, reglas de seguridad (RLS), bucket y funciones de PIN
  functions/login    verifica usuario y PIN, y abre la sesión
  functions/usuarios crear, editar y eliminar usuarios; cambiar el propio PIN
  config.jsonc       configuración del proyecto Supabase (registro abierto desactivado)
scripts/
  importar_datos.py  convierte los registros en Excel y el CSV de proyectos a seed/
  cargar_supabase.mjs carga seed/ en Supabase y crea el primer administrador
artifact/            versión artifact de claude.ai
.github/workflows/   publicación de web/ en GitHub Pages
```

## Módulos

| Módulo | Qué hace |
| --- | --- |
| Panel | Indicadores y alertas combinadas de tareas, incidentes y fondos |
| Tareas | Tareas por proyecto en tablero o lista, con responsable, prioridad, fecha límite y comentarios |
| Incidentes y reclamaciones | Registro de incidentes, notificación a AVP y a la aseguradora, número de caso, estatus, montos y documentos adjuntos |
| Asignación de fondos | Solicitud, aprobación AVP y adjudicación, con cálculos automáticos, validación por estatus y alertas de contratación |
| Proyectos | Ficha de cada residencial con sus tareas, incidentes y fondos |
| Usuarios y roles | Usuarios con PIN de 4 dígitos y permisos por módulo (No / Ver / Editar) por rol |

## Acceso (versión web)

- Cada persona entra con su **usuario** (por ejemplo `mrivera`) y un **PIN de 4 dígitos**. Solo el administrador crea usuarios; nadie puede registrarse por su cuenta.
- El PIN se verifica en el servidor y se guarda con bcrypt, nunca en texto.
- Después de 5 intentos fallidos el usuario queda bloqueado 15 minutos.
- Un PIN nuevo o reiniciado por el administrador obliga a cambiarlo al entrar. Se rechazan PIN fáciles como 1234 o 0000.
- La sesión se cierra sola a los 30 minutos sin actividad.
- Al desactivar a un usuario, su sesión termina de inmediato.
- Los roles definen qué módulos ve (No / Ver / Editar). Además, se puede limitar a un usuario a ciertos proyectos. Las reglas las aplica la base de datos, no la página.
- Los documentos solo se abren con enlaces firmados que vencen en 5 minutos, y solo si el usuario puede ver el registro al que pertenecen.

En la versión `artifact/`, el PIN y los roles son una capa dentro de la página. La protección real es con quién se comparte el artifact en claude.ai.

## Colecciones de la base de datos

En Supabase cada colección es una tabla con `id` y `data` (JSON). `roles` y `perfiles` tienen columnas propias.


| Colección | Contenido |
| --- | --- |
| `usuarios` (tabla `perfiles` en Supabase) | usuario, nombre, email, rol, proyectos asignados, activo, `cambiarPin`. En Supabase el PIN vive en un esquema privado |
| `roles` | nombre, orden, `permisos` por módulo (`no`, `ver`, `editar`) |
| `proyectos` | nombre, municipio, RQ, AMP, teléfonos, email, etiqueta |
| `tareas` | título, proyecto, responsable, prioridad, estado, fechas, descripción, comentarios, historial |
| `incidentes` | fecha, perjudicado, proyecto, apt., descripción, fechas AVP y aseguradora, # caso, estatus, montos, documentos, historial |
| `fondos` | estatus, fechas, montos solicitado, aprobado y adjudicado, Yardi, presupuesto, contratista, NTP, comentarios, documentos, historial |

### Reglas de fondos

- **Alerta de contratación:** vencido / vence ≤30 días / vence ≤60 días / en término, según la fecha límite. Se excluyen los registros adjudicados, cerrados o expirados.
- **Estatus que requieren aprobación** (Fondos aprobados, Adjudicado, etc.): exigen la fecha de carta y el monto aprobado.
- **Adjudicado y Completado:** exigen la fecha de adjudicación, el contratista y el monto adjudicado.
- **Montos:** el monto adjudicado no puede exceder el aprobado.

## Datos

Los datos iniciales se importaron de los registros en Excel y del listado de proyectos. **No están en este repositorio.** Incluyen información personal de residentes y viven solo en la base de datos de la plataforma. La carpeta local `seed/` está excluida en `.gitignore`.

### Script de importación

`scripts/importar_datos.py` convierte los registros en documentos para la base de datos. Requiere `openpyxl`.

Recibe tres archivos:
- un CSV de proyectos (use `scripts/proyectos_plantilla.csv` como plantilla);
- el Excel de incidentes y reclamaciones;
- el Excel de asignación de fondos.

Escribe un JSON por documento en `seed/`, con manifiestos `_lote0.json`, `_lote1.json`, etc. Cada manifiesto tiene hasta 50 documentos.

- **Versión web:** cárguelos con `scripts/cargar_supabase.mjs` (vea [docs/INSTALACION.md](docs/INSTALACION.md)).
- **Versión artifact:** cárguelos con `db_write_files`.

```bash
python3 scripts/importar_datos.py --proyectos seed/proyectos.csv --incidentes Registro_Incidentes.xlsx --fondos Registro_Fondos.xlsx
```

El PIN temporal del administrador se pide en pantalla o se lee de la variable de entorno `PMEC_PIN_ADMIN`. Solo se guarda su hash. Este administrador es solo para la versión artifact; en Supabase lo crea `cargar_supabase.mjs`. Ponga el CSV de proyectos y los Excel fuera del repositorio o dentro de `seed/`, porque contienen datos que no deben subirse.

## Publicar cambios

- **Versión web:** edite `web/index.html` y haga push a `main`; GitHub Actions la publica. Los cambios a la base de datos van en una migración nueva en `supabase/migrations/` y se aplican con `npx supabase db push`. Las funciones se publican con `npx supabase functions deploy login usuarios`.
- **Versión artifact:** edite `artifact/index.html` y publíquelo de nuevo sobre el mismo artifact. Las capacidades declaradas son `db`, `assets` (con subida para Contributors) y `downloads`.
