-- Prueba de extremo a extremo de la lógica contable (dos jornadas).
-- Se ejecuta contra una base de pruebas vacía, nunca contra producción:
--   psql -d <base_de_pruebas> -f db/schema.sql -f db/seed.sql -f db/pruebas/escenario.sql
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
set client_min_messages = warning;

create schema if not exists prueba;
create or replace function prueba.espera_error(p_sql text, p_como text) returns text language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm not ilike '%' || p_como || '%' then
      raise exception 'Error inesperado: % (se esperaba: %)', sqlerrm, p_como;
    end if;
    return 'ok  rechaza: ' || p_como;
  end;
  raise exception 'Debió fallar y no falló: %', p_sql;
end $$;
create or replace function prueba.igual(p_que text, p_real numeric, p_esperado numeric) returns text language plpgsql as $$
begin
  if p_real is distinct from p_esperado then raise exception 'FALLA %: real=% esperado=%', p_que, p_real, p_esperado; end if;
  return 'ok  ' || p_que || ' = ' || p_esperado;
end $$;
grant usage on schema prueba to authenticated;
grant execute on all functions in schema prueba to authenticated;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'admin@f10.test'),
  ('00000000-0000-0000-0000-00000000000b', 'trabajador@f10.test'),
  ('00000000-0000-0000-0000-00000000000c', 'extrano@f10.test');
insert into f10_usuarios (user_id, email, nombre, rol)
values ('00000000-0000-0000-0000-00000000000a', 'admin@f10.test', 'Admin', 'admin');

set role authenticated;

-- ===== administrador =====
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) \g /dev/null
select f10_autorizar_correo('trabajador@f10.test', 'Trabajador', 'trabajador') \g /dev/null
update f10_productos set precio = 5000 where nombre = 'Costeña';
update f10_productos set precio = 3000 where nombre = 'Agua';
update f10_productos set precio = 6000 where nombre = 'Gatorade';

-- ===== una cuenta sin acceso no ve ni hace nada =====
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false) \g /dev/null
select prueba.igual('cuenta sin acceso: productos visibles', (select count(*) from f10_productos), 0);
select prueba.espera_error($$select f10_abrir_jornada('2026-11-30', 0)$$, 'No autorizado');

-- ===== trabajador =====
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false) \g /dev/null
update f10_productos set precio = 1 where nombre = 'Agua';
select prueba.igual('trabajador no cambia precios', (select precio from f10_productos where nombre = 'Agua'), 3000);
select prueba.espera_error($$select f10_reabrir_jornada(gen_random_uuid(), 'porque sí')$$, 'administrador');
select prueba.espera_error($$select f10_abrir_jornada('2030-01-01', 0)$$, 'futura');

-- ---------- JORNADA 1: lunes 30/11/2026 ----------
select f10_abrir_jornada('2026-11-30', 100000) as j1 \gset
select prueba.espera_error($$select f10_abrir_jornada('2026-12-01', 0)$$, 'Ya hay una jornada abierta');
update f10_conteos c set inicial = 24 from f10_productos p where p.id = c.producto_id and c.jornada_id = :'j1' and p.nombre = 'Costeña';
update f10_conteos c set inicial = 10 from f10_productos p where p.id = c.producto_id and c.jornada_id = :'j1' and p.nombre = 'Agua';
update f10_conteos c set inicial = 12 from f10_productos p where p.id = c.producto_id and c.jornada_id = :'j1' and p.nombre = 'Gatorade';
insert into f10_movimientos (jornada_id, producto_id, tipo, motivo, cantidad) select :'j1', id, 'entrada', 'compra', 12 from f10_productos where nombre = 'Costeña';
insert into f10_movimientos (jornada_id, producto_id, tipo, motivo, cantidad) select :'j1', id, 'ajuste', 'danado', 1 from f10_productos where nombre = 'Agua';
-- una entrada digitada por error y luego anulada no debe contar
insert into f10_movimientos (jornada_id, producto_id, tipo, motivo, cantidad) select :'j1', id, 'entrada', 'compra', 99 from f10_productos where nombre = 'Agua' returning id as mov_error \gset
select f10_anular('f10_movimientos', :'mov_error', 'digitada por error') \g /dev/null

insert into f10_reservas (cancha, fecha, hora_inicio, horas, cliente) values (1, '2026-11-30', 18, 1, 'Juan') returning id as r1 \gset
insert into f10_reservas (cancha, fecha, hora_inicio, horas, cliente) values (2, '2026-11-30', 19, 1, 'Pedro') returning id as r2 \gset
insert into f10_reservas (cancha, fecha, hora_inicio, horas, cliente) values (1, '2026-12-01', 18, 1, 'Luis') returning id as r3 \gset
insert into f10_reservas (cancha, fecha, hora_inicio, horas, cliente) values (3, '2026-12-01', 20, 1, 'Ana') returning id as r4 \gset
insert into f10_reservas (cancha, fecha, hora_inicio, horas, cliente) values (4, '2026-11-30', 20, 1, 'Fantasma') returning id as r5 \gset
select prueba.igual('precio automático lunes 6 p. m.', (select precio from f10_reservas where id = :'r1'), 80000);
select prueba.espera_error($$insert into f10_reservas (cancha, fecha, hora_inicio, horas) values (1, '2026-11-30', 18, 1)$$, 'exclusion');
select prueba.espera_error($$insert into f10_reservas (cancha, fecha, hora_inicio, horas) values (1, '2026-11-30', 17, 2)$$, 'exclusion');
select prueba.espera_error($$insert into f10_reservas (cancha, fecha, hora_inicio, horas) values (2, '2026-11-30', 10, 1)$$, 'No hay tarifa');
select prueba.espera_error(format($$update f10_reservas set estado = 'jugada' where id = %L$$, :'r3'), 'jornada abierta');

insert into f10_pagos (jornada_id, reserva_id, concepto, medio, valor) values (:'j1', :'r1', 'cancha', 'efectivo', 80000);
insert into f10_pagos (jornada_id, reserva_id, concepto, medio, valor) values (:'j1', :'r2', 'cancha', 'transferencia', 50000);
insert into f10_pagos (jornada_id, reserva_id, concepto, medio, valor) values (:'j1', :'r3', 'cancha', 'transferencia', 20000);
insert into f10_pagos (jornada_id, reserva_id, concepto, medio, valor) values (:'j1', :'r4', 'cancha', 'efectivo', 20000);
insert into f10_pagos (jornada_id, concepto, medio, valor) values (:'j1', 'cafeteria', 'transferencia', 15000);
select prueba.espera_error(format($$insert into f10_pagos (jornada_id, reserva_id, concepto, medio, valor) values (%L, %L, 'cancha', 'efectivo', 1)$$, :'j1', :'r1'), 'supera el saldo');
select prueba.espera_error(format($$insert into f10_pagos (jornada_id, concepto, medio, valor) values (%L, 'cafeteria', 'efectivo', 5000)$$, :'j1'), 'check');
insert into f10_egresos (jornada_id, tipo, medio, valor, descripcion) values (:'j1', 'compra_mercancia', 'efectivo', 30000, 'Hielo');
update f10_reservas set estado = 'jugada' where id in (:'r1', :'r2');

-- cierre bloqueado: falta contar y hay una reserva sin resolver
select prueba.espera_error(format($$select f10_cerrar_jornada(%L, 258000)$$, :'j1'), 'No se puede cerrar');
update f10_reservas set estado = 'no_asistio' where id = :'r5';
update f10_conteos set final = 0 where jornada_id = :'j1';
update f10_conteos c set final = 20 from f10_productos p where p.id = c.producto_id and c.jornada_id = :'j1' and p.nombre = 'Costeña';
update f10_conteos c set final = 5 from f10_productos p where p.id = c.producto_id and c.jornada_id = :'j1' and p.nombre = 'Agua';
update f10_conteos c set final = 10 from f10_productos p where p.id = c.producto_id and c.jornada_id = :'j1' and p.nombre = 'Gatorade';

select f10_cerrar_jornada(:'j1', 258000, 'primer cierre') as d1 \gset
select prueba.igual('J1 ventas cafetería', (:'d1'::jsonb #>> '{cafeteria,ventas}')::numeric, 104000);
select prueba.igual('J1 ventas canchas', (:'d1'::jsonb #>> '{canchas,ventas}')::numeric, 160000);
select prueba.igual('J1 ventas totales', (:'d1'::jsonb ->> 'ventas_totales')::numeric, 264000);
select prueba.igual('J1 efectivo de cafetería (residuo)', (:'d1'::jsonb #>> '{recaudo,efectivo,cafeteria}')::numeric, 89000);
select prueba.igual('J1 efectivo esperado', (:'d1'::jsonb #>> '{caja,esperado}')::numeric, 259000);
select prueba.igual('J1 diferencia (faltante)', (:'d1'::jsonb #>> '{caja,diferencia}')::numeric, -1000);
select prueba.igual('J1 transferencias', (:'d1'::jsonb #>> '{recaudo,transferencia,ingresos}')::numeric, 85000);
select prueba.igual('J1 abonos nuevos recibidos', (:'d1'::jsonb #>> '{abonos,recibidos_hoy}')::numeric, 40000);
select prueba.igual('J1 abonos anteriores aplicados', (:'d1'::jsonb #>> '{abonos,aplicados_anteriores}')::numeric, 0);
select prueba.igual('J1 por cobrar', (:'d1'::jsonb ->> 'por_cobrar')::numeric, 30000);
select prueba.igual('J1 conciliación cuadra', ((:'d1'::jsonb #>> '{conciliacion,cuadra}')::boolean)::int, 1);

-- una jornada cerrada no se toca
select prueba.espera_error(format($$insert into f10_pagos (jornada_id, concepto, medio, valor) values (%L, 'cafeteria', 'transferencia', 1000)$$, :'j1'), 'cerrada');
select prueba.espera_error(format($$update f10_conteos set final = 1 where jornada_id = %L$$, :'j1'), 'cerrada');
select prueba.espera_error(format($$update f10_reservas set precio = 1 where id = %L$$, :'r1'), 'cerrada');
select prueba.espera_error(format($$insert into f10_reservas (cancha, fecha, hora_inicio, horas) values (3, '2026-11-30', 15, 1)$$), 'cerrada');

-- ---------- JORNADA 2: martes 01/12/2026 ----------
select f10_abrir_jornada('2026-12-01', 100000) as j2 \gset
select prueba.igual('J2 hereda el inventario final', (select c.inicial from f10_conteos c join f10_productos p on p.id = c.producto_id where c.jornada_id = :'j2' and p.nombre = 'Costeña'), 20);
update f10_conteos c set inicial = 4 from f10_productos p where p.id = c.producto_id and c.jornada_id = :'j2' and p.nombre = 'Agua';

-- R3: tenía abono de $20.000 de ayer; hoy paga el saldo y juega
insert into f10_pagos (jornada_id, reserva_id, concepto, medio, valor) values (:'j2', :'r3', 'cancha', 'efectivo', 60000);
update f10_reservas set estado = 'jugada' where id = :'r3';
-- R4: cancela y se le devuelve el abono en efectivo
update f10_reservas set estado = 'cancelada' where id = :'r4';
select prueba.espera_error(format($$insert into f10_pagos (jornada_id, reserva_id, concepto, medio, valor) values (%L, %L, 'reembolso', 'efectivo', 20001)$$, :'j2', :'r4'), 'supera lo que el cliente ha pagado');
insert into f10_pagos (jornada_id, reserva_id, concepto, medio, valor) values (:'j2', :'r4', 'reembolso', 'efectivo', 20000);
-- R2: paga hoy el saldo que quedó debiendo ayer
insert into f10_pagos (jornada_id, reserva_id, concepto, medio, valor) values (:'j2', :'r2', 'cancha', 'transferencia', 30000);
-- R6: abona hoy por transferencia y no llega; el abono no se devuelve
insert into f10_reservas (cancha, fecha, hora_inicio, horas, cliente) values (2, '2026-12-01', 16, 1, 'Carlos') returning id as r6 \gset
insert into f10_pagos (jornada_id, reserva_id, concepto, medio, valor) values (:'j2', :'r6', 'cancha', 'transferencia', 20000);
update f10_reservas set estado = 'no_asistio' where id = :'r6';

update f10_conteos set final = inicial where jornada_id = :'j2';
update f10_conteos c set final = 15 from f10_productos p where p.id = c.producto_id and c.jornada_id = :'j2' and p.nombre = 'Costeña';

select f10_calcular_jornada(:'j2', 165000) as p2 \gset
select prueba.igual('J2 vista previa no cierra la jornada', (select count(*) from f10_jornadas where id = :'j2' and estado = 'abierta'), 1);
select f10_cerrar_jornada(:'j2', 165000) as d2 \gset
select prueba.igual('J2 ventas cafetería', (:'d2'::jsonb #>> '{cafeteria,ventas}')::numeric, 25000);
select prueba.igual('J2 ventas canchas', (:'d2'::jsonb #>> '{canchas,ventas}')::numeric, 80000);
select prueba.igual('J2 abonos anteriores aplicados', (:'d2'::jsonb #>> '{abonos,aplicados_anteriores}')::numeric, 20000);
select prueba.igual('J2 saldos anteriores cobrados (transferencia)', (:'d2'::jsonb #>> '{recaudo,transferencia,saldos_anteriores}')::numeric, 30000);
select prueba.igual('J2 reembolsos en efectivo', (:'d2'::jsonb #>> '{recaudo,efectivo,reembolsos}')::numeric, 20000);
select prueba.igual('J2 abonos retenidos', (:'d2'::jsonb #>> '{abonos,retenidos}')::numeric, 20000);
select prueba.igual('J2 efectivo esperado', (:'d2'::jsonb #>> '{caja,esperado}')::numeric, 165000);
select prueba.igual('J2 diferencia (cuadrado)', (:'d2'::jsonb #>> '{caja,diferencia}')::numeric, 0);
select prueba.igual('J2 transferencias', (:'d2'::jsonb #>> '{recaudo,transferencia,ingresos}')::numeric, 50000);
select prueba.igual('J2 por cobrar', (:'d2'::jsonb ->> 'por_cobrar')::numeric, 0);
select prueba.igual('J2 conciliación cuadra', ((:'d2'::jsonb #>> '{conciliacion,cuadra}')::boolean)::int, 1);
select prueba.igual('J2 diferencias de apertura detectadas', jsonb_array_length(:'d2'::jsonb #> '{cafeteria,diferencias_apertura}'), 1);

-- estados de los abonos
select prueba.igual('R3 abono aplicado', (select count(*) from f10_v_reservas where id = :'r3' and estado_abono = 'aplicado' and saldo = 0), 1);
select prueba.igual('R4 abono reembolsado', (select count(*) from f10_v_reservas where id = :'r4' and estado_abono = 'reembolsado'), 1);
select prueba.igual('R6 abono cancelado (retenido)', (select count(*) from f10_v_reservas where id = :'r6' and estado_abono = 'cancelado'), 1);

-- Ningún peso se cuenta dos veces: todo el dinero que entró en los dos días (neto de reembolsos)
-- es exactamente lo vendido más los abonos retenidos.
select prueba.igual('dinero recibido en 2 días = ventas + abonos retenidos',
  (select sum((datos #>> '{recaudo,efectivo,ingresos}')::numeric + (datos #>> '{recaudo,transferencia,ingresos}')::numeric
            - (datos #>> '{recaudo,efectivo,reembolsos}')::numeric - (datos #>> '{recaudo,transferencia,reembolsos}')::numeric)
   from f10_cierres where not anulado),
  (select sum(ventas_totales + (datos #>> '{abonos,retenidos}')::numeric) from f10_cierres where not anulado));

-- reportes
select prueba.igual('reporte: ventas totales del periodo', (f10_reporte('2026-11-30', '2026-12-01') #>> '{totales,ventas_totales}')::numeric, 369000);
select prueba.igual('reporte: Costeña vendidas', (select (x ->> 'unidades')::numeric from jsonb_array_elements(f10_reporte('2026-11-30', '2026-12-01') -> 'productos') x where x ->> 'nombre' = 'Costeña'), 21);

-- los cierres son inmutables; reabrir es solo del admin y solo la última jornada
update f10_cierres set ventas_totales = 0;
select prueba.igual('trabajador no puede editar cierres (RLS)', (select count(*) from f10_cierres where ventas_totales = 0), 0);
select prueba.espera_error(format($$select f10_reabrir_jornada(%L, 'me equivoqué')$$, :'j2'), 'administrador');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) \g /dev/null
select prueba.espera_error(format($$select f10_reabrir_jornada(%L, 'corregir conteo')$$, :'j1'), 'última jornada');
select f10_reabrir_jornada(:'j2', 'corregir conteo de Costeña') \g /dev/null
update f10_conteos c set final = 14 from f10_productos p where p.id = c.producto_id and c.jornada_id = :'j2' and p.nombre = 'Costeña';
select f10_cerrar_jornada(:'j2', 170000) as d3 \gset
select prueba.igual('J2 corregida: ventas cafetería', (:'d3'::jsonb #>> '{cafeteria,ventas}')::numeric, 30000);
select prueba.igual('J2: queda 1 cierre vigente y 1 anulado', (select count(*) filter (where not anulado) * 10 + count(*) filter (where anulado) from f10_cierres where jornada_id = :'j2'), 11);
select prueba.igual('respaldo incluye los cierres', jsonb_array_length(f10_respaldo() #> '{tablas,f10_cierres}'), 3);

reset role;
select prueba.espera_error($$update f10_cierres set ventas_totales = 0 where not anulado$$, 'no se modifican');
select prueba.espera_error($$delete from f10_cierres$$, 'no se eliminan');
select prueba.igual('auditoría registra los cambios', (select (count(*) > 50)::int from f10_auditoria), 1);
select 'TODAS LAS PRUEBAS PASARON';
