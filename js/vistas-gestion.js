/* Pantallas de Inventario, Cierre, Historial, Productos y Configuración. */
"use strict";

const Entradas = {}; // data-entrada → función(elemento) en cada tecla
document.addEventListener("input", (ev) => {
  const el = ev.target.closest("[data-entrada]");
  if (el && Entradas[el.dataset.entrada]) Entradas[el.dataset.entrada](el);
});
const pestanas = (actual, act, items) => `<div class="chips">${Object.entries(items).map(([k, t]) => `<button class="chip ${actual === k ? "activa" : ""}" data-act="${act}" data-t="${k}">${t}</button>`).join("")}</div>`;
const nombreCategoria = (id) => { const c = E.categorias.find((x) => x.id === id); return c ? c.nombre : "Sin categoría"; };
function opcionesProductos() {
  const activos = E.productos.filter((p) => p.activo);
  const cats = [...E.categorias.map((c) => [c.id, c.nombre]), [null, "Sin categoría"]];
  return cats.map(([id, nombre]) => {
    const ps = activos.filter((p) => (p.categoria_id || null) === id);
    return ps.length ? `<optgroup label="${esc(nombre)}">${ps.map((p) => `<option value="${p.id}">${esc(p.nombre)}</option>`).join("")}</optgroup>` : "";
  }).join("");
}

/* =====================================================================
   INVENTARIO
   ===================================================================== */
AlEntrar.inventario = async () => {
  if (E.invTab === "movimientos") {
    E.movsHist = await Api().select("f10_v_movimientos", { gte: { jornada_fecha: sumarDias(hoyISO(), -30) }, orden: [["creado", false]], limite: 500 });
  }
};
Acciones["inv-tab"] = async (el) => { E.invTab = el.dataset.t; pintar(); await AlEntrar.inventario(); pintar(); };

Vistas.inventario = () => {
  let h = cabecera("Inventario", "Vendidas = inicial + entradas − ajustes − conteo final",
    E.jornada ? `<button class="btn" data-act="nuevo-movimiento" data-tipo="entrada">+ Entrada</button><button class="btn sec" data-act="nuevo-movimiento" data-tipo="ajuste">+ Ajuste</button>` : "");
  h += `<div style="margin-bottom:14px">${pestanas(E.invTab, "inv-tab", { conteo: "Conteo del día", existencias: "Existencias", movimientos: "Movimientos" })}</div>`;
  if (E.invTab === "existencias") return h + vistaExistencias();
  if (E.invTab === "movimientos") return h + vistaMovimientos();
  if (!E.jornada) return h + sinJornada("El conteo se hace sobre la jornada abierta.");

  const c = E.calc.cafeteria;
  const primera = c.productos.every((p) => p.inicial_heredado == null);
  let filas = "", cat = null;
  for (const p of c.productos) {
    if (p.categoria !== cat) { cat = p.categoria; filas += `<tr class="grupo"><td colspan="7">${esc(cat)}</td></tr>`; }
    const difApertura = p.inicial_heredado != null && N(p.inicial) !== N(p.inicial_heredado);
    filas += `<tr>
      <td>${esc(p.nombre)}<div class="nota" style="margin:0">${plata(p.precio)}${difApertura ? ` · <span class="neg">cierre anterior: ${cant(p.inicial_heredado)}</span>` : ""}</div></td>
      <td class="der"><input class="cant" type="number" min="0" step="1" inputmode="numeric" value="${N(p.inicial)}" data-cambio="conteo" data-campo="inicial" data-id="${p.id}" data-foco="ini-${p.id}" aria-label="Inicial de ${esc(p.nombre)}" /></td>
      <td class="der num">${N(p.entradas) ? "+" + cant(p.entradas) : "·"}</td>
      <td class="der num">${N(p.ajustes) ? "−" + cant(p.ajustes) : "·"}</td>
      <td class="der"><input class="cant" type="number" min="0" step="1" inputmode="numeric" value="${p.final == null ? "" : N(p.final)}" placeholder="—" data-cambio="conteo" data-campo="final" data-id="${p.id}" data-foco="fin-${p.id}" aria-label="Conteo final de ${esc(p.nombre)}" /></td>
      <td class="der num ${N(p.vendidas) < 0 ? "neg" : ""}">${cant(p.vendidas)}</td>
      <td class="der num">${p.venta == null ? "—" : plata(p.venta)}</td></tr>`;
  }
  h += `${primera ? `<div class="alerta">Primera jornada: escribe en la columna <b>Inicial</b> las unidades con las que arrancas. Desde mañana se llenará sola con el conteo final de hoy.</div>` : ""}
  ${c.negativos.length ? `<div class="alerta bloqueo">Venta negativa en: ${esc(c.negativos.join(", "))}. Hay más unidades al final que al inicio: falta registrar una entrada o el conteo está mal.</div>` : ""}
  <div class="caja"><header><span>Conteo de ${esc(fechaLarga(E.jornada.fecha))}</span>
    <span>${c.sin_contar ? `<span class="etiqueta ambar">Faltan ${c.sin_contar} por contar</span>` : `<span class="etiqueta verde">Conteo completo</span>`}</span></header>
    <div class="cuerpo sin-relleno tabla-env"><table class="t"><thead><tr><th>Producto</th><th class="der">Inicial</th><th class="der">Entradas</th><th class="der">Ajustes</th><th class="der">Final</th><th class="der">Vendidas</th><th class="der">Venta</th></tr></thead>
    <tbody>${filas || `<tr><td colspan="7" class="vacio">No hay productos activos.</td></tr>`}
      <tr class="total"><td colspan="5">Total cafetería</td><td class="der num">${cant(c.unidades)}</td><td class="der num">${plata(c.ventas)}</td></tr></tbody></table></div></div>
  <div class="fila">${c.sin_contar ? `<button class="btn sec" data-act="completar-conteo">Los ${c.sin_contar} que faltan no tuvieron ventas</button>` : ""}
    <button class="btn sec" data-act="ir" data-vista="cierre">Ir al cierre →</button></div>
  <div class="nota">Cada número se guarda solo al salir de la casilla. Los ajustes (dañado, consumo interno, vencido, cortesía) descuentan unidades sin contarlas como venta.</div>`;
  return h;
};

Cambios["conteo"] = async (el) => {
  const campo = el.dataset.campo, txt = el.value.trim();
  let valor = txt === "" ? (campo === "final" ? null : 0) : Number(txt);
  if (valor != null && (!Number.isInteger(valor) || valor < 0)) { aviso("Escribe un número entero, sin decimales ni negativos.", true); el.value = ""; return; }
  await Api().update("f10_conteos", { jornada_id: E.jornada.id, producto_id: el.dataset.id }, { [campo]: valor });
  E.calc = await Api().rpc("f10_calcular_jornada", { p_jornada: E.jornada.id });
  pintar();
};
Acciones["completar-conteo"] = async () => {
  const faltan = E.calc.cafeteria.productos.filter((p) => p.final == null);
  const ok = await confirmar(`Se pondrá como conteo final lo que debería haber (inicial + entradas − ajustes) en <b>${faltan.length}</b> productos, es decir, cero ventas. Hazlo solo si de verdad no se vendieron.`, { boton: "Sí, no tuvieron ventas" });
  if (!ok) return;
  for (const p of faltan) {
    await Api().update("f10_conteos", { jornada_id: E.jornada.id, producto_id: p.id }, { final: Math.max(0, N(p.inicial) + N(p.entradas) - N(p.ajustes)) });
  }
  aviso("Conteo completado.");
  await refrescar();
};

function vistaExistencias() {
  const bajos = E.existencias.filter((x) => x.stock_bajo);
  const cats = [...E.categorias.map((c) => c.id), null];
  let filas = "";
  for (const id of cats) {
    const ps = E.existencias.filter((x) => (x.categoria_id || null) === id);
    if (!ps.length) continue;
    filas += `<tr class="grupo"><td colspan="4">${esc(nombreCategoria(id))}</td></tr>` + ps.map((x) => `<tr><td>${esc(x.nombre)}</td>
      <td class="der num ${x.stock_bajo ? "neg" : ""}">${cant(x.existencia)}</td><td class="der num">${N(x.stock_minimo) ? cant(x.stock_minimo) : "·"}</td>
      <td>${x.stock_bajo ? `<span class="etiqueta roja">Pocas unidades</span>` : ""}</td></tr>`).join("");
  }
  return `${bajos.length ? `<div class="alerta bloqueo">Pocas unidades: ${bajos.map((x) => `${esc(x.nombre)} (${cant(x.existencia)})`).join(", ")}.</div>` : ""}
    <div class="caja"><header>Existencias actuales</header><div class="cuerpo sin-relleno tabla-env"><table class="t"><thead><tr><th>Producto</th><th class="der">Existencia</th><th class="der">Mínimo</th><th></th></tr></thead><tbody>${filas || `<tr><td class="vacio" colspan="4">Sin productos.</td></tr>`}</tbody></table></div></div>
    <div class="nota">${E.jornada ? "Con la jornada abierta se muestra el conteo final si ya se hizo; si no, inicial + entradas − ajustes (lo vendido hoy aún no se descuenta)." : "Corresponde al conteo final del último cierre."}</div>`;
}

function vistaMovimientos() {
  const lista = E.movsHist;
  if (!lista) return `<div class="vacio">Cargando…</div>`;
  return `<div class="caja"><header>Entradas y ajustes de los últimos 30 días (${lista.length})</header><div class="cuerpo sin-relleno tabla-env">
    ${lista.length ? `<table class="t"><thead><tr><th>Fecha</th><th>Producto</th><th>Movimiento</th><th class="der">Cantidad</th><th>Nota</th><th>Registró</th><th></th></tr></thead><tbody>
    ${lista.map((m) => `<tr class="${m.anulado ? "anulado" : ""}"><td>${esc(fechaCorta(m.jornada_fecha))} ${horaReloj(m.creado)}</td><td>${esc(m.producto)}</td>
      <td><span class="etiqueta ${m.tipo === "entrada" ? "verde" : "ambar"}">${m.tipo === "entrada" ? "Entrada" : "Ajuste: " + esc(MOTIVO[m.motivo])}</span></td>
      <td class="der num">${m.tipo === "entrada" ? "+" : "−"}${cant(m.cantidad)}</td><td>${esc(m.nota)}${m.anulado ? ` <small>(anulado: ${esc(m.anulado_motivo)})</small>` : ""}</td><td>${esc(m.creado_por_nombre || "")}</td>
      <td class="der">${!m.anulado && E.jornada && m.jornada_id === E.jornada.id ? `<button class="btn mini peligro" data-act="anular" data-tabla="f10_movimientos" data-id="${m.id}">Anular</button>` : ""}</td></tr>`).join("")}
    </tbody></table>` : `<div class="vacio">Sin movimientos.</div>`}</div></div>`;
}

Acciones["nuevo-movimiento"] = (el) => {
  if (!E.jornada) return aviso("Abre la jornada para registrar inventario.", true);
  const tipo = el.dataset.tipo;
  const motivos = Object.fromEntries(Object.entries(MOTIVO).filter(([k]) => k !== "compra"));
  abrirModal({
    titulo: tipo === "entrada" ? "Entrada de mercancía" : "Ajuste de inventario (no es venta)",
    cuerpo: `<input type="hidden" name="id" value="${uuid()}" /><input type="hidden" name="egreso_id" value="${uuid()}" />
      <div class="campo"><label>Producto</label><select name="producto" required><option value="">Selecciona…</option>${opcionesProductos()}</select></div>
      <div class="fila">
        <div class="campo corto"><label>Cantidad</label><input type="number" name="cantidad" min="1" step="1" inputmode="numeric" required autofocus /></div>
        ${tipo === "ajuste" ? `<div class="campo"><label>Motivo</label><select name="motivo">${opciones(motivos)}</select></div>` : ""}
      </div>
      <div class="campo"><label>Nota (opcional)</label><input name="nota" maxlength="140" placeholder="${tipo === "entrada" ? "Proveedor o factura" : "Qué pasó"}" /></div>
      ${tipo === "entrada" ? `<div class="campo"><label>¿Se pagó con efectivo de la caja? Escribe cuánto (opcional)</label><input type="number" name="pagado" min="0" step="1" inputmode="numeric" placeholder="0" /></div>
        <div class="nota" style="margin:0">Si escribes un valor, se registra también como egreso de caja para que el efectivo cuadre.</div>` : ""}`,
    async alEnviar(d) {
      const prod = E.productos.find((p) => p.id === d.producto);
      await Api().insert("f10_movimientos", { id: d.id, jornada_id: E.jornada.id, producto_id: d.producto, tipo, motivo: tipo === "entrada" ? "compra" : d.motivo, cantidad: N(d.cantidad), nota: d.nota.trim() });
      if (tipo === "entrada" && N(d.pagado) > 0) {
        await Api().insert("f10_egresos", { id: d.egreso_id, jornada_id: E.jornada.id, tipo: "compra_mercancia", medio: "efectivo", valor: N(d.pagado), descripcion: `Compra: ${cant(d.cantidad)} × ${prod ? prod.nombre : "producto"}` });
      }
      aviso(tipo === "entrada" ? "Entrada registrada." : "Ajuste registrado.");
      await refrescar();
    },
  });
};

/* =====================================================================
   CIERRE DE CAJA
   ===================================================================== */
const lin = (texto, valor, cls = "") => `<div class="linea-c ${cls}"><span>${texto}</span><span>${valor}</span></div>`;

/* Resumen completo de una jornada a partir del JSON de f10_calcular_jornada (o del cierre guardado). */
function resumenCierre(d) {
  const ef = d.recaudo.efectivo, tr = d.recaudo.transferencia, k = d.conciliacion, caja = d.caja;
  const vendidos = d.cafeteria.productos.filter((p) => N(p.vendidas) !== 0);
  const reservas = d.canchas.reservas;
  return `<div class="dos">
    <div class="caja"><header>A · B · C  Ventas del día</header><div class="cuerpo">
      ${lin("Ventas de cafetería", plata(d.cafeteria.ventas))}
      ${lin(pl(d.cafeteria.unidades, "unidad vendida", "unidades vendidas"), "", "sub")}
      ${lin("Ventas de canchas", plata(d.canchas.ventas))}
      ${lin(`${pl(d.canchas.alquileres, "alquiler", "alquileres")} · ${pl(d.canchas.horas, "hora", "horas")}`, "", "sub")}
      ${lin("Ventas totales", plata(d.ventas_totales), "total")}
      ${N(d.abonos.retenidos) ? lin("Abonos retenidos (reservas canceladas sin devolución)", plata(d.abonos.retenidos), "sub") : ""}
    </div></div>
    <div class="caja"><header>E · ¿Cómo se pagaron las ventas de hoy?</header><div class="cuerpo">
      ${lin("Pagado hoy en efectivo", plata(k.pagado_hoy_efectivo))}
      ${lin("Pagado hoy por transferencia", plata(k.pagado_hoy_transferencia))}
      ${lin("Abonos recibidos en días anteriores", plata(k.abonos_anteriores))}
      ${lin("Pendiente por cobrar", plata(k.por_cobrar))}
      ${lin("Total que respalda las ventas", plata(N(k.pagado_hoy_efectivo) + N(k.pagado_hoy_transferencia) + N(k.abonos_anteriores) + N(k.por_cobrar)), "total")}
      <div class="nota">${k.cuadra ? "✓ Coincide con las ventas totales: cada peso vendido está pagado hoy, pagado antes o por cobrar." : "⚠️ No coincide con las ventas totales."}</div>
    </div></div>
  </div>
  <div class="caja"><header>D · Dinero que se movió hoy</header><div class="cuerpo sin-relleno tabla-env"><table class="t">
    <thead><tr><th>Concepto</th><th class="der">Efectivo</th><th class="der">Transferencia</th></tr></thead><tbody>
    <tr><td>Cafetería</td><td class="der num">${plata(ef.cafeteria)}</td><td class="der num">${plata(tr.cafeteria)}</td></tr>
    <tr><td>Canchas de hoy</td><td class="der num">${plata(ef.canchas_hoy)}</td><td class="der num">${plata(tr.canchas_hoy)}</td></tr>
    <tr><td>Abonos nuevos (reservas futuras)</td><td class="der num">${plata(ef.abonos_nuevos)}</td><td class="der num">${plata(tr.abonos_nuevos)}</td></tr>
    <tr><td>Saldos de días anteriores</td><td class="der num">${plata(ef.saldos_anteriores)}</td><td class="der num">${plata(tr.saldos_anteriores)}</td></tr>
    <tr class="total"><td>Total recibido</td><td class="der num">${plata(ef.ingresos)}</td><td class="der num">${plata(tr.ingresos)}</td></tr>
    <tr><td>Reembolsos de abonos</td><td class="der num">${plata(-N(ef.reembolsos))}</td><td class="der num">${plata(-N(tr.reembolsos))}</td></tr>
    <tr><td>Egresos</td><td class="der num">${plata(-N(ef.egresos))}</td><td class="der num">${plata(-N(tr.egresos))}</td></tr>
    </tbody></table></div></div>
  <div class="dos">
    <div class="caja"><header>Efectivo que debería haber en la caja</header><div class="cuerpo">
      ${lin("Base de caja", plata(caja.base))}
      ${lin("+ Efectivo de cafetería (venta − transferencias)", plata(ef.cafeteria))}
      ${lin("+ Canchas de hoy en efectivo", plata(ef.canchas_hoy))}
      ${lin("+ Abonos nuevos en efectivo", plata(ef.abonos_nuevos))}
      ${lin("+ Saldos anteriores en efectivo", plata(ef.saldos_anteriores))}
      ${lin("− Reembolsos en efectivo", plata(ef.reembolsos))}
      ${lin("− Egresos en efectivo", plata(ef.egresos))}
      ${lin("Efectivo esperado", plata(caja.esperado), "total")}
    </div></div>
    <div class="caja"><header>Abonos y cartera</header><div class="cuerpo">
      ${lin("Abonos recibidos hoy", plata(d.abonos.recibidos_hoy))}
      ${lin("Abonos anteriores aplicados hoy", plata(d.abonos.aplicados_anteriores))}
      ${lin("Dinero pendiente por cobrar de hoy", plata(d.por_cobrar))}
      ${lin("Total de transferencias recibidas", plata(tr.ingresos), "total")}
    </div></div>
  </div>
  <details class="caja"><summary style="padding:12px 16px;cursor:pointer;font-weight:600;font-size:13.5px">Detalle de cafetería (${vendidos.length} productos con movimiento)</summary>
    <div class="tabla-env"><table class="t"><thead><tr><th>Producto</th><th class="der">Inicial</th><th class="der">Entradas</th><th class="der">Ajustes</th><th class="der">Final</th><th class="der">Vendidas</th><th class="der">Precio</th><th class="der">Venta</th></tr></thead><tbody>
    ${d.cafeteria.productos.filter((p) => N(p.vendidas) || N(p.entradas) || N(p.ajustes)).map((p) => `<tr><td>${esc(p.nombre)}</td><td class="der num">${cant(p.inicial)}</td><td class="der num">${cant(p.entradas)}</td><td class="der num">${cant(p.ajustes)}</td><td class="der num">${cant(p.final)}</td><td class="der num ${N(p.vendidas) < 0 ? "neg" : ""}">${cant(p.vendidas)}</td><td class="der num">${plata(p.precio)}</td><td class="der num">${p.venta == null ? "—" : plata(p.venta)}</td></tr>`).join("") || `<tr><td colspan="8" class="vacio">Sin movimiento.</td></tr>`}
    </tbody></table></div></details>
  <details class="caja"><summary style="padding:12px 16px;cursor:pointer;font-weight:600;font-size:13.5px">Detalle de canchas (${reservas.length} reservas)</summary>
    <div class="tabla-env"><table class="t"><thead><tr><th>Hora</th><th>Cancha</th><th>Cliente</th><th>Estado</th><th class="der">Precio</th><th class="der">Abono anterior</th><th class="der">Pagado hoy</th><th class="der">Saldo</th></tr></thead><tbody>
    ${reservas.map((r) => `<tr><td>${horaTxt(r.hora_inicio)}${r.horas > 1 ? ` (${r.horas} h)` : ""}</td><td>${r.cancha}</td><td>${esc(r.cliente || "—")}</td><td>${etiqueta(ESTADO_RESERVA[r.estado])}</td><td class="der num">${plata(r.precio)}</td><td class="der num">${plata(r.abono_anterior)}</td><td class="der num">${plata(N(r.pagado_hoy_efectivo) + N(r.pagado_hoy_transferencia))}</td><td class="der num ${N(r.saldo) > 0 ? "neg" : ""}">${plata(r.saldo)}</td></tr>`).join("") || `<tr><td colspan="8" class="vacio">Sin reservas.</td></tr>`}
    </tbody></table></div></details>`;
}

function cajaResultado(esperado, contado) {
  if (contado === "" || contado == null) return `<div class="resultado pendiente"><div>Escribe el efectivo contado para ver el resultado</div></div>`;
  const dif = N(contado) - N(esperado);
  const r = dif === 0 ? "cuadrado" : dif > 0 ? "sobrante" : "faltante";
  return `<div class="resultado ${r}"><div class="gr">${dif === 0 ? "✓ Caja cuadrada" : `${dif > 0 ? "Sobrante" : "Faltante"} de ${plata(Math.abs(dif))}`}</div>
    <div>Esperado ${plata(esperado)} · contado ${plata(contado)}</div></div>`;
}

Vistas.cierre = () => {
  let h = cabecera("Cierre de caja", E.jornada ? esc(fechaLarga(E.jornada.fecha)) : "");
  if (!E.jornada) {
    const u = E.ultimosCierres[E.ultimosCierres.length - 1];
    return h + sinJornada("No hay jornada abierta para cerrar.") + (u ? `<div class="caja"><header>Último cierre: ${esc(fechaLarga(u.fecha))}</header><div class="cuerpo"><button class="btn sec" data-act="ver-cierre" data-id="${u.id}">Ver el cierre</button></div></div>` : "");
  }
  const d = E.calc;
  const bloqueos = d.alertas.filter((a) => a.nivel === "bloqueo"), avisos = d.alertas.filter((a) => a.nivel !== "bloqueo");
  h += `<div class="caja"><header>1 · Revisión antes de cerrar</header><div class="cuerpo">
    ${bloqueos.map((a) => `<div class="alerta bloqueo">⛔ ${esc(a.texto)}</div>`).join("")}
    ${avisos.map((a) => `<div class="alerta">⚠️ ${esc(a.texto)}</div>`).join("")}
    ${!bloqueos.length ? `<div class="alerta ok">✓ Listo para cerrar: inventario contado y reservas del día resueltas.${avisos.length ? " Revisa los avisos de arriba." : ""}</div>` : ""}
    <div class="fila">${d.cafeteria.sin_contar ? `<button class="btn sec" data-act="ir" data-vista="inventario">Ir a contar el inventario</button>` : ""}${d.canchas.sin_resolver ? `<button class="btn sec" data-act="ir-canchas-jornada">Ir a resolver reservas</button>` : ""}</div>
  </div></div>
  <div class="caja"><header>2 · Cifras del día</header><div class="cuerpo" style="background:var(--fondo)">${resumenCierre(d)}</div></div>
  <div class="caja"><header>3 · Efectivo contado y cierre</header><div class="cuerpo">
    <div class="dos">
      <div>
        <div class="campo contado"><label>Efectivo contado en la caja (incluye la base)</label><input type="number" min="0" step="1" inputmode="numeric" id="contado" value="${esc(E.contado)}" data-entrada="contado" data-foco="contado" placeholder="0" /></div>
        <div class="campo" style="margin-top:10px"><label>Notas del cierre (opcional)</label><input id="notas-cierre" maxlength="300" data-foco="notas-cierre" placeholder="Algo que deba saber el administrador" /></div>
      </div>
      <div id="resultado-caja">${cajaResultado(d.caja.esperado, E.contado)}</div>
    </div>
    <button class="btn ancho" style="margin-top:14px;min-height:50px;font-size:15px" data-act="cerrar-jornada" ${bloqueos.length ? "disabled" : ""}>🔒 Cerrar la jornada</button>
    <div class="nota">Al cerrar se guarda una copia de todas estas cifras y la jornada queda bloqueada. Solo el administrador puede reabrirla, dejando registrado el motivo.</div>
  </div></div>`;
  return h;
};
Entradas["contado"] = (el) => { E.contado = el.value; $("#resultado-caja").innerHTML = cajaResultado(E.calc.caja.esperado, E.contado); };
Acciones["ir-canchas-jornada"] = async () => { E.fechaCanchas = E.jornada.fecha; await ir("canchas"); };
Acciones["cerrar-jornada"] = async () => {
  if (E.contado === "") { aviso("Escribe el efectivo contado en la caja.", true); $("#contado").focus(); return; }
  const contado = N(E.contado), esperado = N(E.calc.caja.esperado), dif = contado - esperado;
  const notas = $("#notas-cierre").value.trim();
  const ok = await confirmar(`Vas a cerrar la jornada del <b>${esc(fechaLarga(E.jornada.fecha))}</b>.<br><br>Ventas totales: <b>${plata(E.calc.ventas_totales)}</b><br>Efectivo esperado: <b>${plata(esperado)}</b><br>Efectivo contado: <b>${plata(contado)}</b><br>Resultado: <b>${dif === 0 ? "caja cuadrada" : (dif > 0 ? "sobrante de " : "faltante de ") + plata(Math.abs(dif))}</b><br><br>Después de cerrar no se podrá modificar.`, { titulo: "Cerrar la jornada", boton: "Cerrar jornada", peligro: true });
  if (!ok) return;
  const datos = await Api().rpc("f10_cerrar_jornada", { p_jornada: E.jornada.id, p_efectivo_contado: contado, p_notas: notas });
  E.contado = "";
  E.vista = "panel";
  aviso("Jornada cerrada y guardada.");
  await refrescar();
  mostrarCierre({ datos, fecha: datos.jornada.fecha, notas, cerrado_en: new Date().toISOString() });
};

/* ---------- ver un cierre guardado ---------- */
function mostrarCierre(c, extra = "") {
  const d = c.datos;
  window.__cierreVisto = c;
  abrirModal({
    titulo: `Cierre del ${esc(fechaLarga(c.fecha))}`,
    ancha: true,
    cuerpo: `${cajaResultado(d.caja.esperado, d.caja.contado)}${c.notas ? `<div class="alerta">📝 ${esc(c.notas)}</div>` : ""}
      ${d.alertas.filter((a) => a.nivel !== "bloqueo").map((a) => `<div class="alerta">⚠️ ${esc(a.texto)}</div>`).join("")}${resumenCierre(d)}`,
    botones: `${extra}<button type="button" class="btn sec" data-act="exportar-cierre" data-f="pdf">📄 PDF</button><button type="button" class="btn sec" data-act="exportar-cierre" data-f="excel">📊 Excel</button><button type="button" class="btn" data-act="cerrar-modal">Cerrar</button>`,
  });
}
Acciones["ver-cierre"] = async (el) => {
  const [c] = await Api().select("f10_cierres", { eq: { id: el.dataset.id } });
  if (!c) return aviso("No se encontró el cierre.", true);
  const esUltima = E.ultima && E.ultima.id === c.jornada_id && !E.jornada;
  mostrarCierre(c, esAdmin() && esUltima && !c.anulado ? `<button type="button" class="btn peligro" data-act="reabrir" data-id="${c.jornada_id}">Reabrir jornada</button>` : "");
};
Acciones["exportar-cierre"] = (el) => (el.dataset.f === "pdf" ? Exportar.pdfCierre(window.__cierreVisto) : Exportar.excelCierre(window.__cierreVisto));
Acciones["reabrir"] = async (el) => {
  const motivo = await confirmar("El cierre actual quedará anulado (no se borra) y la jornada volverá a estar abierta para corregirla. Después habrá que cerrarla de nuevo.", { titulo: "Reabrir jornada", motivo: "Motivo de la reapertura", boton: "Reabrir", peligro: true });
  if (!motivo) return;
  await Api().rpc("f10_reabrir_jornada", { p_jornada: el.dataset.id, p_motivo: motivo });
  aviso("Jornada reabierta.");
  await refrescar();
};

/* =====================================================================
   HISTORIAL Y REPORTES
   ===================================================================== */
function rangoFechas() {
  const hoy = hoyISO(), d = aFecha(hoy);
  if (E.rango === "semana") { const lunes = sumarDias(hoy, -((d.getDay() + 6) % 7)); return [lunes, sumarDias(lunes, 6)]; }
  if (E.rango === "mes") return [hoy.slice(0, 8) + "01", isoLocal(new Date(d.getFullYear(), d.getMonth() + 1, 0))];
  if (E.rango === "mes-pasado") return [isoLocal(new Date(d.getFullYear(), d.getMonth() - 1, 1)), isoLocal(new Date(d.getFullYear(), d.getMonth(), 0))];
  if (E.rango === "90") return [sumarDias(hoy, -89), hoy];
  return [E.desde || sumarDias(hoy, -29), E.hasta || hoy];
}
AlEntrar.historial = async () => {
  const [desde, hasta] = rangoFechas();
  E.desde = desde; E.hasta = hasta;
  E.reporte = await Api().rpc("f10_reporte", { p_desde: desde, p_hasta: hasta });
};
Acciones["rango"] = async (el) => { E.rango = el.dataset.t; if (E.rango !== "otro") { E.desde = null; E.hasta = null; } await AlEntrar.historial(); pintar(); };
Cambios["rango-fecha"] = async (el) => { E.rango = "otro"; E[el.dataset.campo] = el.value; await AlEntrar.historial(); pintar(); };
Acciones["agrupar"] = (el) => { E.agrupar = el.dataset.t; pintar(); };
Acciones["exportar-reporte"] = () => Exportar.excelReporte(E.reporte);

function agruparDias(dias, modo) {
  if (modo !== "semana" && modo !== "mes") return null;
  const grupos = new Map();
  for (const x of dias) {
    const clave = modo === "mes" ? x.fecha.slice(0, 7) : sumarDias(x.fecha, -((aFecha(x.fecha).getDay() + 6) % 7));
    const g = grupos.get(clave) || { clave, dias: 0, ventas_cafeteria: 0, ventas_canchas: 0, ventas_totales: 0, efectivo: 0, transferencias: 0, diferencia: 0, alquileres: 0 };
    g.dias++;
    for (const k of ["ventas_cafeteria", "ventas_canchas", "ventas_totales", "efectivo", "transferencias", "diferencia", "alquileres"]) g[k] += N(x[k]);
    grupos.set(clave, g);
  }
  return [...grupos.values()];
}

Vistas.historial = () => {
  let h = cabecera("Historial y reportes", "Cierres guardados, comparación por día, semana y mes", E.reporte ? `<button class="btn sec" data-act="exportar-reporte">📊 Exportar a Excel</button>` : "");
  h += `<div class="caja"><div class="cuerpo fila">
    ${pestanas(E.rango, "rango", { semana: "Esta semana", mes: "Este mes", "mes-pasado": "Mes pasado", "90": "90 días", otro: "Personalizado" })}
    <div class="fecha-nav"><input type="date" value="${E.desde || ""}" data-cambio="rango-fecha" data-campo="desde" aria-label="Desde" /><span>a</span><input type="date" value="${E.hasta || ""}" data-cambio="rango-fecha" data-campo="hasta" aria-label="Hasta" /></div>
  </div></div>`;
  const r = E.reporte;
  if (!r) return h + `<div class="vacio">Cargando…</div>`;
  const t = r.totales, modo = E.agrupar || "dia", grupos = agruparDias(r.dias, modo);
  h += `<div class="tarjetas">
    <div class="tarjeta fuerte"><div class="et">Ventas totales</div><div class="val">${plata(t.ventas_totales)}</div><div class="det">${t.dias} jornadas cerradas</div></div>
    <div class="tarjeta"><div class="et">Cafetería</div><div class="val">${plata(t.ventas_cafeteria)}</div></div>
    <div class="tarjeta"><div class="et">Canchas</div><div class="val">${plata(t.ventas_canchas)}</div><div class="det">${cant(t.alquileres)} alquileres</div></div>
    <div class="tarjeta"><div class="et">Recibido en efectivo</div><div class="val">${plata(t.efectivo)}</div></div>
    <div class="tarjeta"><div class="et">Recibido por transferencia</div><div class="val">${plata(t.transferencias)}</div></div>
    <div class="tarjeta ${N(t.diferencia) < 0 ? "roja" : ""}"><div class="et">Diferencias de caja (suma)</div><div class="val">${plata(t.diferencia)}</div></div>
  </div>
  <div class="caja"><header>Ventas por jornada</header><div class="cuerpo">${graficaCierres(r.dias.slice(-31))}</div></div>
  <div class="caja"><header><span>Comparación</span>${pestanas(modo, "agrupar", { dia: "Por día", semana: "Por semana", mes: "Por mes" })}</header><div class="cuerpo sin-relleno tabla-env">
    ${r.dias.length ? `<table class="t"><thead><tr><th>${modo === "dia" ? "Fecha" : modo === "semana" ? "Semana del" : "Mes"}</th><th class="der">Cafetería</th><th class="der">Canchas</th><th class="der">Total</th><th class="der">Efectivo</th><th class="der">Transferencias</th><th class="der">Diferencia de caja</th>${modo === "dia" ? "<th></th>" : `<th class="der">Jornadas</th>`}</tr></thead><tbody>
    ${(grupos || r.dias).map((x) => `<tr ${grupos ? "" : `class="clic" data-act="ver-cierre" data-id="${x.id}"`}>
      <td>${grupos ? (modo === "mes" ? esc(aFecha(x.clave + "-01").toLocaleDateString("es-CO", { month: "long", year: "numeric" })) : esc(fechaCorta(x.clave))) : esc(fechaCorta(x.fecha))}</td>
      <td class="der num">${plata(x.ventas_cafeteria)}</td><td class="der num">${plata(x.ventas_canchas)}</td><td class="der num"><b>${plata(x.ventas_totales)}</b></td>
      <td class="der num">${plata(x.efectivo)}</td><td class="der num">${plata(x.transferencias)}</td>
      <td class="der num ${N(x.diferencia) < 0 ? "neg" : N(x.diferencia) > 0 ? "pos" : ""}">${N(x.diferencia) === 0 ? "✓" : plata(x.diferencia)}</td>
      ${grupos ? `<td class="der num">${x.dias}</td>` : `<td class="der"><span class="etiqueta gris">Ver</span></td>`}</tr>`).join("")}
    <tr class="total"><td>Total</td><td class="der num">${plata(t.ventas_cafeteria)}</td><td class="der num">${plata(t.ventas_canchas)}</td><td class="der num">${plata(t.ventas_totales)}</td><td class="der num">${plata(t.efectivo)}</td><td class="der num">${plata(t.transferencias)}</td><td class="der num">${plata(t.diferencia)}</td><td></td></tr>
    </tbody></table>` : `<div class="vacio">No hay cierres en este periodo.</div>`}</div></div>
  <div class="caja"><header>Productos más vendidos del periodo</header><div class="cuerpo sin-relleno tabla-env">
    ${r.productos.length ? `<table class="t"><thead><tr><th>#</th><th>Producto</th><th>Categoría</th><th class="der">Unidades</th><th class="der">Venta</th></tr></thead><tbody>
    ${r.productos.slice(0, 25).map((p, i) => `<tr><td>${i + 1}</td><td>${esc(p.nombre)}</td><td>${esc(p.categoria)}</td><td class="der num">${cant(p.unidades)}</td><td class="der num">${plata(p.venta)}</td></tr>`).join("")}</tbody></table>` : `<div class="vacio">Sin ventas de cafetería en este periodo.</div>`}</div></div>`;
  return h;
};

/* =====================================================================
   PRODUCTOS
   ===================================================================== */
Vistas.productos = () => {
  const admin = esAdmin();
  let h = cabecera("Productos", admin ? "Catálogo, categorías y precios de venta" : "Catálogo y precios (solo el administrador puede modificarlos)",
    admin ? `<button class="btn" data-act="editar-producto">+ Producto</button><button class="btn sec" data-act="editar-categoria">+ Categoría</button><button class="btn sec" data-act="importar-precios">⬆ Importar precios de Excel</button>` : "");
  const sinPrecio = E.productos.filter((p) => p.activo && N(p.precio) === 0).length;
  if (sinPrecio) h += `<div class="alerta">${sinPrecio} productos activos tienen precio $0: sus ventas se calcularán en cero hasta que les pongas precio.</div>`;
  const cats = [...E.categorias, { id: null, nombre: "Sin categoría" }];
  let filas = "";
  for (const c of cats) {
    const ps = E.productos.filter((p) => (p.categoria_id || null) === c.id);
    if (!ps.length && c.id === null) continue;
    filas += `<tr class="grupo"><td colspan="${admin ? 5 : 4}">${esc(c.nombre)} (${ps.filter((p) => p.activo).length}) ${admin && c.id ? `<button class="btn mini sec" style="float:right" data-act="editar-categoria" data-id="${c.id}">Editar</button>` : ""}</td></tr>`;
    filas += ps.map((p) => { const x = E.existencias.find((e) => e.producto_id === p.id); return `<tr style="${p.activo ? "" : "opacity:.5"}">
      <td>${esc(p.nombre)} ${p.activo ? "" : `<span class="etiqueta gris">Inactivo</span>`}</td>
      <td class="der num ${N(p.precio) === 0 && p.activo ? "neg" : ""}">${plata(p.precio)}</td>
      <td class="der num">${x ? cant(x.existencia) : "·"}</td><td class="der num">${N(p.stock_minimo) ? cant(p.stock_minimo) : "·"}</td>
      ${admin ? `<td class="der"><button class="btn mini sec" data-act="editar-producto" data-id="${p.id}">Editar</button></td>` : ""}</tr>`; }).join("");
  }
  h += `<div class="caja"><div class="cuerpo sin-relleno tabla-env"><table class="t"><thead><tr><th>Producto</th><th class="der">Precio de venta</th><th class="der">Existencia</th><th class="der">Stock mínimo</th>${admin ? "<th></th>" : ""}</tr></thead><tbody>${filas}</tbody></table></div></div>
  <div class="nota">Un cambio de precio aplica a la jornada abierta y a las siguientes; los cierres ya guardados conservan el precio que tenían.</div>`;
  return h;
};

Acciones["editar-producto"] = (el) => {
  const p = E.productos.find((x) => x.id === el.dataset.id) || { nombre: "", precio: "", stock_minimo: 0, activo: true, categoria_id: E.categorias[0] ? E.categorias[0].id : null };
  abrirModal({
    titulo: p.id ? "Editar producto" : "Nuevo producto",
    cuerpo: `<div class="campo"><label>Nombre</label><input name="nombre" value="${esc(p.nombre)}" required maxlength="80" autofocus autocomplete="off" /></div>
      <div class="campo"><label>Categoría</label><select name="categoria"><option value="">Sin categoría</option>${E.categorias.map((c) => `<option value="${c.id}" ${c.id === p.categoria_id ? "selected" : ""}>${esc(c.nombre)}</option>`).join("")}</select></div>
      <div class="fila"><div class="campo"><label>Precio de venta</label><input type="number" name="precio" min="0" step="50" inputmode="numeric" value="${p.precio === "" ? "" : N(p.precio)}" required /></div>
      <div class="campo"><label>Stock mínimo (0 = sin alerta)</label><input type="number" name="minimo" min="0" step="1" inputmode="numeric" value="${N(p.stock_minimo)}" /></div></div>
      ${p.id ? `<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="activo" ${p.activo ? "checked" : ""} /> Producto activo (aparece en el inventario)</label>` : ""}`,
    botones: `${p.id ? `<button type="submit" class="btn peligro" name="accion" value="eliminar" formnovalidate>Eliminar</button>` : ""}<button type="button" class="btn sec" data-act="cerrar-modal">Cancelar</button><button class="btn" type="submit" name="accion" value="guardar">Guardar</button>`,
    async alEnviar(d, form, boton) {
      if (boton && boton.value === "eliminar") {
        try { await Api().remove("f10_productos", { id: p.id }); aviso("Producto eliminado."); }
        catch (e) {
          if (e.codigo !== "23503") throw e;
          await Api().update("f10_productos", { id: p.id }, { activo: false });
          aviso("Tiene historial: no se borró, quedó inactivo.");
        }
      } else {
        const fila = { nombre: d.nombre.trim(), categoria_id: d.categoria || null, precio: N(d.precio), stock_minimo: N(d.minimo) };
        if (p.id) await Api().update("f10_productos", { id: p.id }, { ...fila, activo: d.activo === "on" });
        else await Api().insert("f10_productos", fila);
        aviso("Producto guardado.");
      }
      await refrescar();
    },
  });
};
Acciones["editar-categoria"] = (el) => {
  const c = E.categorias.find((x) => x.id === el.dataset.id) || { nombre: "", orden: E.categorias.length + 1 };
  abrirModal({
    titulo: c.id ? "Editar categoría" : "Nueva categoría",
    cuerpo: `<div class="fila"><div class="campo"><label>Nombre</label><input name="nombre" value="${esc(c.nombre)}" required maxlength="60" autofocus /></div>
      <div class="campo corto"><label>Orden</label><input type="number" name="orden" value="${N(c.orden)}" step="1" /></div></div>`,
    botones: `${c.id ? `<button type="submit" class="btn peligro" name="accion" value="eliminar" formnovalidate>Eliminar</button>` : ""}<button type="button" class="btn sec" data-act="cerrar-modal">Cancelar</button><button class="btn" type="submit">Guardar</button>`,
    async alEnviar(d, form, boton) {
      if (boton && boton.value === "eliminar") await Api().remove("f10_categorias", { id: c.id });
      else if (c.id) await Api().update("f10_categorias", { id: c.id }, { nombre: d.nombre.trim(), orden: N(d.orden) });
      else await Api().insert("f10_categorias", { nombre: d.nombre.trim(), orden: N(d.orden) });
      aviso("Categorías actualizadas.");
      await refrescar();
    },
  });
};

/* Importar precios desde el Excel del club: toma de cada fila el primer texto como nombre
   y el último número como precio, y muestra la comparación antes de aplicar nada. */
const normalizar = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
Acciones["importar-precios"] = () => {
  let cambios = [];
  abrirModal({
    titulo: "Importar precios desde Excel", ancha: true,
    cuerpo: `<div class="campo"><label>Archivo de precios (.xlsx, .xls o .csv)</label><input type="file" id="archivo-precios" accept=".xlsx,.xls,.csv" /></div>
      <div class="nota" style="margin:0">De cada fila se toma el primer texto como nombre del producto y el último número como precio. Nada se guarda hasta que pulses «Aplicar».</div>
      <div id="vista-importar"></div>`,
    botones: `<button type="button" class="btn sec" data-act="cerrar-modal">Cancelar</button><button class="btn" type="submit" id="btn-importar" disabled>Aplicar</button>`,
    alAbrir(form) {
      $("#archivo-precios", form).addEventListener("change", async (ev) => {
        const archivo = ev.target.files[0];
        if (!archivo) return;
        try {
          const libro = XLSX.read(await archivo.arrayBuffer(), { type: "array" });
          const vistos = new Map();
          for (const hoja of libro.SheetNames) {
            for (const fila of XLSX.utils.sheet_to_json(libro.Sheets[hoja], { header: 1, defval: null })) {
              const nombre = fila.find((v) => typeof v === "string" && /[a-záéíóúñ]{2}/i.test(v));
              const numeros = fila.map((v) => (typeof v === "number" ? v : typeof v === "string" && /^\s*\$?\s*[\d.,]+\s*$/.test(v) ? Number(v.replace(/[^\d]/g, "")) : null)).filter((v) => v != null && v >= 100);
              if (nombre && numeros.length) vistos.set(normalizar(nombre), { nombre: nombre.trim(), precio: Math.round(numeros[numeros.length - 1]) });
            }
          }
          cambios = [...vistos.entries()].map(([clave, v]) => {
            const actual = E.productos.find((p) => normalizar(p.nombre) === clave);
            return { ...v, actual, accion: !actual ? "crear" : N(actual.precio) !== v.precio ? "actualizar" : "igual" };
          });
          const utiles = cambios.filter((c) => c.accion !== "igual");
          $("#vista-importar", form).innerHTML = cambios.length ? `<div class="tabla-env" style="max-height:46vh;overflow:auto"><table class="t"><thead><tr><th>Producto en el archivo</th><th class="der">Precio actual</th><th class="der">Precio nuevo</th><th>Qué se hará</th></tr></thead><tbody>
            ${cambios.map((c) => `<tr><td>${esc(c.nombre)}</td><td class="der num">${c.actual ? plata(c.actual.precio) : "—"}</td><td class="der num">${plata(c.precio)}</td><td>${c.accion === "crear" ? `<span class="etiqueta ambar">Crear producto</span>` : c.accion === "actualizar" ? `<span class="etiqueta verde">Actualizar precio</span>` : `<span class="etiqueta gris">Sin cambio</span>`}</td></tr>`).join("")}</tbody></table></div>
            <div class="nota">${utiles.length} cambios por aplicar. Los productos nuevos quedan sin categoría para que los ubiques después.</div>` : `<div class="alerta">No se encontraron filas con nombre y precio en el archivo.</div>`;
          $("#btn-importar", form).disabled = !utiles.length;
        } catch (e) { $("#vista-importar", form).innerHTML = `<div class="alerta bloqueo">No se pudo leer el archivo: ${esc(e.message)}</div>`; }
      });
    },
    async alEnviar() {
      let n = 0;
      for (const c of cambios) {
        if (c.accion === "crear") { await Api().insert("f10_productos", { nombre: c.nombre, precio: c.precio }); n++; }
        else if (c.accion === "actualizar") { await Api().update("f10_productos", { id: c.actual.id }, { precio: c.precio }); n++; }
      }
      aviso(`${n} productos actualizados.`);
      await refrescar();
    },
  });
};

/* =====================================================================
   CONFIGURACIÓN (solo administrador)
   ===================================================================== */
AlEntrar.config = async () => {
  if (!esAdmin()) return;
  if (E.cfgTab === "usuarios") E.usuarios = await Api().rpc("f10_listar_usuarios");
  if (E.cfgTab === "auditoria") {
    const [aud, usuarios] = await Promise.all([
      Api().select("f10_auditoria", { orden: [["fecha", false]], limite: 150 }),
      Api().select("f10_usuarios"),
    ]);
    E.auditoria = aud.map((a) => ({ ...a, quien: (usuarios.find((u) => u.user_id === a.usuario) || {}).nombre || "Sistema" }));
  }
};
Acciones["cfg-tab"] = async (el) => { E.cfgTab = el.dataset.t; pintar(); await AlEntrar.config(); pintar(); };

Vistas.config = () => {
  let h = cabecera("Configuración", "Tarifas, festivos, usuarios, respaldo y auditoría");
  if (!esAdmin()) return h + `<div class="alerta">Esta sección es solo para el administrador.</div>`;
  h += `<div style="margin-bottom:14px">${pestanas(E.cfgTab, "cfg-tab", { tarifas: "Tarifas de canchas", festivos: "Festivos", usuarios: "Usuarios", respaldo: "Respaldo", auditoria: "Auditoría" })}</div>`;
  if (E.cfgTab === "tarifas") {
    h += `<div class="caja"><header><span>Precio por hora según el día y la hora de inicio</span><button class="btn mini" data-act="editar-tarifa">+ Franja</button></header><div class="cuerpo sin-relleno tabla-env"><table class="t"><thead><tr><th>Tipo de día</th><th>Desde</th><th>Hasta</th><th class="der">Precio por hora</th><th></th></tr></thead><tbody>
      ${E.tarifas.map((t) => `<tr><td>${TIPO_DIA[t.tipo_dia]}</td><td>${horaTxt(t.hora_desde)}</td><td>${horaTxt(t.hora_hasta)}</td><td class="der num">${plata(t.precio)}</td><td class="der"><button class="btn mini sec" data-act="editar-tarifa" data-id="${t.id}">Editar</button></td></tr>`).join("") || `<tr><td colspan="5" class="vacio">Sin tarifas.</td></tr>`}
      </tbody></table></div></div><div class="nota">«Hasta» es la hora en que termina el último turno de esa franja. Las reservas ya creadas conservan su precio.</div>`;
  } else if (E.cfgTab === "festivos") {
    const desde = sumarDias(hoyISO(), -7);
    h += `<div class="caja"><header>Agregar festivo</header><div class="cuerpo"><form data-form="festivo" class="fila">
        <div class="campo"><label>Fecha</label><input type="date" name="fecha" required /></div>
        <div class="campo"><label>Nombre</label><input name="nombre" maxlength="60" placeholder="Ej.: Día de la Independencia" /></div>
        <button class="btn azul" type="submit">Agregar</button></form>
        <div class="nota">Un festivo usa la tarifa de sábado, domingo y festivos, aunque caiga entre semana.</div></div></div>
      <div class="caja"><header>Próximos festivos</header><div class="cuerpo sin-relleno tabla-env"><table class="t"><tbody>
      ${E.festivos.filter((f) => f.fecha >= desde).map((f) => `<tr><td>${esc(fechaLarga(f.fecha))}</td><td>${esc(f.nombre)}</td><td class="der"><button class="btn mini peligro" data-act="quitar-festivo" data-fecha="${f.fecha}">Quitar</button></td></tr>`).join("") || `<tr><td class="vacio">Sin festivos registrados.</td></tr>`}
      </tbody></table></div></div>`;
  } else if (E.cfgTab === "usuarios") {
    h += `<div class="caja"><header>Autorizar a una persona</header><div class="cuerpo"><form data-form="autorizar" class="fila">
        <div class="campo"><label>Correo</label><input type="email" name="email" required placeholder="persona@correo.com" /></div>
        <div class="campo"><label>Nombre</label><input name="nombre" required maxlength="60" /></div>
        <div class="campo corto"><label>Rol</label><select name="rol"><option value="trabajador">Trabajador</option><option value="admin">Administrador</option></select></div>
        <button class="btn azul" type="submit">Autorizar</button></form>
        <div class="nota">La persona entra a la página, pulsa «Primera vez: activar mi acceso», escribe este correo y elige su propia contraseña. El <b>trabajador</b> registra la operación y hace el cierre; el <b>administrador</b> además cambia precios, tarifas y usuarios, y puede reabrir una jornada.</div></div></div>
      <div class="caja"><header>Personal autorizado</header><div class="cuerpo sin-relleno tabla-env">${E.usuarios ? `<table class="t"><thead><tr><th>Nombre</th><th>Correo</th><th>Rol</th><th>Estado</th><th></th></tr></thead><tbody>
      ${E.usuarios.map((u) => `<tr><td>${esc(u.nombre)}</td><td>${esc(u.email)}</td><td>${u.rol === "admin" ? "Administrador" : "Trabajador"}</td><td>${u.activo ? `<span class="etiqueta verde">Activo</span>` : `<span class="etiqueta ambar">Aún no activa su cuenta</span>`}</td>
        <td class="der">${u.email === E.perfil.email ? `<span class="nota">(tú)</span>` : `<button class="btn mini peligro" data-act="quitar-usuario" data-email="${esc(u.email)}">Quitar</button>`}</td></tr>`).join("") || `<tr><td colspan="5" class="vacio">Solo estás tú. Autoriza al personal arriba.</td></tr>`}</tbody></table>` : `<div class="vacio">Cargando…</div>`}</div></div>`;
  } else if (E.cfgTab === "respaldo") {
    h += `<div class="caja"><header>Respaldo de la información</header><div class="cuerpo">
      <p style="margin-top:0">Descarga una copia completa de todos los datos del sistema (productos, jornadas, inventario, reservas, pagos, egresos y cierres) en un archivo que puedes guardar en tu computador o en Drive.</p>
      <div class="fila"><button class="btn" data-act="respaldo" data-f="json">⬇ Descargar respaldo completo</button><button class="btn sec" data-act="respaldo" data-f="excel">📊 Descargar en Excel</button></div>
      <div class="nota">Recomendación: descarga un respaldo cada semana. La base de datos está en el plan gratuito de Supabase, que no incluye copias de seguridad automáticas descargables.</div></div></div>`;
  } else if (E.cfgTab === "auditoria") {
    const NOMBRES = { INSERT: "Creó", UPDATE: "Modificó", DELETE: "Eliminó" };
    h += `<div class="caja"><header>Últimos 150 cambios</header><div class="cuerpo sin-relleno tabla-env">${E.auditoria ? `<table class="t"><thead><tr><th>Cuándo</th><th>Quién</th><th>Acción</th><th>Dónde</th><th>Detalle</th></tr></thead><tbody>
      ${E.auditoria.map((a) => `<tr><td>${esc(new Date(a.fecha).toLocaleString("es-CO", { dateStyle: "short", timeStyle: "short" }))}</td><td>${esc(a.quien)}</td><td>${NOMBRES[a.accion]}</td><td>${esc(a.tabla.replace("f10_", ""))}</td><td style="font-size:12px;color:var(--gris)">${esc(detalleAuditoria(a))}</td></tr>`).join("")}</tbody></table>` : `<div class="vacio">Cargando…</div>`}</div></div>`;
  }
  return h;
};
function detalleAuditoria(a) {
  if (a.accion !== "UPDATE") { const f = a.despues || a.antes || {}; return ["nombre", "cliente", "descripcion", "fecha", "valor", "cantidad", "email", "estado"].filter((k) => f[k] != null && f[k] !== "").map((k) => `${k}: ${f[k]}`).join(" · "); }
  return Object.keys(a.despues).filter((k) => JSON.stringify(a.despues[k]) !== JSON.stringify(a.antes[k]) && k !== "actualizado" && k !== "datos").map((k) => `${k}: ${a.antes[k] ?? "—"} → ${a.despues[k] ?? "—"}`).join(" · ");
}

Acciones["editar-tarifa"] = (el) => {
  const t = E.tarifas.find((x) => x.id === el.dataset.id) || { tipo_dia: "lun_jue", hora_desde: 15, hora_hasta: 23, precio: "" };
  const horas = (sel, desde, hasta) => Array.from({ length: hasta - desde + 1 }, (_, i) => desde + i).map((x) => `<option value="${x}" ${x === sel ? "selected" : ""}>${horaTxt(x)}</option>`).join("");
  abrirModal({
    titulo: t.id ? "Editar franja de tarifa" : "Nueva franja de tarifa",
    cuerpo: `<div class="campo"><label>Tipo de día</label><select name="tipo">${opciones(TIPO_DIA, t.tipo_dia)}</select></div>
      <div class="fila"><div class="campo"><label>Desde (primer turno)</label><select name="desde">${horas(t.hora_desde, 5, 23)}</select></div>
      <div class="campo"><label>Hasta (fin del último turno)</label><select name="hasta">${horas(t.hora_hasta, 6, 24)}</select></div></div>
      <div class="campo"><label>Precio por hora</label><input type="number" name="precio" min="0" step="1000" inputmode="numeric" value="${t.precio === "" ? "" : N(t.precio)}" required /></div>`,
    botones: `${t.id ? `<button type="submit" class="btn peligro" name="accion" value="eliminar" formnovalidate>Eliminar</button>` : ""}<button type="button" class="btn sec" data-act="cerrar-modal">Cancelar</button><button class="btn" type="submit">Guardar</button>`,
    async alEnviar(d, form, boton) {
      const fila = { tipo_dia: d.tipo, hora_desde: Number(d.desde), hora_hasta: Number(d.hasta), precio: N(d.precio) };
      try {
        if (boton && boton.value === "eliminar") await Api().remove("f10_tarifas", { id: t.id });
        else {
          if (fila.hora_hasta <= fila.hora_desde) throw new Error("La hora final debe ser posterior a la inicial.");
          if (t.id) await Api().update("f10_tarifas", { id: t.id }, fila); else await Api().insert("f10_tarifas", fila);
        }
      } catch (e) { if (e.codigo === "23P01") throw new Error("Esa franja se cruza con otra del mismo tipo de día."); throw e; }
      aviso("Tarifas actualizadas.");
      await refrescar();
    },
  });
};
Formularios["festivo"] = async (d) => { await Api().insert("f10_festivos", { fecha: d.fecha, nombre: (d.nombre || "").trim() }); aviso("Festivo agregado."); await refrescar(); };
Acciones["quitar-festivo"] = async (el) => { await Api().remove("f10_festivos", { fecha: el.dataset.fecha }); aviso("Festivo quitado."); await refrescar(); };
Formularios["autorizar"] = async (d, form) => {
  await Api().rpc("f10_autorizar_correo", { p_email: d.email, p_nombre: d.nombre, p_rol: d.rol });
  aviso(`${d.email} quedó autorizado.`);
  form.reset();
  await refrescar();
};
Acciones["quitar-usuario"] = async (el) => {
  if (!(await confirmar(`¿Quitar el acceso de <b>${esc(el.dataset.email)}</b>? No podrá volver a entrar.`, { boton: "Quitar acceso", peligro: true }))) return;
  await Api().rpc("f10_quitar_usuario", { p_email: el.dataset.email });
  aviso("Acceso retirado.");
  await refrescar();
};
Acciones["respaldo"] = async (el) => {
  aviso("Preparando el respaldo…");
  const r = await Api().rpc("f10_respaldo");
  if (el.dataset.f === "excel") Exportar.excelRespaldo(r); else Exportar.descargar(`respaldo-f10-${hoyISO()}.json`, new Blob([JSON.stringify(r, null, 1)], { type: "application/json" }));
};
