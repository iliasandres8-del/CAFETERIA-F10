-- Datos iniciales del Club Deportivo F-10. Se puede ejecutar varias veces sin duplicar.
-- Los precios de cafetería quedan en $0 para que el administrador los cargue desde la app
-- (pestaña Productos) con los valores del Excel de precios.

insert into public.f10_categorias (nombre, orden) values
  ('Cervezas', 1), ('Bebidas', 2), ('Mecatos', 3), ('Licores', 4)
on conflict do nothing;

insert into public.f10_productos (nombre, categoria_id)
select v.nombre, c.id
from (values
  ('Costeñita', 'Cervezas'), ('Costeña', 'Cervezas'), ('Negra', 'Cervezas'), ('Stella', 'Cervezas'), ('Smirnoff', 'Cervezas'),
  ('Gatorade', 'Bebidas'), ('Speed Max', 'Bebidas'), ('Hit', 'Bebidas'), ('Postobón', 'Bebidas'), ('Canada Dry', 'Bebidas'),
  ('Kola Román', 'Bebidas'), ('Cuatro', 'Bebidas'), ('Coca-Cola', 'Bebidas'), ('Agua', 'Bebidas'), ('Bretaña', 'Bebidas'),
  ('Ginger Soda', 'Bebidas'), ('Electrolit', 'Bebidas'), ('Force', 'Bebidas'), ('Hatsu', 'Bebidas'),
  ('Detodito', 'Mecatos'), ('Margarita', 'Mecatos'),
  ('Ron Medellín', 'Licores'), ('Aguardiente', 'Licores'), ('Ron Amarillo', 'Licores'), ('Real Amarillo', 'Licores'),
  ('JP Champagne', 'Licores')
) as v(nombre, categoria)
join public.f10_categorias c on c.nombre = v.categoria
where not exists (select 1 from public.f10_productos p where lower(btrim(p.nombre)) = lower(v.nombre));

-- Tarifas por hora (según el cartel de horarios del club). La hora es la de inicio del turno:
-- el último turno empieza a las 10:00 p. m., por eso la franja llega hasta las 23.
insert into public.f10_tarifas (tipo_dia, hora_desde, hora_hasta, precio)
select * from (values
  ('lun_jue', 15, 18, 60000),
  ('lun_jue', 18, 23, 80000),
  ('viernes', 15, 23, 100000),
  ('finde_festivo', 15, 23, 90000)
) as v(tipo_dia, hora_desde, hora_hasta, precio)
where not exists (select 1 from public.f10_tarifas);

-- Festivos de Colombia (el administrador puede agregar o quitar desde Configuración).
insert into public.f10_festivos (fecha, nombre) values
  ('2026-12-08', 'Inmaculada Concepción'), ('2026-12-25', 'Navidad'),
  ('2027-01-01', 'Año Nuevo'), ('2027-01-11', 'Reyes Magos'), ('2027-03-22', 'San José'),
  ('2027-03-25', 'Jueves Santo'), ('2027-03-26', 'Viernes Santo'), ('2027-05-01', 'Día del Trabajo'),
  ('2027-05-10', 'Ascensión'), ('2027-05-31', 'Corpus Christi'), ('2027-06-07', 'Sagrado Corazón'),
  ('2027-07-05', 'San Pedro y San Pablo'), ('2027-07-20', 'Independencia'), ('2027-08-07', 'Batalla de Boyacá'),
  ('2027-08-16', 'Asunción'), ('2027-10-18', 'Día de la Raza'), ('2027-11-01', 'Todos los Santos'),
  ('2027-11-15', 'Independencia de Cartagena'), ('2027-12-08', 'Inmaculada Concepción'), ('2027-12-25', 'Navidad')
on conflict do nothing;
