-- =====================================================================
-- Club Deportivo F-10 · Sistema de ventas, inventario y cierre de caja
-- Base de datos: Supabase, proyecto "panel-personal", tablas con prefijo f10_
-- (el prefijo las mantiene separadas de las demás tablas del proyecto).
--
-- Principios contables que este esquema hace cumplir:
--   1. Venta y pago son hechos distintos. La venta de cancha se reconoce el día
--      que se juega; el dinero se registra el día que entra (f10_pagos.jornada_id).
--   2. Un abono es un anticipo: se clasifica solo, comparando la fecha de la
--      jornada en que entró con la fecha de la reserva. Nunca se digita dos veces.
--   3. La venta de cafetería sale del inventario:
--        vendidas = inicial + entradas - ajustes - final
--   4. El efectivo de cafetería es un residuo: venta de cafetería - transferencias.
--   5. Una jornada cerrada no se modifica. Reabrirla es una acción del
--      administrador que queda registrada.
-- =====================================================================

create extension if not exists btree_gist with schema extensions;

-- ---------------------------------------------------------------------
-- 1. Usuarios y roles
-- ---------------------------------------------------------------------
create table if not exists public.f10_usuarios (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email   text not null,
  nombre  text not null default '',
  rol     text not null default 'trabajador' check (rol in ('admin', 'trabajador')),
  activo  boolean not null default true,
  creado  timestamptz not null default now()
);

-- Correos que pueden activar su cuenta. Solo se administra por las funciones de abajo.
create table if not exists public.f10_correos_autorizados (
  email  text primary key,
  nombre text not null default '',
  rol    text not null default 'trabajador' check (rol in ('admin', 'trabajador')),
  creado timestamptz not null default now()
);

create or replace function public.f10_es_miembro() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.f10_usuarios where user_id = auth.uid() and activo);
$$;

create or replace function public.f10_es_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.f10_usuarios where user_id = auth.uid() and activo and rol = 'admin');
$$;

create or replace function public.f10_exigir_miembro() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.f10_es_miembro() then raise exception 'No autorizado'; end if;
end;
$$;

create or replace function public.f10_exigir_admin() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.f10_es_admin() then raise exception 'Solo el administrador puede hacer esto'; end if;
end;
$$;

-- Al crear una cuenta con un correo autorizado, se le da acceso con su rol.
create or replace function public.f10_alta_automatica() returns trigger
language plpgsql security definer set search_path = public as $$
declare a public.f10_correos_autorizados;
begin
  select * into a from public.f10_correos_autorizados where lower(email) = lower(new.email);
  if found then
    insert into public.f10_usuarios (user_id, email, nombre, rol)
    values (new.id, lower(new.email), a.nombre, a.rol)
    on conflict (user_id) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists f10_alta_automatica_trigger on auth.users;
create trigger f10_alta_automatica_trigger
  after insert on auth.users
  for each row execute function public.f10_alta_automatica();

-- ---------------------------------------------------------------------
-- 2. Auditoría (quién cambió qué y cuándo)
-- ---------------------------------------------------------------------
create table if not exists public.f10_auditoria (
  id          bigint generated always as identity primary key,
  tabla       text not null,
  registro_id text,
  accion      text not null,
  antes       jsonb,
  despues     jsonb,
  usuario     uuid,
  fecha       timestamptz not null default now()
);
create index if not exists f10_auditoria_fecha_idx on public.f10_auditoria (fecha desc);

create or replace function public.f10_auditar() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_antes jsonb; v_despues jsonb;
begin
  if tg_op <> 'INSERT' then v_antes := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then v_despues := to_jsonb(new); end if;
  if tg_op = 'UPDATE' and v_antes = v_despues then return new; end if;
  insert into public.f10_auditoria (tabla, registro_id, accion, antes, despues, usuario)
  values (tg_table_name,
          coalesce(v_despues ->> 'id', v_antes ->> 'id', v_despues ->> 'user_id', v_antes ->> 'user_id',
                   v_despues ->> 'fecha', v_antes ->> 'fecha', v_despues ->> 'email', v_antes ->> 'email'),
          tg_op, v_antes, v_despues, auth.uid());
  return coalesce(new, old);
end;
$$;

-- ---------------------------------------------------------------------
-- 3. Catálogo de cafetería
-- ---------------------------------------------------------------------
create table if not exists public.f10_categorias (
  id     uuid primary key default gen_random_uuid(),
  nombre text not null check (length(btrim(nombre)) > 0),
  orden  integer not null default 0
);
create unique index if not exists f10_categorias_nombre_uq on public.f10_categorias (lower(btrim(nombre)));

create table if not exists public.f10_productos (
  id           uuid primary key default gen_random_uuid(),
  nombre       text not null check (length(btrim(nombre)) > 0),
  categoria_id uuid references public.f10_categorias(id) on delete set null,
  precio       numeric(12,0) not null default 0 check (precio >= 0),
  stock_minimo numeric(10,0) not null default 0 check (stock_minimo >= 0),
  activo       boolean not null default true,
  creado       timestamptz not null default now()
);
-- Evita productos duplicados (mismo nombre) entre los activos.
create unique index if not exists f10_productos_nombre_uq on public.f10_productos (lower(btrim(nombre))) where activo;

-- ---------------------------------------------------------------------
-- 4. Jornadas (un día de operación)
-- ---------------------------------------------------------------------
create table if not exists public.f10_jornadas (
  id               uuid primary key default gen_random_uuid(),
  fecha            date not null unique,
  estado           text not null default 'abierta' check (estado in ('abierta', 'cerrada')),
  base_caja        numeric(12,0) not null default 0 check (base_caja >= 0),
  efectivo_contado numeric(12,0) check (efectivo_contado >= 0),
  notas            text not null default '',
  abierta_por      uuid,
  abierta_en       timestamptz not null default now(),
  cerrada_por      uuid,
  cerrada_en       timestamptz
);
-- Solo puede haber una jornada abierta a la vez.
create unique index if not exists f10_jornadas_una_abierta on public.f10_jornadas ((true)) where estado = 'abierta';

create or replace function public.f10_jornada_abierta(p_jornada uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.f10_jornadas where id = p_jornada and estado = 'abierta');
$$;

-- Bloquea cualquier cambio sobre registros de una jornada cerrada.
create or replace function public.f10_bloquear_cerrada() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op <> 'INSERT' and not public.f10_jornada_abierta(old.jornada_id) then
    raise exception 'La jornada ya está cerrada: no se puede modificar';
  end if;
  if tg_op <> 'DELETE' and not public.f10_jornada_abierta(new.jornada_id) then
    raise exception 'La jornada ya está cerrada: no se puede modificar';
  end if;
  return coalesce(new, old);
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Inventario
-- ---------------------------------------------------------------------
-- Una fila por producto y jornada. "inicial_heredado" es el conteo final de la
-- jornada anterior; "inicial" es con lo que realmente se abre (si alguien lo
-- corrige, la diferencia queda visible en el cierre).
create table if not exists public.f10_conteos (
  id               uuid primary key default gen_random_uuid(),
  jornada_id       uuid not null references public.f10_jornadas(id) on delete restrict,
  producto_id      uuid not null references public.f10_productos(id) on delete restrict,
  inicial_heredado numeric(10,0),
  inicial          numeric(10,0) not null default 0 check (inicial >= 0),
  final            numeric(10,0) check (final >= 0),
  actualizado      timestamptz not null default now(),
  unique (jornada_id, producto_id)
);

create or replace function public.f10_conteos_proteger() returns trigger
language plpgsql set search_path = public as $$
begin
  new.inicial_heredado := old.inicial_heredado;
  new.jornada_id := old.jornada_id;
  new.producto_id := old.producto_id;
  new.actualizado := now();
  return new;
end;
$$;

-- Entradas de mercancía y ajustes (salidas que NO son venta).
create table if not exists public.f10_movimientos (
  id             uuid primary key default gen_random_uuid(),
  jornada_id     uuid not null references public.f10_jornadas(id) on delete restrict,
  producto_id    uuid not null references public.f10_productos(id) on delete restrict,
  tipo           text not null check (tipo in ('entrada', 'ajuste')),
  motivo         text not null default 'compra'
                 check (motivo in ('compra', 'danado', 'consumo_interno', 'vencido', 'cortesia', 'otro')),
  cantidad       numeric(10,0) not null check (cantidad > 0),
  nota           text not null default '',
  creado_por     uuid default auth.uid(),
  creado         timestamptz not null default now(),
  anulado        boolean not null default false,
  anulado_por    uuid,
  anulado_en     timestamptz,
  anulado_motivo text,
  check ((tipo = 'entrada' and motivo = 'compra') or (tipo = 'ajuste' and motivo <> 'compra'))
);
create index if not exists f10_movimientos_jornada_idx on public.f10_movimientos (jornada_id);
create index if not exists f10_movimientos_producto_idx on public.f10_movimientos (producto_id);

-- Un producto nuevo entra a la jornada abierta con inventario 0.
create or replace function public.f10_producto_nuevo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.activo then
    insert into public.f10_conteos (jornada_id, producto_id, inicial_heredado, inicial)
    select j.id, new.id, null, 0 from public.f10_jornadas j where j.estado = 'abierta'
    on conflict (jornada_id, producto_id) do nothing;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- 6. Canchas: tarifas, festivos y reservas
-- ---------------------------------------------------------------------
create table if not exists public.f10_tarifas (
  id         uuid primary key default gen_random_uuid(),
  tipo_dia   text not null check (tipo_dia in ('lun_jue', 'viernes', 'finde_festivo')),
  hora_desde smallint not null check (hora_desde between 0 and 23),
  hora_hasta smallint not null check (hora_hasta between 1 and 24),
  precio     numeric(12,0) not null check (precio >= 0),
  check (hora_hasta > hora_desde),
  -- dos franjas del mismo tipo de día no se pueden cruzar
  exclude using gist (tipo_dia with =, int4range(hora_desde, hora_hasta) with &&)
);

create table if not exists public.f10_festivos (
  fecha  date primary key,
  nombre text not null default ''
);

create or replace function public.f10_tipo_dia(p_fecha date) returns text
language sql stable set search_path = public as $$
  select case
    when exists (select 1 from public.f10_festivos where fecha = p_fecha) then 'finde_festivo'
    when extract(dow from p_fecha) in (0, 6) then 'finde_festivo'
    when extract(dow from p_fecha) = 5 then 'viernes'
    else 'lun_jue'
  end;
$$;

-- Precio de una reserva: suma hora por hora según la tarifa vigente.
-- Devuelve NULL si alguna de las horas no tiene tarifa definida.
create or replace function public.f10_precio_reserva(p_fecha date, p_hora integer, p_horas integer) returns numeric
language sql stable set search_path = public as $$
  select case when count(*) = count(t.precio) then sum(t.precio) end
  from generate_series(p_hora, p_hora + p_horas - 1) h
  left join public.f10_tarifas t
    on t.tipo_dia = public.f10_tipo_dia(p_fecha) and t.hora_desde <= h and h < t.hora_hasta;
$$;

create table if not exists public.f10_reservas (
  id            uuid primary key default gen_random_uuid(),
  cancha        smallint not null check (cancha between 1 and 4),
  fecha         date not null,
  hora_inicio   smallint not null check (hora_inicio between 0 and 23),
  horas         smallint not null default 1 check (horas between 1 and 12),
  precio        numeric(12,0) check (precio >= 0),
  precio_manual boolean not null default false,
  cliente       text not null default '',
  telefono      text not null default '',
  estado        text not null default 'reservada'
                check (estado in ('reservada', 'jugada', 'cancelada', 'no_asistio')),
  notas         text not null default '',
  creado_por    uuid default auth.uid(),
  creado        timestamptz not null default now(),
  check (hora_inicio + horas <= 24),
  -- una cancha no puede tener dos reservas vigentes que se crucen
  exclude using gist (cancha with =, fecha with =, int4range(hora_inicio, hora_inicio + horas) with &&)
    where (estado in ('reservada', 'jugada'))
);
create index if not exists f10_reservas_fecha_idx on public.f10_reservas (fecha);

-- ---------------------------------------------------------------------
-- 7. Libro de dinero: pagos y egresos
-- ---------------------------------------------------------------------
-- Cada fila es dinero que se movió durante una jornada.
--   cancha    : pago aplicado a una reserva (abono, pago del día o saldo viejo:
--               se clasifica solo por fechas, no se elige a mano)
--   cafeteria : transferencia recibida por consumo de cafetería
--   reembolso : devolución de un abono (el valor se guarda en positivo)
create table if not exists public.f10_pagos (
  id             uuid primary key default gen_random_uuid(),
  jornada_id     uuid not null references public.f10_jornadas(id) on delete restrict,
  reserva_id     uuid references public.f10_reservas(id) on delete restrict,
  concepto       text not null check (concepto in ('cancha', 'cafeteria', 'reembolso')),
  medio          text not null check (medio in ('efectivo', 'transferencia')),
  valor          numeric(12,0) not null check (valor > 0),
  nota           text not null default '',
  creado_por     uuid default auth.uid(),
  creado         timestamptz not null default now(),
  anulado        boolean not null default false,
  anulado_por    uuid,
  anulado_en     timestamptz,
  anulado_motivo text,
  check ((concepto = 'cafeteria' and reserva_id is null and medio = 'transferencia')
      or (concepto in ('cancha', 'reembolso') and reserva_id is not null))
);
create index if not exists f10_pagos_jornada_idx on public.f10_pagos (jornada_id);
create index if not exists f10_pagos_reserva_idx on public.f10_pagos (reserva_id);

create table if not exists public.f10_egresos (
  id             uuid primary key default gen_random_uuid(),
  jornada_id     uuid not null references public.f10_jornadas(id) on delete restrict,
  tipo           text not null check (tipo in ('compra_mercancia', 'gasto', 'retiro', 'otro')),
  medio          text not null default 'efectivo' check (medio in ('efectivo', 'transferencia')),
  valor          numeric(12,0) not null check (valor > 0),
  descripcion    text not null check (length(btrim(descripcion)) > 0),
  creado_por     uuid default auth.uid(),
  creado         timestamptz not null default now(),
  anulado        boolean not null default false,
  anulado_por    uuid,
  anulado_en     timestamptz,
  anulado_motivo text
);
create index if not exists f10_egresos_jornada_idx on public.f10_egresos (jornada_id);

-- Pagado neto de una reserva (pagos menos reembolsos, sin anulados).
create or replace function public.f10_pagado_neto(p_reserva uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(case concepto when 'cancha' then valor when 'reembolso' then -valor else 0 end), 0)
  from public.f10_pagos where reserva_id = p_reserva and not anulado;
$$;

create or replace function public.f10_pagos_validar() returns trigger
language plpgsql security definer set search_path = public as $$
declare r public.f10_reservas; v_neto numeric;
begin
  if new.reserva_id is null then return new; end if;
  select * into r from public.f10_reservas where id = new.reserva_id for update;
  if not found then raise exception 'La reserva no existe'; end if;
  v_neto := public.f10_pagado_neto(new.reserva_id);
  if new.concepto = 'cancha' then
    if r.estado not in ('reservada', 'jugada') then
      raise exception 'La reserva está cancelada: no se le pueden registrar pagos';
    end if;
    if new.valor > coalesce(r.precio, 0) - v_neto then
      raise exception 'El pago (%) supera el saldo pendiente de la reserva (%)', public.f10_plata(new.valor), public.f10_plata(coalesce(r.precio, 0) - v_neto);
    end if;
  else
    if new.valor > v_neto then
      raise exception 'El reembolso (%) supera lo que el cliente ha pagado (%)', public.f10_plata(new.valor), public.f10_plata(v_neto);
    end if;
  end if;
  return new;
end;
$$;

-- Reglas de las reservas: precio automático, estados y bloqueo por cierre.
create or replace function public.f10_reservas_validar() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_auto numeric; v_pagado numeric;
begin
  if tg_op = 'DELETE' then
    raise exception 'Las reservas no se eliminan: márcala como cancelada';
  end if;

  if exists (select 1 from public.f10_jornadas j where j.estado = 'cerrada'
             and (j.fecha = new.fecha or (tg_op = 'UPDATE' and j.fecha = old.fecha))) then
    raise exception 'La jornada de esa fecha ya está cerrada: la reserva no se puede modificar';
  end if;

  v_auto := public.f10_precio_reserva(new.fecha, new.hora_inicio, new.horas);
  if new.precio is null then
    if v_auto is null then
      raise exception 'No hay tarifa definida para ese horario: escribe el precio a mano';
    end if;
    new.precio := v_auto;
  end if;
  new.precio_manual := (v_auto is null or new.precio <> v_auto);

  if new.estado = 'jugada' and (tg_op = 'INSERT' or old.estado <> 'jugada') then
    if not exists (select 1 from public.f10_jornadas j where j.estado = 'abierta' and j.fecha = new.fecha) then
      raise exception 'Solo se puede marcar como jugada una reserva de la jornada abierta';
    end if;
  end if;

  if tg_op = 'UPDATE' then
    v_pagado := public.f10_pagado_neto(new.id);
    if new.precio < v_pagado then
      raise exception 'El precio no puede ser menor que lo ya pagado (%)', public.f10_plata(v_pagado);
    end if;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- 8. Cierres (copia inmutable de las cifras del día)
-- ---------------------------------------------------------------------
create table if not exists public.f10_cierres (
  id                uuid primary key default gen_random_uuid(),
  jornada_id        uuid not null references public.f10_jornadas(id) on delete restrict,
  fecha             date not null,
  ventas_cafeteria  numeric(12,0) not null,
  ventas_canchas    numeric(12,0) not null,
  ventas_totales    numeric(12,0) not null,
  efectivo_esperado numeric(12,0) not null,
  efectivo_contado  numeric(12,0) not null,
  diferencia        numeric(12,0) not null,
  transferencias    numeric(12,0) not null,
  abonos_recibidos  numeric(12,0) not null,
  abonos_aplicados  numeric(12,0) not null,
  por_cobrar        numeric(12,0) not null,
  resultado         text not null,
  datos             jsonb not null,
  notas             text not null default '',
  cerrado_por       uuid,
  cerrado_en        timestamptz not null default now(),
  anulado           boolean not null default false,
  anulado_por       uuid,
  anulado_en        timestamptz,
  anulado_motivo    text
);
create unique index if not exists f10_cierres_vigente_uq on public.f10_cierres (jornada_id) where not anulado;
create index if not exists f10_cierres_fecha_idx on public.f10_cierres (fecha);

-- Un cierre no se edita ni se borra. Lo único permitido es marcarlo como anulado
-- (lo hace f10_reabrir_jornada) y nunca se "des-anula".
create or replace function public.f10_cierres_inmutable() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'Los cierres no se eliminan'; end if;
  if old.anulado then raise exception 'Este cierre ya fue anulado y no se puede modificar'; end if;
  if (to_jsonb(new) - array['anulado', 'anulado_por', 'anulado_en', 'anulado_motivo'])
     <> (to_jsonb(old) - array['anulado', 'anulado_por', 'anulado_en', 'anulado_motivo']) then
    raise exception 'Los cierres no se modifican';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- 9. Disparadores
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['f10_conteos', 'f10_movimientos', 'f10_pagos', 'f10_egresos'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_bloqueo', t);
    execute format('create trigger %I before insert or update or delete on public.%I for each row execute function public.f10_bloquear_cerrada()', t || '_bloqueo', t);
  end loop;
  foreach t in array array['f10_usuarios', 'f10_correos_autorizados', 'f10_categorias', 'f10_productos', 'f10_jornadas',
                           'f10_conteos', 'f10_movimientos', 'f10_tarifas', 'f10_festivos', 'f10_reservas',
                           'f10_pagos', 'f10_egresos', 'f10_cierres'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_auditoria', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.f10_auditar()', t || '_auditoria', t);
  end loop;
end $$;

drop trigger if exists f10_conteos_proteger_trigger on public.f10_conteos;
create trigger f10_conteos_proteger_trigger before update on public.f10_conteos
  for each row execute function public.f10_conteos_proteger();

drop trigger if exists f10_producto_nuevo_trigger on public.f10_productos;
create trigger f10_producto_nuevo_trigger after insert on public.f10_productos
  for each row execute function public.f10_producto_nuevo();

drop trigger if exists f10_pagos_validar_trigger on public.f10_pagos;
create trigger f10_pagos_validar_trigger before insert on public.f10_pagos
  for each row execute function public.f10_pagos_validar();

drop trigger if exists f10_reservas_validar_trigger on public.f10_reservas;
create trigger f10_reservas_validar_trigger before insert or update or delete on public.f10_reservas
  for each row execute function public.f10_reservas_validar();

drop trigger if exists f10_cierres_inmutable_trigger on public.f10_cierres;
create trigger f10_cierres_inmutable_trigger before update or delete on public.f10_cierres
  for each row execute function public.f10_cierres_inmutable();

-- ---------------------------------------------------------------------
-- 10. Vistas de lectura
-- ---------------------------------------------------------------------
-- Reserva con lo pagado, el saldo y el estado de su abono.
create or replace view public.f10_v_reservas with (security_invoker = true) as
select r.*,
       coalesce(p.pagado, 0) as pagado,
       coalesce(p.reembolsado, 0) as reembolsado,
       coalesce(p.pagado, 0) - coalesce(p.reembolsado, 0) as pagado_neto,
       case when r.estado in ('reservada', 'jugada')
            then r.precio - (coalesce(p.pagado, 0) - coalesce(p.reembolsado, 0)) else 0 end as saldo,
       case
         when coalesce(p.pagado, 0) = 0 then 'sin_abono'
         when r.estado = 'reservada' then 'pendiente'
         when r.estado = 'jugada' then 'aplicado'
         when coalesce(p.reembolsado, 0) >= coalesce(p.pagado, 0) then 'reembolsado'
         else 'cancelado'
       end as estado_abono,
       u.nombre as creado_por_nombre
from public.f10_reservas r
left join (
  select reserva_id,
         sum(valor) filter (where concepto = 'cancha') as pagado,
         sum(valor) filter (where concepto = 'reembolso') as reembolsado
  from public.f10_pagos where not anulado and reserva_id is not null group by reserva_id
) p on p.reserva_id = r.id
left join public.f10_usuarios u on u.user_id = r.creado_por;

-- Pagos con su clasificación automática.
create or replace view public.f10_v_pagos with (security_invoker = true) as
select p.*, j.fecha as jornada_fecha,
       r.fecha as reserva_fecha, r.cancha, r.hora_inicio, r.horas, r.cliente, r.estado as reserva_estado,
       case
         when p.concepto = 'cafeteria' then 'cafeteria'
         when p.concepto = 'reembolso' then 'reembolso'
         when r.fecha > j.fecha then 'abono_nuevo'
         when r.fecha = j.fecha then 'pago_del_dia'
         else 'saldo_anterior'
       end as clase,
       u.nombre as creado_por_nombre
from public.f10_pagos p
join public.f10_jornadas j on j.id = p.jornada_id
left join public.f10_reservas r on r.id = p.reserva_id
left join public.f10_usuarios u on u.user_id = p.creado_por;

create or replace view public.f10_v_movimientos with (security_invoker = true) as
select m.*, j.fecha as jornada_fecha, pr.nombre as producto, u.nombre as creado_por_nombre
from public.f10_movimientos m
join public.f10_jornadas j on j.id = m.jornada_id
join public.f10_productos pr on pr.id = m.producto_id
left join public.f10_usuarios u on u.user_id = m.creado_por;

create or replace view public.f10_v_egresos with (security_invoker = true) as
select e.*, j.fecha as jornada_fecha, u.nombre as creado_por_nombre
from public.f10_egresos e
join public.f10_jornadas j on j.id = e.jornada_id
left join public.f10_usuarios u on u.user_id = e.creado_por;

-- Existencias actuales: con jornada abierta, lo contado (o inicial + entradas - ajustes
-- si aún no se cuenta); sin jornada abierta, el último conteo final.
create or replace view public.f10_v_existencias with (security_invoker = true) as
with ult as (
  select id, estado from public.f10_jornadas order by fecha desc limit 1
), mov as (
  select m.producto_id,
         coalesce(sum(m.cantidad) filter (where m.tipo = 'entrada'), 0) as entradas,
         coalesce(sum(m.cantidad) filter (where m.tipo = 'ajuste'), 0) as ajustes
  from public.f10_movimientos m join ult on ult.id = m.jornada_id
  where not m.anulado group by m.producto_id
)
select p.id as producto_id, p.nombre, p.categoria_id, p.precio, p.stock_minimo,
       coalesce(c.final, c.inicial + coalesce(mov.entradas, 0) - coalesce(mov.ajustes, 0), 0) as existencia,
       (c.final is not null) as contado,
       (p.stock_minimo > 0
        and coalesce(c.final, c.inicial + coalesce(mov.entradas, 0) - coalesce(mov.ajustes, 0), 0) <= p.stock_minimo) as stock_bajo
from public.f10_productos p
left join ult on true
left join public.f10_conteos c on c.jornada_id = ult.id and c.producto_id = p.id
left join mov on mov.producto_id = p.id
where p.activo;

-- Formato de pesos colombianos para los mensajes: 30000 → $30.000
create or replace function public.f10_plata(p numeric) returns text
language sql immutable set search_path = public as $$
  select case when p < 0 then '-$' else '$' end || replace(to_char(abs(round(p)), 'FM999,999,999,990'), ',', '.');
$$;

-- ---------------------------------------------------------------------
-- 11. Cálculo de la jornada (única fuente de verdad del cierre)
-- ---------------------------------------------------------------------
create or replace function public.f10_calcular_jornada(p_jornada uuid, p_contado numeric default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  j public.f10_jornadas;
  v_productos jsonb; v_ventas_cafe numeric; v_unidades numeric; v_sin_contar int; v_negativos jsonb; v_dif_apertura jsonb;
  v_reservas jsonb; v_por_cancha jsonb;
  v_ventas_canchas numeric; v_alquileres int; v_horas numeric; v_sin_resolver int; v_vencidas int;
  v_aplicados numeric; v_cob_hoy_efe numeric; v_cob_hoy_tr numeric; v_por_cobrar numeric;
  v_ret_antes numeric; v_ret_hoy_efe numeric; v_ret_hoy_tr numeric; v_retenidos numeric;
  r_efe jsonb; r_tr jsonb;
  e_cafe numeric; e_hoy numeric; e_abonos numeric; e_saldos numeric; e_reemb numeric; e_egresos numeric;
  t_cafe numeric; t_hoy numeric; t_abonos numeric; t_saldos numeric; t_reemb numeric; t_egresos numeric;
  v_esperado numeric; v_contado numeric; v_dif numeric; v_resultado text;
  v_ventas_totales numeric; v_respaldo numeric;
  v_alertas jsonb := '[]'::jsonb;
begin
  perform public.f10_exigir_miembro();
  select * into j from public.f10_jornadas where id = p_jornada;
  if not found then raise exception 'La jornada no existe'; end if;

  -- ---------- cafetería ----------
  with mov as (
    select producto_id,
           coalesce(sum(cantidad) filter (where tipo = 'entrada'), 0) as entradas,
           coalesce(sum(cantidad) filter (where tipo = 'ajuste'), 0) as ajustes
    from public.f10_movimientos where jornada_id = p_jornada and not anulado group by producto_id
  ), filas as (
    select p.id, p.nombre, coalesce(cat.nombre, 'Sin categoría') as categoria, coalesce(cat.orden, 9999) as orden,
           c.inicial_heredado, c.inicial, coalesce(mov.entradas, 0) as entradas, coalesce(mov.ajustes, 0) as ajustes,
           c.final, p.precio,
           case when c.final is null then null
                else c.inicial + coalesce(mov.entradas, 0) - coalesce(mov.ajustes, 0) - c.final end as vendidas
    from public.f10_conteos c
    join public.f10_productos p on p.id = c.producto_id
    left join public.f10_categorias cat on cat.id = p.categoria_id
    left join mov on mov.producto_id = c.producto_id
    where c.jornada_id = p_jornada
  )
  select coalesce(jsonb_agg(jsonb_build_object(
             'id', id, 'nombre', nombre, 'categoria', categoria,
             'inicial_heredado', inicial_heredado, 'inicial', inicial, 'entradas', entradas, 'ajustes', ajustes,
             'final', final, 'precio', precio, 'vendidas', vendidas, 'venta', vendidas * precio)
           order by orden, categoria, nombre), '[]'::jsonb),
         coalesce(sum(vendidas * precio), 0),
         coalesce(sum(vendidas), 0),
         count(*) filter (where final is null),
         coalesce(jsonb_agg(nombre order by nombre) filter (where vendidas < 0), '[]'::jsonb),
         coalesce(jsonb_agg(jsonb_build_object('nombre', nombre, 'heredado', inicial_heredado, 'inicial', inicial)
                            order by nombre)
                  filter (where inicial_heredado is not null and inicial <> inicial_heredado), '[]'::jsonb)
  into v_productos, v_ventas_cafe, v_unidades, v_sin_contar, v_negativos, v_dif_apertura
  from filas;

  -- ---------- canchas del día ----------
  with pag as (
    select p.reserva_id,
           coalesce(sum(case p.concepto when 'cancha' then p.valor else -p.valor end)
                    filter (where pj.fecha < j.fecha), 0) as antes,
           coalesce(sum(case p.concepto when 'cancha' then p.valor else -p.valor end)
                    filter (where p.jornada_id = p_jornada and p.medio = 'efectivo'), 0) as hoy_efe,
           coalesce(sum(case p.concepto when 'cancha' then p.valor else -p.valor end)
                    filter (where p.jornada_id = p_jornada and p.medio = 'transferencia'), 0) as hoy_tr
    from public.f10_pagos p join public.f10_jornadas pj on pj.id = p.jornada_id
    where not p.anulado and p.reserva_id is not null and pj.fecha <= j.fecha
    group by p.reserva_id
  ), res as (
    select r.id, r.cancha, r.hora_inicio, r.horas, r.precio, r.precio_manual, r.cliente, r.estado,
           coalesce(pag.antes, 0) as antes, coalesce(pag.hoy_efe, 0) as hoy_efe, coalesce(pag.hoy_tr, 0) as hoy_tr
    from public.f10_reservas r left join pag on pag.reserva_id = r.id
    where r.fecha = j.fecha
  )
  select coalesce(jsonb_agg(jsonb_build_object(
             'id', id, 'cancha', cancha, 'hora_inicio', hora_inicio, 'horas', horas, 'precio', precio,
             'precio_manual', precio_manual, 'cliente', cliente, 'estado', estado,
             'abono_anterior', antes, 'pagado_hoy_efectivo', hoy_efe, 'pagado_hoy_transferencia', hoy_tr,
             'saldo', case when estado in ('reservada', 'jugada') then precio - antes - hoy_efe - hoy_tr else 0 end)
           order by hora_inicio, cancha), '[]'::jsonb),
         coalesce(sum(precio) filter (where estado = 'jugada'), 0),
         count(*) filter (where estado = 'jugada'),
         coalesce(sum(horas) filter (where estado = 'jugada'), 0),
         count(*) filter (where estado = 'reservada'),
         coalesce(sum(antes) filter (where estado = 'jugada'), 0),
         coalesce(sum(hoy_efe) filter (where estado = 'jugada'), 0),
         coalesce(sum(hoy_tr) filter (where estado = 'jugada'), 0),
         coalesce(sum(precio - antes - hoy_efe - hoy_tr) filter (where estado = 'jugada'), 0),
         coalesce(sum(antes) filter (where estado in ('cancelada', 'no_asistio')), 0),
         coalesce(sum(hoy_efe) filter (where estado in ('cancelada', 'no_asistio')), 0),
         coalesce(sum(hoy_tr) filter (where estado in ('cancelada', 'no_asistio')), 0)
  into v_reservas, v_ventas_canchas, v_alquileres, v_horas, v_sin_resolver,
       v_aplicados, v_cob_hoy_efe, v_cob_hoy_tr, v_por_cobrar, v_ret_antes, v_ret_hoy_efe, v_ret_hoy_tr
  from res;
  v_retenidos := v_ret_antes + v_ret_hoy_efe + v_ret_hoy_tr;

  select coalesce(jsonb_agg(jsonb_build_object('cancha', n,
             'alquileres', coalesce(x.alquileres, 0), 'horas', coalesce(x.horas, 0), 'ventas', coalesce(x.ventas, 0))
           order by n), '[]'::jsonb)
  into v_por_cancha
  from generate_series(1, 4) n
  left join (select cancha, count(*) as alquileres, sum(horas) as horas, sum(precio) as ventas
             from public.f10_reservas where fecha = j.fecha and estado = 'jugada' group by cancha) x on x.cancha = n;

  select count(*) into v_vencidas from public.f10_reservas where fecha < j.fecha and estado = 'reservada';

  -- ---------- dinero que se movió en esta jornada ----------
  select
    coalesce(sum(p.valor) filter (where p.medio = 'efectivo' and p.concepto = 'cancha' and r.fecha = j.fecha), 0),
    coalesce(sum(p.valor) filter (where p.medio = 'efectivo' and p.concepto = 'cancha' and r.fecha > j.fecha), 0),
    coalesce(sum(p.valor) filter (where p.medio = 'efectivo' and p.concepto = 'cancha' and r.fecha < j.fecha), 0),
    coalesce(sum(p.valor) filter (where p.medio = 'efectivo' and p.concepto = 'reembolso'), 0),
    coalesce(sum(p.valor) filter (where p.medio = 'transferencia' and p.concepto = 'cafeteria'), 0),
    coalesce(sum(p.valor) filter (where p.medio = 'transferencia' and p.concepto = 'cancha' and r.fecha = j.fecha), 0),
    coalesce(sum(p.valor) filter (where p.medio = 'transferencia' and p.concepto = 'cancha' and r.fecha > j.fecha), 0),
    coalesce(sum(p.valor) filter (where p.medio = 'transferencia' and p.concepto = 'cancha' and r.fecha < j.fecha), 0),
    coalesce(sum(p.valor) filter (where p.medio = 'transferencia' and p.concepto = 'reembolso'), 0)
  into e_hoy, e_abonos, e_saldos, e_reemb, t_cafe, t_hoy, t_abonos, t_saldos, t_reemb
  from public.f10_pagos p left join public.f10_reservas r on r.id = p.reserva_id
  where p.jornada_id = p_jornada and not p.anulado;

  select coalesce(sum(valor) filter (where medio = 'efectivo'), 0),
         coalesce(sum(valor) filter (where medio = 'transferencia'), 0)
  into e_egresos, t_egresos
  from public.f10_egresos where jornada_id = p_jornada and not anulado;

  -- El efectivo de cafetería es el residuo: lo vendido menos lo que entró por transferencia.
  e_cafe := v_ventas_cafe - t_cafe;

  v_esperado := j.base_caja + e_cafe + e_hoy + e_abonos + e_saldos - e_reemb - e_egresos;
  v_contado := coalesce(p_contado, j.efectivo_contado);
  v_dif := v_contado - v_esperado;
  v_resultado := case when v_contado is null then 'pendiente'
                      when v_dif = 0 then 'cuadrado'
                      when v_dif > 0 then 'sobrante' else 'faltante' end;

  r_efe := jsonb_build_object('cafeteria', e_cafe, 'canchas_hoy', e_hoy, 'abonos_nuevos', e_abonos,
             'saldos_anteriores', e_saldos, 'reembolsos', e_reemb, 'egresos', e_egresos,
             'ingresos', e_cafe + e_hoy + e_abonos + e_saldos);
  r_tr := jsonb_build_object('cafeteria', t_cafe, 'canchas_hoy', t_hoy, 'abonos_nuevos', t_abonos,
             'saldos_anteriores', t_saldos, 'reembolsos', t_reemb, 'egresos', t_egresos,
             'ingresos', t_cafe + t_hoy + t_abonos + t_saldos);

  v_ventas_totales := v_ventas_cafe + v_ventas_canchas;
  -- Respaldo de las ventas: cada peso vendido está pagado hoy, pagado antes o por cobrar.
  v_respaldo := e_cafe + t_cafe + v_cob_hoy_efe + v_cob_hoy_tr + v_aplicados + v_por_cobrar;

  -- ---------- alertas ----------
  if v_sin_contar > 0 then
    v_alertas := v_alertas || jsonb_build_object('nivel', 'bloqueo',
      'texto', format('Faltan %s productos por contar en el inventario final.', v_sin_contar));
  end if;
  if v_sin_resolver > 0 then
    v_alertas := v_alertas || jsonb_build_object('nivel', 'bloqueo',
      'texto', format('Hay %s reservas de hoy sin resolver: márcalas como jugada, no asistió o cancelada.', v_sin_resolver));
  end if;
  if jsonb_array_length(v_negativos) > 0 then
    v_alertas := v_alertas || jsonb_build_object('nivel', 'aviso',
      'texto', 'Hay productos con venta negativa (más unidades al final que al inicio): falta registrar una entrada o el conteo está mal. '
               || (select string_agg(x, ', ') from jsonb_array_elements_text(v_negativos) x) || '.');
  end if;
  if e_cafe < 0 then
    v_alertas := v_alertas || jsonb_build_object('nivel', 'aviso',
      'texto', 'Las transferencias de cafetería superan la venta de cafetería: revisa el conteo o si alguna transferencia era de cancha.');
  end if;
  if jsonb_array_length(v_dif_apertura) > 0 then
    v_alertas := v_alertas || jsonb_build_object('nivel', 'aviso',
      'texto', format('%s productos abrieron con una cantidad distinta al cierre anterior.', jsonb_array_length(v_dif_apertura)));
  end if;
  if v_por_cobrar > 0 then
    v_alertas := v_alertas || jsonb_build_object('nivel', 'aviso',
      'texto', format('Quedan %s por cobrar de canchas jugadas hoy.', public.f10_plata(v_por_cobrar)));
  end if;
  if v_vencidas > 0 then
    v_alertas := v_alertas || jsonb_build_object('nivel', 'aviso',
      'texto', format('Hay %s reservas de días anteriores que siguen sin resolver.', v_vencidas));
  end if;
  if v_resultado in ('sobrante', 'faltante') then
    v_alertas := v_alertas || jsonb_build_object('nivel', 'aviso',
      'texto', format('La caja tiene un %s de %s.', v_resultado, public.f10_plata(abs(v_dif))));
  end if;

  return jsonb_build_object(
    'jornada', jsonb_build_object('id', j.id, 'fecha', j.fecha, 'estado', j.estado, 'base_caja', j.base_caja,
                                  'tipo_dia', public.f10_tipo_dia(j.fecha), 'notas', j.notas),
    'cafeteria', jsonb_build_object('ventas', v_ventas_cafe, 'unidades', v_unidades, 'sin_contar', v_sin_contar,
                                    'negativos', v_negativos, 'diferencias_apertura', v_dif_apertura,
                                    'productos', v_productos),
    'canchas', jsonb_build_object('ventas', v_ventas_canchas, 'alquileres', v_alquileres, 'horas', v_horas,
                                  'sin_resolver', v_sin_resolver, 'por_cancha', v_por_cancha, 'reservas', v_reservas),
    'ventas_totales', v_ventas_totales,
    'recaudo', jsonb_build_object('efectivo', r_efe, 'transferencia', r_tr),
    'abonos', jsonb_build_object('recibidos_hoy', e_abonos + t_abonos, 'aplicados_anteriores', v_aplicados,
                                 'retenidos', v_retenidos),
    'por_cobrar', v_por_cobrar,
    'caja', jsonb_build_object('base', j.base_caja, 'esperado', v_esperado, 'contado', v_contado,
                               'diferencia', v_dif, 'resultado', v_resultado),
    'conciliacion', jsonb_build_object(
        'ventas', v_ventas_totales,
        'pagado_hoy_efectivo', e_cafe + v_cob_hoy_efe,
        'pagado_hoy_transferencia', t_cafe + v_cob_hoy_tr,
        'abonos_anteriores', v_aplicados,
        'por_cobrar', v_por_cobrar,
        'cuadra', v_respaldo = v_ventas_totales),
    'alertas', v_alertas
  );
end;
$$;

-- ---------------------------------------------------------------------
-- 12. Operaciones de la jornada
-- ---------------------------------------------------------------------
create or replace function public.f10_abrir_jornada(p_fecha date, p_base numeric default 0) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_ult public.f10_jornadas; v_hoy date := (now() at time zone 'America/Bogota')::date;
begin
  perform public.f10_exigir_miembro();
  if p_fecha is null then raise exception 'Falta la fecha'; end if;
  if coalesce(p_base, 0) < 0 then raise exception 'La base de caja no puede ser negativa'; end if;
  if p_fecha > v_hoy then raise exception 'No se puede abrir una jornada de una fecha futura'; end if;
  if exists (select 1 from public.f10_jornadas where estado = 'abierta') then
    raise exception 'Ya hay una jornada abierta: ciérrala antes de abrir otra';
  end if;
  select * into v_ult from public.f10_jornadas order by fecha desc limit 1;
  if found and p_fecha <= v_ult.fecha then
    raise exception 'Ya existe una jornada del % o posterior', to_char(v_ult.fecha, 'DD/MM/YYYY');
  end if;

  insert into public.f10_jornadas (fecha, base_caja, abierta_por)
  values (p_fecha, coalesce(p_base, 0), auth.uid()) returning id into v_id;

  -- El inventario inicial es el conteo final de la jornada anterior.
  insert into public.f10_conteos (jornada_id, producto_id, inicial_heredado, inicial)
  select v_id, p.id, c.final, coalesce(c.final, 0)
  from public.f10_productos p
  left join public.f10_conteos c on c.producto_id = p.id and c.jornada_id = v_ult.id
  where p.activo;
  return v_id;
end;
$$;

create or replace function public.f10_cerrar_jornada(p_jornada uuid, p_efectivo_contado numeric, p_notas text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare j public.f10_jornadas; d jsonb;
begin
  perform public.f10_exigir_miembro();
  select * into j from public.f10_jornadas where id = p_jornada for update;
  if not found then raise exception 'La jornada no existe'; end if;
  if j.estado <> 'abierta' then raise exception 'La jornada ya está cerrada'; end if;
  if p_efectivo_contado is null or p_efectivo_contado < 0 then
    raise exception 'Escribe el efectivo contado en la caja';
  end if;

  update public.f10_jornadas set efectivo_contado = p_efectivo_contado, notas = coalesce(p_notas, '') where id = p_jornada;
  d := public.f10_calcular_jornada(p_jornada, p_efectivo_contado);

  if exists (select 1 from jsonb_array_elements(d -> 'alertas') a where a ->> 'nivel' = 'bloqueo') then
    raise exception 'No se puede cerrar todavía: %',
      (select string_agg(a ->> 'texto', ' ') from jsonb_array_elements(d -> 'alertas') a where a ->> 'nivel' = 'bloqueo');
  end if;

  update public.f10_jornadas set estado = 'cerrada', cerrada_por = auth.uid(), cerrada_en = now() where id = p_jornada;
  d := jsonb_set(d, '{jornada,estado}', '"cerrada"');

  insert into public.f10_cierres (jornada_id, fecha, ventas_cafeteria, ventas_canchas, ventas_totales,
      efectivo_esperado, efectivo_contado, diferencia, transferencias, abonos_recibidos, abonos_aplicados,
      por_cobrar, resultado, datos, notas, cerrado_por)
  values (p_jornada, j.fecha,
      (d #>> '{cafeteria,ventas}')::numeric, (d #>> '{canchas,ventas}')::numeric, (d ->> 'ventas_totales')::numeric,
      (d #>> '{caja,esperado}')::numeric, p_efectivo_contado, (d #>> '{caja,diferencia}')::numeric,
      (d #>> '{recaudo,transferencia,ingresos}')::numeric,
      (d #>> '{abonos,recibidos_hoy}')::numeric, (d #>> '{abonos,aplicados_anteriores}')::numeric,
      (d ->> 'por_cobrar')::numeric, d #>> '{caja,resultado}', d, coalesce(p_notas, ''), auth.uid());
  return d;
end;
$$;

-- Reabrir: solo el administrador, solo la última jornada, y queda registrado el motivo.
create or replace function public.f10_reabrir_jornada(p_jornada uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare j public.f10_jornadas;
begin
  perform public.f10_exigir_admin();
  if length(btrim(coalesce(p_motivo, ''))) < 5 then raise exception 'Escribe el motivo de la reapertura'; end if;
  select * into j from public.f10_jornadas where id = p_jornada for update;
  if not found then raise exception 'La jornada no existe'; end if;
  if j.estado <> 'cerrada' then raise exception 'La jornada no está cerrada'; end if;
  if exists (select 1 from public.f10_jornadas where fecha > j.fecha) then
    raise exception 'Solo se puede reabrir la última jornada (el inventario de las siguientes depende de ella)';
  end if;
  update public.f10_cierres set anulado = true, anulado_por = auth.uid(), anulado_en = now(), anulado_motivo = btrim(p_motivo)
  where jornada_id = p_jornada and not anulado;
  update public.f10_jornadas set estado = 'abierta', cerrada_por = null, cerrada_en = null where id = p_jornada;
end;
$$;

-- Anular un pago, egreso o movimiento de la jornada abierta (no se borra: queda el rastro).
create or replace function public.f10_anular(p_tabla text, p_id uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare v_reserva uuid; v_n int;
begin
  perform public.f10_exigir_miembro();
  if p_tabla not in ('f10_pagos', 'f10_egresos', 'f10_movimientos') then raise exception 'Tabla no válida'; end if;
  if length(btrim(coalesce(p_motivo, ''))) < 3 then raise exception 'Escribe el motivo de la anulación'; end if;
  execute format('update public.%I set anulado = true, anulado_por = $1, anulado_en = now(), anulado_motivo = $2
                  where id = $3 and not anulado', p_tabla)
    using auth.uid(), btrim(p_motivo), p_id;
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'El registro no existe o ya estaba anulado'; end if;
  if p_tabla = 'f10_pagos' then
    select reserva_id into v_reserva from public.f10_pagos where id = p_id;
    if v_reserva is not null and public.f10_pagado_neto(v_reserva) < 0 then
      raise exception 'No se puede anular: ese pago ya fue reembolsado. Anula primero el reembolso';
    end if;
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 13. Reportes (se calculan sobre los cierres guardados)
-- ---------------------------------------------------------------------
create or replace function public.f10_reporte(p_desde date, p_hasta date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_dias jsonb; v_productos jsonb; v_totales jsonb;
begin
  perform public.f10_exigir_miembro();
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', id, 'jornada_id', jornada_id, 'fecha', fecha,
           'ventas_cafeteria', ventas_cafeteria, 'ventas_canchas', ventas_canchas, 'ventas_totales', ventas_totales,
           'efectivo', (datos #>> '{recaudo,efectivo,ingresos}')::numeric, 'transferencias', transferencias,
           'efectivo_esperado', efectivo_esperado, 'efectivo_contado', efectivo_contado, 'diferencia', diferencia,
           'abonos_recibidos', abonos_recibidos, 'abonos_aplicados', abonos_aplicados, 'por_cobrar', por_cobrar,
           'alquileres', (datos #>> '{canchas,alquileres}')::numeric, 'resultado', resultado) order by fecha), '[]'::jsonb),
         jsonb_build_object(
           'dias', count(*),
           'ventas_cafeteria', coalesce(sum(ventas_cafeteria), 0), 'ventas_canchas', coalesce(sum(ventas_canchas), 0),
           'ventas_totales', coalesce(sum(ventas_totales), 0),
           'efectivo', coalesce(sum((datos #>> '{recaudo,efectivo,ingresos}')::numeric), 0),
           'transferencias', coalesce(sum(transferencias), 0),
           'diferencia', coalesce(sum(diferencia), 0),
           'alquileres', coalesce(sum((datos #>> '{canchas,alquileres}')::numeric), 0))
  into v_dias, v_totales
  from public.f10_cierres where not anulado and fecha between p_desde and p_hasta;

  select coalesce(jsonb_agg(jsonb_build_object('nombre', nombre, 'categoria', categoria, 'unidades', unidades, 'venta', venta)
                            order by venta desc, nombre), '[]'::jsonb)
  into v_productos
  from (
    select x ->> 'nombre' as nombre, x ->> 'categoria' as categoria,
           sum((x ->> 'vendidas')::numeric) as unidades, sum((x ->> 'venta')::numeric) as venta
    from public.f10_cierres c, jsonb_array_elements(c.datos #> '{cafeteria,productos}') x
    where not c.anulado and c.fecha between p_desde and p_hasta and (x ->> 'vendidas') is not null
    group by 1, 2
    having sum((x ->> 'vendidas')::numeric) <> 0
  ) s;

  return jsonb_build_object('desde', p_desde, 'hasta', p_hasta, 'dias', v_dias, 'totales', v_totales, 'productos', v_productos);
end;
$$;

-- ---------------------------------------------------------------------
-- 14. Administración de usuarios
-- ---------------------------------------------------------------------
create or replace function public.f10_listar_usuarios()
returns table(email text, nombre text, rol text, activo boolean, creado timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.f10_exigir_admin();
  return query
    select a.email, a.nombre, a.rol,
           exists (select 1 from public.f10_usuarios u where lower(u.email) = lower(a.email) and u.activo) as activo,
           a.creado
    from public.f10_correos_autorizados a order by a.creado;
end;
$$;

create or replace function public.f10_autorizar_correo(p_email text, p_nombre text, p_rol text default 'trabajador') returns void
language plpgsql security definer set search_path = public as $$
declare v_email text := lower(btrim(p_email));
begin
  perform public.f10_exigir_admin();
  if v_email is null or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Correo inválido'; end if;
  if p_rol not in ('admin', 'trabajador') then raise exception 'Rol inválido'; end if;
  if p_rol <> 'admin' and exists (select 1 from auth.users where id = auth.uid() and lower(email) = v_email) then
    raise exception 'No puedes quitarte a ti mismo el rol de administrador';
  end if;
  insert into public.f10_correos_autorizados (email, nombre, rol) values (v_email, coalesce(btrim(p_nombre), ''), p_rol)
  on conflict (email) do update set nombre = excluded.nombre, rol = excluded.rol;
  -- si la cuenta ya existe, queda activa de una vez
  insert into public.f10_usuarios (user_id, email, nombre, rol)
  select id, v_email, coalesce(btrim(p_nombre), ''), p_rol from auth.users where lower(email) = v_email
  on conflict (user_id) do update set nombre = excluded.nombre, rol = excluded.rol, activo = true;
end;
$$;

create or replace function public.f10_quitar_usuario(p_email text) returns void
language plpgsql security definer set search_path = public as $$
declare v_email text := lower(btrim(p_email));
begin
  perform public.f10_exigir_admin();
  if exists (select 1 from auth.users where id = auth.uid() and lower(email) = v_email) then
    raise exception 'No puedes quitar tu propio acceso';
  end if;
  delete from public.f10_correos_autorizados where lower(email) = v_email;
  -- se desactiva (no se borra) para conservar su nombre en el historial
  update public.f10_usuarios set activo = false where lower(email) = v_email;
end;
$$;

-- Respaldo completo en un solo JSON (lo descarga el administrador desde la app).
create or replace function public.f10_respaldo() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v jsonb := '{}'::jsonb; t text; x jsonb;
begin
  perform public.f10_exigir_admin();
  foreach t in array array['f10_usuarios', 'f10_correos_autorizados', 'f10_categorias', 'f10_productos', 'f10_tarifas',
                           'f10_festivos', 'f10_jornadas', 'f10_conteos', 'f10_movimientos', 'f10_reservas',
                           'f10_pagos', 'f10_egresos', 'f10_cierres'] loop
    execute format('select coalesce(jsonb_agg(to_jsonb(s)), ''[]''::jsonb) from public.%I s', t) into x;
    v := v || jsonb_build_object(t, x);
  end loop;
  return jsonb_build_object('generado', now(), 'tablas', v);
end;
$$;

-- ---------------------------------------------------------------------
-- 15. Seguridad (RLS)
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['f10_usuarios', 'f10_correos_autorizados', 'f10_auditoria', 'f10_categorias', 'f10_productos',
                           'f10_jornadas', 'f10_conteos', 'f10_movimientos', 'f10_tarifas', 'f10_festivos',
                           'f10_reservas', 'f10_pagos', 'f10_egresos', 'f10_cierres'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;

  -- lectura: todo el personal activo (los correos autorizados solo por función de admin)
  foreach t in array array['f10_usuarios', 'f10_categorias', 'f10_productos', 'f10_jornadas', 'f10_conteos',
                           'f10_movimientos', 'f10_tarifas', 'f10_festivos', 'f10_reservas', 'f10_pagos',
                           'f10_egresos', 'f10_cierres'] loop
    execute format('drop policy if exists %I on public.%I', t || '_leer', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.f10_es_miembro()))', t || '_leer', t);
  end loop;

  -- operación diaria: el personal registra, nadie borra
  foreach t in array array['f10_movimientos', 'f10_reservas', 'f10_pagos', 'f10_egresos'] loop
    execute format('drop policy if exists %I on public.%I', t || '_crear', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select public.f10_es_miembro()))', t || '_crear', t);
  end loop;
  foreach t in array array['f10_reservas', 'f10_conteos'] loop
    execute format('drop policy if exists %I on public.%I', t || '_editar', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select public.f10_es_miembro())) with check ((select public.f10_es_miembro()))', t || '_editar', t);
  end loop;

  -- configuración: solo el administrador
  foreach t in array array['f10_categorias', 'f10_productos', 'f10_tarifas', 'f10_festivos'] loop
    execute format('drop policy if exists %I on public.%I', t || '_admin_crear', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin_editar', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin_borrar', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select public.f10_es_admin()))', t || '_admin_crear', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select public.f10_es_admin())) with check ((select public.f10_es_admin()))', t || '_admin_editar', t);
    execute format('create policy %I on public.%I for delete to authenticated using ((select public.f10_es_admin()))', t || '_admin_borrar', t);
  end loop;
end $$;

drop policy if exists f10_auditoria_leer on public.f10_auditoria;
create policy f10_auditoria_leer on public.f10_auditoria for select to authenticated using ((select public.f10_es_admin()));

-- Las funciones solo las ejecuta el personal con sesión iniciada.
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as firma, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'f10\_%' loop
    execute format('revoke all on function %s from public, anon', f.firma);
    -- las de disparadores y las auxiliares internas solo las usan otras funciones (que corren como dueño)
    if f.proname not in ('f10_alta_automatica', 'f10_auditar', 'f10_bloquear_cerrada', 'f10_conteos_proteger',
                         'f10_producto_nuevo', 'f10_pagos_validar', 'f10_reservas_validar', 'f10_cierres_inmutable',
                         'f10_jornada_abierta', 'f10_pagado_neto', 'f10_exigir_miembro', 'f10_exigir_admin') then
      execute format('grant execute on function %s to authenticated', f.firma);
    else
      execute format('revoke all on function %s from authenticated', f.firma);
    end if;
  end loop;
end $$;

revoke all on public.f10_v_reservas, public.f10_v_pagos, public.f10_v_movimientos, public.f10_v_egresos, public.f10_v_existencias from anon;
