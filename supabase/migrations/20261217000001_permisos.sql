-- Permisos explícitos sobre tablas y funciones.
-- Los proyectos nuevos de Supabase ya no dan acceso automático a las tablas del
-- esquema public. Lo que cada usuario puede ver o cambiar lo siguen decidiendo
-- las reglas RLS del esquema inicial; aquí solo se abre la puerta a esas reglas.

grant usage on schema public to authenticated, service_role;

-- Usuarios con sesión: tablas de trabajo (filtradas por RLS).
grant select, insert, update, delete on public.proyectos, public.tareas, public.incidentes, public.fondos, public.roles
  to authenticated;
-- Perfiles: solo lectura. Crear o editar usuarios pasa por la función "usuarios".
grant select on public.perfiles to authenticated;

-- Funciones del servidor (login y gestión de usuarios) y script de carga.
grant all on public.proyectos, public.tareas, public.incidentes, public.fondos, public.roles, public.perfiles
  to service_role;

-- Funciones usadas por las reglas RLS y por la página.
grant execute on function public.activo(), public.nivel(text), public.en_alcance(text), public.es_admin(),
  public.doc_visible(text), public.combinar(text, text, jsonb)
  to authenticated, service_role;
