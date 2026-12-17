# Instalación de la plataforma web (Supabase + GitHub Pages)

La versión web (`web/`) es una página estática publicada en GitHub Pages. Los datos, el login y los documentos están en un proyecto de [Supabase](https://supabase.com):

- **Base de datos (Postgres)** con reglas de seguridad por fila (RLS): cada usuario solo puede leer y cambiar lo que su rol y sus proyectos permiten. Las reglas las aplica el servidor, no la página.
- **Login con usuario y PIN de 4 dígitos.** La función `login` verifica el PIN en el servidor (hash bcrypt). Después de 5 intentos fallidos bloquea el usuario 15 minutos.
- **Documentos** en un bucket privado. Solo se abren con enlaces firmados que vencen en 5 minutos.
- **Gestión de usuarios.** Solo un administrador crea, edita o elimina usuarios, a través de la función `usuarios`. Nadie puede registrarse por su cuenta.

## Qué es público y qué es secreto

| Dato | ¿Se puede poner en el repositorio? |
| --- | --- |
| Project URL (`https://xxxx.supabase.co`) | Sí, va en `web/config.js` |
| Clave pública: `anon` o `publishable` (`sb_publishable_…`) | Sí, va en `web/config.js`. Es pública por diseño |
| Clave `service_role` o `secret` (`sb_secret_…`) | **Nunca.** Salta todas las reglas. Úsela solo como variable de entorno al cargar los datos |
| Contraseña de la base de datos | **Nunca** |
| Carpeta `seed/` (datos de residentes) | **No.** Está excluida en `.gitignore` |

## 1. Crear el proyecto en Supabase

1. Cree una cuenta en supabase.com y un proyecto nuevo, por ejemplo `pmec` en la región *East US*. Guarde la contraseña de la base de datos en un lugar seguro.
2. En **Project Settings → API Keys**, anote:
   - el *Project URL*;
   - la clave pública (`anon` o `publishable`);
   - la clave `service_role` o `secret`. Esta es secreta.
3. En **Authentication → Sign In / Providers**:
   - **desactive** *Allow new users to sign up*;
   - deje **activo** el proveedor *Email*. El login lo usa internamente y no se envían correos.

## 2. Instalar el esquema y las funciones

Necesita [Node.js](https://nodejs.org) 18 o más nuevo. Desde la carpeta del repositorio:

```bash
npx supabase login
```

```bash
npx supabase link --project-ref SU_PROJECT_REF
```

```bash
npx supabase db push
```

```bash
npx supabase functions deploy login usuarios
```

El *project ref* es la parte `xxxx` del Project URL. `db push` crea las tablas, las reglas, el bucket `documentos` y las funciones de PIN. `functions deploy` publica el login y la gestión de usuarios. Su configuración está en `supabase/config.jsonc`.

## 3. Cargar los datos y crear el administrador

1. Genere los datos iniciales con `scripts/importar_datos.py`; vea el README. Se crean en la carpeta `seed/`.
2. Cárguelos y cree el primer administrador. El PIN inicial se pide en pantalla y debe cambiarse al entrar por primera vez.

```bash
SUPABASE_URL=https://SU_PROJECT_REF.supabase.co SUPABASE_SERVICE_ROLE_KEY='pegue-aquí-la-clave-secreta' node scripts/cargar_supabase.mjs --seed seed --admin-usuario admin --admin-nombre "Nombre Apellido"
```

El script se puede correr otra vez sin problema: actualiza los registros que ya existen y no toca a un administrador que ya existe.

## 4. Configurar y publicar la página

1. Edite `web/config.js` con el Project URL y la clave **pública**:

   ```js
   window.PMEC_CONFIG={
     url:'https://SU_PROJECT_REF.supabase.co',
     anonKey:'sb_publishable_…'
   };
   ```

2. Haga commit y push a `main`.
3. En GitHub, vaya a **Settings → Pages**. En *Build and deployment → Source*, escoja **GitHub Actions**.
4. El flujo `.github/workflows/pages.yml` publica `web/` en cada cambio. La dirección queda así: `https://<usuario-u-organización>.github.io/pmec/`.

## 5. Uso diario

- El administrador crea usuarios en **Usuarios y roles**. Cada usuario recibe:
  - un *usuario para entrar* (por ejemplo `mrivera`);
  - un PIN inicial, que el sistema obliga a cambiar al primer ingreso.
- **Desactivar** a un usuario lo saca de inmediato y bloquea su cuenta. Es mejor que eliminarlo, porque conserva su nombre en el historial.
- Si alguien olvida su PIN, el administrador le asigna uno nuevo desde su ficha.
- **Plan gratuito de Supabase:** el proyecto se pausa después de 7 días sin actividad y se reactiva desde el panel de Supabase. Para uso continuo, considere el plan Pro, que además incluye copias de seguridad diarias.

## Desarrollo local (opcional)

Con Docker instalado:

```bash
npx supabase start
```

```bash
npx supabase status -o env
```

La primera orden levanta la base de datos, Auth, Storage y las funciones. La segunda muestra la dirección y las claves locales. Cargue los datos con `scripts/cargar_supabase.mjs` usando esa dirección y la `SERVICE_ROLE_KEY` local. Después sirva `web/` con cualquier servidor estático, por ejemplo `python3 -m http.server`, con un `config.js` que apunte a `http://127.0.0.1:54321`. No haga commit de ese `config.js` local.
