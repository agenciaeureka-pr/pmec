# PMEC – Plataforma de gestión Área 12

Plataforma web interna de Project Management & Engineer Corp. (PMEC) para los proyectos residenciales del Área 12.

Es una sola página (`index.html`) que se publica como artifact de claude.ai. La base de datos compartida, la subida de documentos y las descargas son capacidades de ese entorno. No necesita servidor propio ni proceso de build.

## Módulos

| Módulo | Qué hace |
| --- | --- |
| Panel | Indicadores y alertas combinadas de tareas, incidentes y fondos |
| Tareas | Tareas por proyecto en tablero o lista, con responsable, prioridad, fecha límite y comentarios |
| Incidentes y reclamaciones | Registro de incidentes, notificación a AVP y a la aseguradora, número de caso, estatus, montos y documentos adjuntos |
| Asignación de fondos | Solicitud, aprobación AVP y adjudicación, con cálculos automáticos, validación por estatus y alertas de contratación |
| Proyectos | Ficha de cada residencial con sus tareas, incidentes y fondos |
| Usuarios y roles | Usuarios con PIN de 4 dígitos y permisos por módulo (No / Ver / Editar) por rol |

## Acceso

- Cada usuario se selecciona por nombre y entra con un PIN de 4 dígitos.
- El PIN se guarda como hash SHA-256, nunca en texto.
- Después de 5 intentos fallidos el acceso se bloquea 1 minuto.
- La sesión se cierra sola a los 30 minutos sin actividad.
- Un PIN nuevo o reiniciado por un administrador obliga a cambiarlo al entrar.
- Se puede limitar a un usuario a ciertos proyectos.

**Importante:** el PIN y los roles son una capa de control dentro de la aplicación. La protección real es con quién se comparte el artifact en claude.ai. Los usuarios necesitan nivel **Contributor** para guardar cambios y subir documentos.

## Colecciones de la base de datos

| Colección | Contenido |
| --- | --- |
| `usuarios` | nombre, email, rol, proyectos asignados, activo, `pinHash`, `cambiarPin` |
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

Escribe un JSON por documento en `seed/`, con manifiestos `_lote0.json`, `_lote1.json`, etc. Cada manifiesto tiene hasta 50 documentos, listos para cargar con `db_write_files`.

```bash
python3 scripts/importar_datos.py --proyectos seed/proyectos.csv --incidentes Registro_Incidentes.xlsx --fondos Registro_Fondos.xlsx
```

El PIN temporal del administrador se pide en pantalla o se lee de la variable de entorno `PMEC_PIN_ADMIN`. Solo se guarda su hash. Ponga el CSV de proyectos y los Excel fuera del repositorio o dentro de `seed/`, porque contienen datos que no deben subirse.

## Publicar cambios

Editar `index.html` y publicarlo de nuevo sobre el mismo artifact. Las capacidades declaradas son `db`, `assets` (con subida para Contributors) y `downloads`.
