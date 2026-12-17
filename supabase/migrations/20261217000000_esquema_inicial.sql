-- Plataforma PMEC Área 12: esquema inicial
-- Tablas, permisos por rol (RLS), PIN de acceso, archivos y tiempo real.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Roles y perfiles
-- ---------------------------------------------------------------------------
create table public.roles (
  id        text primary key,
  nombre    text not null,
  orden     int  not null default 99,
  permisos  jsonb not null default '{}'::jsonb
);

create table public.perfiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  usuario     text not null unique check (usuario ~ '^[a-z0-9._-]{3,40}$'),
  nombre      text not null,
  email       text not null default '',
  rol         text not null references public.roles (id),
  proyectos   text[] not null default '{}',
  activo      boolean not null default true,
  cambiar_pin boolean not null default true,
  creado      timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Registros (el contenido de cada registro va en `data`)
-- ---------------------------------------------------------------------------
create table public.proyectos (
  id          text primary key,
  data        jsonb not null,
  actualizado timestamptz not null default now()
);

create table public.tareas (
  id          text primary key,
  data        jsonb not null,
  proyecto_id text generated always as (coalesce(data->>'proyectoId', '')) stored,
  actualizado timestamptz not null default now()
);

create table public.incidentes (like public.tareas including all);
create table public.fondos     (like public.tareas including all);

create or replace function public.tocar_actualizado() returns trigger
language plpgsql set search_path = '' as $$
begin new.actualizado := now(); return new; end $$;

create trigger proyectos_act  before update on public.proyectos  for each row execute function public.tocar_actualizado();
create trigger tareas_act     before update on public.tareas     for each row execute function public.tocar_actualizado();
create trigger incidentes_act before update on public.incidentes for each row execute function public.tocar_actualizado();
create trigger fondos_act     before update on public.fondos     for each row execute function public.tocar_actualizado();

-- ---------------------------------------------------------------------------
-- Funciones de permisos (usadas por las políticas)
-- ---------------------------------------------------------------------------
create or replace function public.activo() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.activo from public.perfiles p where p.id = auth.uid()), false)
$$;

create or replace function public.nivel(modulo text) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case r.permisos->>modulo when 'editar' then 2 when 'ver' then 1 else 0 end
    from public.perfiles p join public.roles r on r.id = p.rol
    where p.id = auth.uid() and p.activo
  ), 0)
$$;

create or replace function public.en_alcance(pid text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select cardinality(p.proyectos) = 0 or pid = any (p.proyectos)
    from public.perfiles p where p.id = auth.uid() and p.activo
  ), false)
$$;

create or replace function public.es_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.nivel('usuarios') = 2
$$;

-- ---------------------------------------------------------------------------
-- Seguridad a nivel de fila
-- ---------------------------------------------------------------------------
alter table public.roles      enable row level security;
alter table public.perfiles   enable row level security;
alter table public.proyectos  enable row level security;
alter table public.tareas     enable row level security;
alter table public.incidentes enable row level security;
alter table public.fondos     enable row level security;

create policy roles_leer      on public.roles for select to authenticated using (public.activo());
create policy roles_crear     on public.roles for insert to authenticated with check (public.es_admin());
create policy roles_editar    on public.roles for update to authenticated using (public.es_admin()) with check (public.es_admin() and id <> 'admin');
create policy roles_borrar    on public.roles for delete to authenticated using (public.es_admin() and id <> 'admin');

-- Los perfiles solo se crean y cambian desde la función `usuarios` (clave de servicio).
-- Cada usuario ve siempre su propio perfil (así se entera al instante si lo desactivan);
-- los usuarios activos ven la lista completa.
create policy perfiles_leer   on public.perfiles for select to authenticated
  using (public.activo() or id = (select auth.uid()));

create policy proyectos_leer   on public.proyectos for select to authenticated using (public.activo() and public.en_alcance(id));
create policy proyectos_crear  on public.proyectos for insert to authenticated with check (public.nivel('proyectos') = 2);
create policy proyectos_editar on public.proyectos for update to authenticated using (public.nivel('proyectos') = 2 and public.en_alcance(id)) with check (public.nivel('proyectos') = 2);
create policy proyectos_borrar on public.proyectos for delete to authenticated using (public.es_admin());

do $$
declare t text;
begin
  foreach t in array array['tareas', 'incidentes', 'fondos'] loop
    execute format('create policy %1$s_leer on public.%1$s for select to authenticated using (public.nivel(%1$L) >= 1 and public.en_alcance(proyecto_id))', t);
    execute format('create policy %1$s_crear on public.%1$s for insert to authenticated with check (public.nivel(%1$L) = 2 and public.en_alcance(coalesce(data->>''proyectoId'', '''')))', t);
    execute format('create policy %1$s_editar on public.%1$s for update to authenticated using (public.nivel(%1$L) = 2 and public.en_alcance(proyecto_id)) with check (public.nivel(%1$L) = 2 and public.en_alcance(coalesce(data->>''proyectoId'', '''')))', t);
    execute format('create policy %1$s_borrar on public.%1$s for delete to authenticated using (public.es_admin())', t);
  end loop;
end $$;

-- Combina campos en un registro existente (respeta las políticas de quien llama).
create or replace function public.combinar(tabla text, rid text, cambios jsonb) returns void
language plpgsql security invoker set search_path = '' as $$
declare n int;
begin
  if tabla not in ('proyectos', 'tareas', 'incidentes', 'fondos') then
    raise exception 'Tabla no permitida';
  end if;
  execute format('update public.%I set data = data || $1 where id = $2', tabla) using cambios, rid;
  get diagnostics n = row_count;  -- EXECUTE no actualiza FOUND
  if n = 0 then
    raise exception 'No se encontró el registro o no tiene permiso para editarlo' using errcode = '42501';
  end if;
end $$;
revoke execute on function public.combinar(text, text, jsonb) from public, anon;
grant execute on function public.combinar(text, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- PIN de acceso (fuera del API: esquema privado)
-- ---------------------------------------------------------------------------
create schema privado;
revoke all on schema privado from public, anon, authenticated;

create table privado.pins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  hash    text not null
);

create table privado.intentos (
  usuario         text primary key,
  fallos          int not null default 0,
  bloqueado_hasta timestamptz
);

-- Fija el PIN de un usuario (solo la clave de servicio).
create or replace function public.pin_fijar(p_user uuid, p_pin text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_pin !~ '^[0-9]{4}$' then raise exception 'El PIN debe tener 4 dígitos'; end if;
  insert into privado.pins (user_id, hash) values (p_user, extensions.crypt(p_pin, extensions.gen_salt('bf', 10)))
  on conflict (user_id) do update set hash = excluded.hash;
end $$;

-- Verifica usuario y PIN con bloqueo tras 5 fallos (15 minutos).
create or replace function public.pin_verificar(p_usuario text, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u text := lower(trim(p_usuario));
  i privado.intentos;
  p public.perfiles;
  ok boolean := false;
begin
  select * into i from privado.intentos where usuario = u;
  if i.bloqueado_hasta is not null and i.bloqueado_hasta > now() then
    return jsonb_build_object('ok', false, 'bloqueado', ceil(extract(epoch from i.bloqueado_hasta - now())));
  end if;
  select * into p from public.perfiles where usuario = u and activo;
  if p.id is not null then
    select (h.hash = extensions.crypt(p_pin, h.hash)) into ok from privado.pins h where h.user_id = p.id;
  end if;
  if coalesce(ok, false) then
    delete from privado.intentos where usuario = u;
    return jsonb_build_object('ok', true, 'user_id', p.id);
  end if;
  insert into privado.intentos (usuario, fallos) values (u, 1)
  on conflict (usuario) do update set
    fallos = case when privado.intentos.bloqueado_hasta is not null and privado.intentos.bloqueado_hasta <= now() then 1 else privado.intentos.fallos + 1 end,
    bloqueado_hasta = null
  returning * into i;
  if i.fallos >= 5 then
    update privado.intentos set bloqueado_hasta = now() + interval '15 minutes', fallos = 0 where usuario = u;
    return jsonb_build_object('ok', false, 'bloqueado', 900);
  end if;
  return jsonb_build_object('ok', false, 'restantes', 5 - i.fallos);
end $$;

revoke execute on function public.pin_fijar(uuid, text)      from public, anon, authenticated;
revoke execute on function public.pin_verificar(text, text)  from public, anon, authenticated;
grant  execute on function public.pin_fijar(uuid, text)      to service_role;
grant  execute on function public.pin_verificar(text, text)  to service_role;

-- ---------------------------------------------------------------------------
-- Documentos (almacenamiento privado; ruta = <modulo>/<id registro>/<archivo>)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('documentos', 'documentos', false, 33554432)
on conflict (id) do nothing;

-- Ruta de cada archivo: <coleccion>/<id del registro>/<archivo>.
-- Se permite el acceso solo si quien llama puede ver ese registro (RLS de la tabla:
-- módulo y proyectos asignados).
create or replace function public.doc_visible(ruta text) returns boolean
language sql stable security invoker set search_path = '' as $$
  select case split_part(ruta, '/', 1)
    when 'incidentes' then exists (select 1 from public.incidentes where id = split_part(ruta, '/', 2))
    when 'fondos'     then exists (select 1 from public.fondos     where id = split_part(ruta, '/', 2))
    else false end
$$;
revoke execute on function public.doc_visible(text) from public, anon;
grant execute on function public.doc_visible(text) to authenticated;

create policy documentos_leer on storage.objects for select to authenticated
  using (bucket_id = 'documentos' and public.nivel(split_part(name, '/', 1)) >= 1 and public.doc_visible(name));
create policy documentos_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'documentos' and public.nivel(split_part(name, '/', 1)) = 2 and public.doc_visible(name));
create policy documentos_borrar on storage.objects for delete to authenticated
  using (bucket_id = 'documentos' and public.nivel(split_part(name, '/', 1)) = 2 and public.doc_visible(name));

-- ---------------------------------------------------------------------------
-- Tiempo real
-- ---------------------------------------------------------------------------
alter publication supabase_realtime add table public.roles, public.perfiles, public.proyectos, public.tareas, public.incidentes, public.fondos;
