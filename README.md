# Club Deportivo F-10 · Ventas, inventario y cierre de caja

Aplicación web (celular, tablet y computador) para registrar la operación diaria del club y hacer el cierre de caja.

## Cómo funciona un día

1. **Abrir la jornada** (Panel): fecha y base de caja. El inventario inicial se llena solo con el conteo final del cierre anterior.
2. **Durante el día**: reservas y abonos (Canchas / Abonos), transferencias de cafetería y egresos (Caja), entradas y ajustes de mercancía (Inventario).
3. **Al final**: marcar cada reserva del día como jugada, no asistió o cancelada; escribir el conteo final del inventario y el efectivo contado. El sistema calcula todo y guarda el cierre bloqueado.

## Reglas contables

- Unidades vendidas = inicial + entradas − ajustes − conteo final. Los ajustes (dañado, consumo interno, vencido, cortesía) no cuentan como venta.
- La venta de una cancha se reconoce el día que se juega. Un abono es un anticipo: se clasifica solo según la fecha en que entró y la fecha de la reserva, y se aplica cuando la reserva se marca como jugada. Nunca se cuenta dos veces.
- Efectivo de cafetería = venta de cafetería − transferencias de cafetería (por eso hay que anotar cada transferencia).
- Efectivo esperado = base + efectivo de cafetería + canchas en efectivo + abonos y saldos en efectivo − reembolsos − egresos.
- Un cierre no se modifica. Solo el administrador puede reabrir la última jornada, dejando el motivo; el cierre anterior queda anulado, no borrado.

## Estructura

| Ruta | Contenido |
|---|---|
| `index.html`, `css/`, `js/` | La aplicación (HTML, CSS y JavaScript sin compilación) |
| `js/config.js` | Dirección del proyecto de Supabase y su clave publicable |
| `db/schema.sql` | Tablas, reglas, cálculos y seguridad (prefijo `f10_`) |
| `db/seed.sql` | Categorías, productos, tarifas del cartel y festivos |
| `db/pruebas/escenario.sql` | Prueba de la lógica contable con dos jornadas completas |

El cálculo del cierre vive en la función `f10_calcular_jornada` de la base de datos, para que sea igual en todos los dispositivos.

## Instalación

1. En Supabase, ejecutar `db/schema.sql` y luego `db/seed.sql` (SQL Editor). Ya está aplicado en el proyecto `panel-personal`.
2. Publicar la carpeta en un hosting estático (GitHub Pages, Netlify o Vercel).
3. En Supabase → Authentication → URL Configuration, agregar la dirección publicada a **Redirect URLs** para que el correo de confirmación vuelva a la app.
4. El administrador autoriza a cada persona en **Configuración → Usuarios**. La persona entra, pulsa «Primera vez: activar mi acceso» y elige su contraseña.

## Probar la lógica contable

```bash
psql -d <base_de_pruebas_vacía> -f db/schema.sql -f db/seed.sql -f db/pruebas/escenario.sql
```

La base de pruebas necesita el esquema `auth` de Supabase (o uno equivalente con `auth.users` y `auth.uid()`). Nunca se ejecuta contra producción.
