/* Pantallas de operación diaria: Panel, Caja, Canchas y Abonos. */
"use strict";

/* Formularios en línea: <form data-form="nombre"> → Formularios.nombre(datos, form) */
const Formularios = {};
document.addEventListener("submit", async (ev) => {
  const form = ev.target.closest("form[data-form]");
  if (!form) return;
  ev.preventDefault();
  if (form.dataset.ocupado) return;
  if (!form.checkValidity()) { form.reportValidity(); return; }
  form.dataset.ocupado = "1";
  const btn = $("button[type=submit]", form);
  if (btn) btn.disabled = true;
  // Se limpia de inmediato (así se ve que quedó registrado y se puede digitar el siguiente);
  // si el guardado falla, se devuelve lo escrito para no tener que repetirlo.
  const datos = Object.fromEntries(new FormData(form));
  const escrito = [...form.elements].filter((el) => el.name && el.type !== "hidden").map((el) => [el, el.value]);
  form.reset();
  try {
    await Formularios[form.dataset.form](datos, form);
    // identificador nuevo para el próximo registro (el anterior evita guardar dos veces el mismo)
    form.querySelectorAll("input[type=hidden][name=id]").forEach((el) => (el.value = uuid()));
  } catch (e) {
    escrito.forEach(([el, v]) => { if (el.value === el.defaultValue) el.value = v; });
    fallo(e);
  } finally { delete form.dataset.ocupado; if (btn) btn.disabled = false; }
});

const opciones = (obj, sel) => Object.entries(obj).map(([v, t]) => `<option value="${v}" ${v === sel ? "selected" : ""}>${esc(t)}</option>`).join("");
const etiqueta = ([texto, color]) => `<span class="etiqueta ${color}">${esc(texto)}</span>`;

function graficaCierres(cierres) {
  if (!cierres.length) return `<div class="vacio">Aún no hay cierres guardados.</div>`;
  const max = Math.max(1, ...cierres.map((c) => N(c.ventas_totales)));
  return `<div class="barras">${cierres.map((c) => {
    const hc = Math.round((N(c.ventas_cafeteria) / max) * 104), hk = Math.round((N(c.ventas_canchas) / max) * 104);
    return `<div class="col" title="${esc(fechaCorta(c.fecha))}: ${plata(c.ventas_totales)}">
      <span class="tip">${Math.round(N(c.ventas_totales) / 1000)}k</span>
      <div class="pila"><div class="b-cafe" style="height:${hc}px"></div><div class="b-can" style="height:${hk}px"></div></div>
      <div class="dia">${esc(fechaCorta(c.fecha).split(",")[0])} ${aFecha(c.fecha).getDate()}</div></div>`;
  }).join("")}</div>
  <div class="leyenda"><span style="--c:var(--azul-2)">Cafetería</span><span style="--c:var(--rojo)">Canchas</span><span>Valores en miles de pesos</span></div>`;
}

/* =====================================================================
   PANEL
   ===================================================================== */
Vistas.panel = () => {
  const hoy = hoyISO();
  let h = cabecera("Panel", esc(fechaLarga(hoy)));
  if (!E.jornada) {
    const min = E.ultima ? sumarDias(E.ultima.fecha, 1) : "";
    if (min && min > hoy) {
      h += `<div class="caja"><header>Jornada de hoy cerrada</header><div class="cuerpo">
        <div class="alerta ok">✓ La jornada del ${esc(fechaLarga(E.ultima.fecha))} ya está cerrada. La siguiente se podrá abrir a partir del ${esc(fechaLarga(min))}.</div>
        <div class="fila">${E.ultimosCierres.length ? `<button class="btn sec" data-act="ver-cierre" data-id="${E.ultimosCierres[E.ultimosCierres.length - 1].id}">Ver el último cierre</button>` : ""}<button class="btn sec" data-act="ir" data-vista="canchas">Ver reservas</button></div>
        <div class="nota">Se pueden crear reservas para otros días desde Canchas. Si llega un abono después del cierre, regístralo al abrir la siguiente jornada: entrará como dinero de ese día.</div>
      </div></div>`;
      h += `<div class="caja"><header>Ventas de los últimos cierres</header><div class="cuerpo">${graficaCierres(E.ultimosCierres)}</div></div>`;
      return h;
    }
    const sugerida = hoy;
    h += `<div class="caja"><header>Abrir la jornada</header><div class="cuerpo">
      <form data-form="abrir-jornada" class="fila">
        <div class="campo"><label>Fecha de la jornada</label><input type="date" name="fecha" value="${sugerida}" ${min ? `min="${min}"` : ""} max="${hoy}" required /></div>
        <div class="campo"><label>Base de caja (efectivo con el que se abre)</label><input type="number" name="base" min="0" step="1000" inputmode="numeric" value="0" required /></div>
        <button class="btn" type="submit">Abrir jornada</button>
      </form>
      <div class="nota">Al abrir, el inventario inicial se llena solo con el conteo final del último cierre. ${E.ultima ? `Último cierre: <b>${esc(fechaLarga(E.ultima.fecha))}</b>.` : "Como es la primera jornada, deberás escribir el inventario inicial una sola vez."}</div>
    </div></div>`;
  } else {
    const c = E.calc, j = E.jornada;
    if (j.fecha < hoy) h += `<div class="alerta bloqueo">La jornada abierta es del ${esc(fechaLarga(j.fecha))}. Haz el cierre para poder abrir la de hoy.</div>`;
    const ef = c.recaudo.efectivo, tr = c.recaudo.transferencia;
    const contado = c.cafeteria.sin_contar === 0;
    const efConocido = N(ef.canchas_hoy) + N(ef.abonos_nuevos) + N(ef.saldos_anteriores) + (contado ? N(ef.cafeteria) : 0);
    const bajos = E.existencias.filter((x) => x.stock_bajo).length;
    const resHoy = c.canchas.reservas.length;
    h += `<div class="tarjetas">
      <div class="tarjeta fuerte"><div class="et">Ventas del día</div><div class="val">${plata(c.ventas_totales)}</div><div class="det">${contado ? "Cafetería + canchas" : "Falta la cafetería (se calcula con el conteo final)"}</div></div>
      <div class="tarjeta"><div class="et">Ventas de cafetería</div><div class="val">${contado ? plata(c.cafeteria.ventas) : "—"}</div><div class="det">${contado ? pl(c.cafeteria.unidades, "unidad vendida", "unidades vendidas") : `Faltan ${c.cafeteria.sin_contar} productos por contar`}</div></div>
      <div class="tarjeta"><div class="et">Ventas de canchas</div><div class="val">${plata(c.canchas.ventas)}</div><div class="det">${pl(c.canchas.alquileres, "alquiler", "alquileres")} · ${pl(c.canchas.horas, "hora", "horas")}</div></div>
      <div class="tarjeta"><div class="et">Recibido en efectivo</div><div class="val">${plata(efConocido)}</div><div class="det">${contado ? "Incluye cafetería" : "Solo canchas y abonos por ahora"}</div></div>
      <div class="tarjeta"><div class="et">Recibido por transferencia</div><div class="val">${plata(tr.ingresos)}</div><div class="det">Cafetería ${plata(tr.cafeteria)} · canchas ${plata(N(tr.ingresos) - N(tr.cafeteria))}</div></div>
      <div class="tarjeta ${c.canchas.sin_resolver ? "roja" : ""}"><div class="et">Reservas pendientes de hoy</div><div class="val">${c.canchas.sin_resolver}</div><div class="det">de ${resHoy} reservas del día</div></div>
      <div class="tarjeta"><div class="et">Abonos registrados hoy</div><div class="val">${plata(c.abonos.recibidos_hoy)}</div><div class="det">Abonos anteriores aplicados: ${plata(c.abonos.aplicados_anteriores)}</div></div>
      <div class="tarjeta ${bajos ? "roja" : ""}"><div class="et">Estado del inventario</div><div class="val">${bajos}</div><div class="det">productos con pocas unidades</div></div>
    </div>
    <div class="caja"><header>Acciones rápidas</header><div class="cuerpo fila">
      <button class="btn" data-act="nueva-reserva">+ Reserva o alquiler</button>
      <button class="btn azul" data-act="ir" data-vista="caja">+ Transferencia de cafetería</button>
      <button class="btn sec" data-act="nuevo-movimiento" data-tipo="entrada">+ Entrada de mercancía</button>
      <button class="btn sec" data-act="ir" data-vista="caja">+ Egreso de caja</button>
      <button class="btn sec" data-act="ir" data-vista="cierre">Ir al cierre →</button>
    </div></div>`;
    if (c.alertas.length) h += `<div class="caja"><header>Pendientes y avisos</header><div class="cuerpo">${c.alertas.map((a) => `<div class="alerta ${a.nivel === "bloqueo" ? "bloqueo" : ""}">${a.nivel === "bloqueo" ? "⛔" : "⚠️"} ${esc(a.texto)}</div>`).join("")}</div></div>`;
  }
  h += `<div class="caja"><header>Ventas de los últimos cierres</header><div class="cuerpo">${graficaCierres(E.ultimosCierres)}</div></div>`;
  return h;
};

Formularios["abrir-jornada"] = async (d) => {
  await Api().rpc("f10_abrir_jornada", { p_fecha: d.fecha, p_base: N(d.base) });
  E.fechaCanchas = d.fecha;
  aviso("Jornada abierta.");
  await refrescar();
};

/* =====================================================================
   CAJA (dinero que entra y sale durante la jornada)
   ===================================================================== */
Vistas.caja = () => {
  let h = cabecera("Caja", "Transferencias de cafetería, egresos y todos los movimientos de dinero del día");
  if (!E.jornada) return h + sinJornada("Para registrar dinero debe haber una jornada abierta.");
  const c = E.calc, ef = c.recaudo.efectivo, tr = c.recaudo.transferencia;
  h += `<div class="dos">
    <div class="caja"><header>Transferencia recibida por cafetería</header><div class="cuerpo">
      <form data-form="pago-cafeteria" class="fila">
        <input type="hidden" name="id" value="${uuid()}" />
        <div class="campo corto"><label>Valor</label><input type="number" name="valor" min="1" step="1" inputmode="numeric" required data-foco="caf-valor" /></div>
        <div class="campo"><label>Nota (opcional)</label><input name="nota" maxlength="120" placeholder="Nombre de quien transfirió" data-foco="caf-nota" /></div>
        <button class="btn azul" type="submit">Registrar</button>
      </form>
      <div class="nota">El efectivo de cafetería no se registra venta por venta: el sistema lo deduce (venta por inventario menos estas transferencias). Por eso es importante anotar <b>cada</b> transferencia.</div>
    </div></div>
    <div class="caja"><header>Egreso (dinero que sale)</header><div class="cuerpo">
      <form data-form="egreso" class="fila">
        <input type="hidden" name="id" value="${uuid()}" />
        <div class="campo"><label>Tipo</label><select name="tipo">${opciones(TIPO_EGRESO)}</select></div>
        <div class="campo corto"><label>Sale de</label><select name="medio">${opciones(MEDIO)}</select></div>
        <div class="campo corto"><label>Valor</label><input type="number" name="valor" min="1" step="1" inputmode="numeric" required data-foco="egr-valor" /></div>
        <div class="campo"><label>Descripción</label><input name="descripcion" maxlength="140" required placeholder="Ej.: hielo, domicilio" data-foco="egr-desc" /></div>
        <button class="btn azul" type="submit">Registrar</button>
      </form>
    </div></div>
  </div>
  <div class="tarjetas">
    <div class="tarjeta"><div class="et">Efectivo por canchas y abonos</div><div class="val">${plata(N(ef.canchas_hoy) + N(ef.abonos_nuevos) + N(ef.saldos_anteriores))}</div></div>
    <div class="tarjeta"><div class="et">Transferencias recibidas</div><div class="val">${plata(tr.ingresos)}</div></div>
    <div class="tarjeta"><div class="et">Egresos en efectivo</div><div class="val">${plata(ef.egresos)}</div></div>
    <div class="tarjeta"><div class="et">Reembolsos</div><div class="val">${plata(N(ef.reembolsos) + N(tr.reembolsos))}</div></div>
  </div>
  <div class="caja"><header>Dinero recibido hoy (${E.pagos.filter((p) => !p.anulado).length})</header><div class="cuerpo sin-relleno tabla-env">${tablaPagos(E.pagos, true)}</div></div>
  <div class="caja"><header>Egresos de hoy (${E.egresos.filter((p) => !p.anulado).length})</header><div class="cuerpo sin-relleno tabla-env">
    ${E.egresos.length ? `<table class="t"><thead><tr><th>Hora</th><th>Tipo</th><th>Descripción</th><th>Sale de</th><th class="der">Valor</th><th>Registró</th><th></th></tr></thead><tbody>
      ${E.egresos.map((e) => `<tr class="${e.anulado ? "anulado" : ""}"><td>${horaReloj(e.creado)}</td><td>${esc(TIPO_EGRESO[e.tipo])}</td><td>${esc(e.descripcion)}${e.anulado ? ` <small>(anulado: ${esc(e.anulado_motivo)})</small>` : ""}</td><td>${MEDIO[e.medio]}</td><td class="der num">${plata(e.valor)}</td><td>${esc(e.creado_por_nombre || "")}</td>
      <td class="der">${e.anulado ? "" : `<button class="btn mini peligro" data-act="anular" data-tabla="f10_egresos" data-id="${e.id}">Anular</button>`}</td></tr>`).join("")}
    </tbody></table>` : `<div class="vacio">Sin egresos registrados.</div>`}
  </div></div>`;
  return h;
};

function tablaPagos(pagos, conAnular) {
  if (!pagos.length) return `<div class="vacio">Sin movimientos registrados.</div>`;
  return `<table class="t"><thead><tr><th>${conAnular ? "Hora" : "Fecha"}</th><th>Concepto</th><th>Detalle</th><th>Medio</th><th class="der">Valor</th><th>Registró</th>${conAnular ? "<th></th>" : ""}</tr></thead><tbody>
    ${pagos.map((p) => `<tr class="${p.anulado ? "anulado" : ""}"><td>${conAnular ? horaReloj(p.creado) : esc(fechaCorta(p.jornada_fecha))}</td>
      <td>${esc(CLASE_PAGO[p.clase])}</td>
      <td>${p.reserva_id ? `Cancha ${p.cancha} · ${esc(fechaCorta(p.reserva_fecha))} ${horaTxt(p.hora_inicio)}${p.cliente ? " · " + esc(p.cliente) : ""}` : esc(p.nota || "")}${p.anulado ? ` <small>(anulado: ${esc(p.anulado_motivo)})</small>` : ""}</td>
      <td>${MEDIO[p.medio]}</td><td class="der num">${p.concepto === "reembolso" ? "-" : ""}${plata(p.valor)}</td><td>${esc(p.creado_por_nombre || "")}</td>
      ${conAnular ? `<td class="der">${p.anulado ? "" : `<button class="btn mini peligro" data-act="anular" data-tabla="f10_pagos" data-id="${p.id}">Anular</button>`}</td>` : ""}</tr>`).join("")}
  </tbody></table>`;
}

Formularios["pago-cafeteria"] = async (d) => {
  await Api().insert("f10_pagos", { id: d.id, jornada_id: E.jornada.id, concepto: "cafeteria", medio: "transferencia", valor: N(d.valor), nota: (d.nota || "").trim() });
  aviso("Transferencia registrada.");
  await refrescar();
};
Formularios["egreso"] = async (d) => {
  await Api().insert("f10_egresos", { id: d.id, jornada_id: E.jornada.id, tipo: d.tipo, medio: d.medio, valor: N(d.valor), descripcion: d.descripcion.trim() });
  aviso("Egreso registrado.");
  await refrescar();
};
Acciones["anular"] = async (el) => {
  const motivo = await confirmar("El registro no se borra: queda marcado como anulado y deja de contar en el cierre.", { titulo: "Anular registro", motivo: "Motivo de la anulación", boton: "Anular", peligro: true });
  if (!motivo) return;
  await Api().rpc("f10_anular", { p_tabla: el.dataset.tabla, p_id: el.dataset.id, p_motivo: motivo });
  aviso("Registro anulado.");
  await refrescar();
};

/* =====================================================================
   CANCHAS
   ===================================================================== */
AlEntrar.canchas = async () => {
  E.reservasDia = await Api().select("f10_v_reservas", { eq: { fecha: E.fechaCanchas }, orden: [["hora_inicio"], ["cancha"]] });
};

Vistas.canchas = () => {
  const f = E.fechaCanchas, tipo = tipoDia(f), horas = horasDelDia(f);
  const esFestivo = E.festivos.find((x) => x.fecha === f);
  const vivas = E.reservasDia.filter((r) => r.estado === "reservada" || r.estado === "jugada");
  const otras = E.reservasDia.filter((r) => r.estado === "cancelada" || r.estado === "no_asistio");
  const jugadas = E.reservasDia.filter((r) => r.estado === "jugada");
  let h = cabecera("Canchas", `${esc(fechaLarga(f))} · tarifa de ${TIPO_DIA[tipo].toLowerCase()}${esFestivo ? ` (${esc(esFestivo.nombre || "festivo")})` : ""}`,
    `<button class="btn" data-act="nueva-reserva">+ Nueva reserva</button>`);
  h += `<div class="caja"><div class="cuerpo">
    <div class="fecha-nav">
      <button class="btn sec" data-act="fecha-canchas" data-d="-1" aria-label="Día anterior">‹</button>
      <input type="date" value="${f}" data-cambio="fecha-canchas" aria-label="Fecha" />
      <button class="btn sec" data-act="fecha-canchas" data-d="1" aria-label="Día siguiente">›</button>
      <button class="btn sec" data-act="fecha-canchas" data-d="hoy">Hoy</button>
      ${E.jornada && E.jornada.fecha !== f ? `<button class="btn sec" data-act="fecha-canchas" data-d="jornada">Jornada abierta</button>` : ""}
    </div>
    <div class="tabla-env" style="margin-top:14px"><div class="rejilla">
      <div></div>${[1, 2, 3, 4].map((n) => `<div class="enc">Cancha ${n}</div>`).join("")}
      ${horas.map((hr) => `<div class="hora">${horaTxt(hr)}<small>${plata(precioReserva(f, hr, 1))}</small></div>` + [1, 2, 3, 4].map((n) => {
        const r = vivas.find((x) => x.cancha === n && x.hora_inicio <= hr && hr < x.hora_inicio + x.horas);
        if (!r) return `<button class="celda" data-act="nueva-reserva" data-cancha="${n}" data-hora="${hr}" aria-label="Reservar cancha ${n} a las ${horaTxt(hr)}">+</button>`;
        const debe = r.estado === "jugada" && N(r.saldo) > 0;
        return `<button class="celda res ${r.estado === "jugada" ? "jugada" : ""} ${debe ? "debe" : ""} ${hr > r.hora_inicio ? "cont" : ""}" data-act="ver-reserva" data-id="${r.id}">
          <b>${esc(r.cliente || "Sin nombre")}</b>
          <small>${r.estado === "jugada" ? "Jugada" : "Reservada"} · ${N(r.saldo) > 0 ? `debe ${plata(r.saldo)}` : "pagada"}</small></button>`;
      }).join("")).join("")}
    </div></div>
    <div class="leyenda"><span style="--c:var(--azul-2)">Reservada</span><span style="--c:var(--verde)">Jugada y pagada</span><span style="--c:var(--rojo)">Jugada con saldo pendiente</span></div>
  </div></div>
  <div class="tarjetas">
    <div class="tarjeta"><div class="et">Alquileres jugados</div><div class="val">${jugadas.length}</div><div class="det">${pl(jugadas.reduce((a, r) => a + r.horas, 0), "hora", "horas")}</div></div>
    <div class="tarjeta"><div class="et">Ventas de canchas del día</div><div class="val">${plata(jugadas.reduce((a, r) => a + N(r.precio), 0))}</div></div>
    ${[1, 2, 3, 4].map((n) => { const js = jugadas.filter((r) => r.cancha === n); return `<div class="tarjeta"><div class="et">Cancha ${n}</div><div class="val">${plata(js.reduce((a, r) => a + N(r.precio), 0))}</div><div class="det">${pl(js.length, "alquiler", "alquileres")} · ${js.reduce((a, r) => a + r.horas, 0)} h</div></div>`; }).join("")}
  </div>`;
  if (otras.length) h += `<div class="caja"><header>Canceladas y no asistieron (${otras.length})</header><div class="cuerpo sin-relleno tabla-env">${tablaReservas(otras)}</div></div>`;
  return h;
};

function tablaReservas(lista) {
  return `<table class="t"><thead><tr><th>Fecha</th><th>Cancha</th><th>Cliente</th><th>Estado</th><th class="der">Precio</th><th class="der">Abonado</th><th class="der">Saldo</th><th>Abono</th></tr></thead><tbody>
    ${lista.map((r) => `<tr class="clic" data-act="ver-reserva" data-id="${r.id}"><td>${esc(fechaCorta(r.fecha))} · ${horaTxt(r.hora_inicio)}</td><td>Cancha ${r.cancha}</td><td>${esc(r.cliente || "—")}</td>
      <td>${etiqueta(ESTADO_RESERVA[r.estado])}</td><td class="der num">${plata(r.precio)}</td><td class="der num">${plata(r.pagado_neto)}</td>
      <td class="der num ${N(r.saldo) > 0 && r.estado === "jugada" ? "neg" : ""}">${plata(r.saldo)}</td><td>${etiqueta(ESTADO_ABONO[r.estado_abono])}</td></tr>`).join("")}
  </tbody></table>`;
}

async function moverFechaCanchas(iso) {
  if (!iso) return;
  E.fechaCanchas = iso;
  await AlEntrar.canchas();
  pintar();
}
Acciones["fecha-canchas"] = (el) => {
  const d = el.dataset.d;
  return moverFechaCanchas(d === "hoy" ? hoyISO() : d === "jornada" ? E.jornada.fecha : sumarDias(E.fechaCanchas, Number(d)));
};
Cambios["fecha-canchas"] = (el) => moverFechaCanchas(el.value);

/* ---------- nueva reserva (también sirve para registrar un abono) ---------- */
Acciones["nueva-reserva"] = (el) => {
  const fecha = E.vista === "canchas" ? E.fechaCanchas : (E.jornada ? E.jornada.fecha : hoyISO());
  const hrs = horasDelDia(fecha);
  const hora = Number(el.dataset.hora) || hrs[0] || 15;
  const j = E.jornada;
  abrirModal({
    titulo: "Nueva reserva",
    cuerpo: `<input type="hidden" name="id" value="${uuid()}" /><input type="hidden" name="pago_id" value="${uuid()}" />
      <div class="fila">
        <div class="campo"><label>Fecha</label><input type="date" name="fecha" value="${fecha}" required /></div>
        <div class="campo corto"><label>Cancha</label><select name="cancha">${[1, 2, 3, 4].map((n) => `<option ${n === Number(el.dataset.cancha) ? "selected" : ""}>${n}</option>`).join("")}</select></div>
      </div>
      <div class="fila">
        <div class="campo"><label>Hora de inicio</label><select name="hora"></select></div>
        <div class="campo corto"><label>Duración</label><select name="horas"><option value="1">1 hora</option><option value="2">2 horas</option><option value="3">3 horas</option></select></div>
        <div class="campo corto"><label>Precio</label><input type="number" name="precio" min="0" step="1000" inputmode="numeric" required /></div>
      </div>
      <div class="nota" id="nr-tarifa" style="margin-top:-4px"></div>
      <div class="fila">
        <div class="campo"><label>Cliente (opcional)</label><input name="cliente" maxlength="80" autocomplete="off" autofocus /></div>
        <div class="campo"><label>Teléfono (opcional)</label><input name="telefono" maxlength="20" inputmode="tel" autocomplete="off" /></div>
      </div>
      ${j ? `<div class="fila">
        <div class="campo"><label id="nr-pago-et">Dinero recibido ahora</label><input type="number" name="abono" min="0" step="1000" inputmode="numeric" value="0" /></div>
        <div class="campo corto"><label>Medio</label><select name="medio">${opciones(MEDIO, "transferencia")}</select></div>
      </div>
      <div class="chips"><button type="button" class="chip" data-abono="10000">$10.000</button><button type="button" class="chip" data-abono="20000">$20.000</button><button type="button" class="chip" data-abono="total">Pago completo</button><button type="button" class="chip" data-abono="0">Sin abono</button></div>
      <div class="nota" id="nr-clase"></div>` : `<div class="alerta">No hay jornada abierta: puedes crear la reserva, pero para recibir un abono primero abre la jornada.</div>`}`,
    botones: `<button type="button" class="btn sec" data-act="cerrar-modal">Cancelar</button><button class="btn" type="submit">Guardar reserva</button>`,
    alAbrir(form) {
      let manual = false;
      const el = form.elements;
      const recalcular = () => {
        const hrsDia = horasDelDia(el.fecha.value);
        const actual = Number(el.hora.value) || hora;
        el.hora.innerHTML = hrsDia.map((h) => `<option value="${h}" ${h === actual ? "selected" : ""}>${horaTxt(h)}</option>`).join("");
        const p = precioReserva(el.fecha.value, Number(el.hora.value), Number(el.horas.value));
        if (!manual) el.precio.value = p == null ? "" : p;
        $("#nr-tarifa", form).textContent = p == null ? "No hay tarifa para ese horario: escribe el precio." :
          `Tarifa de ${TIPO_DIA[tipoDia(el.fecha.value)].toLowerCase()}: ${plata(p)}${manual && N(el.precio.value) !== p ? " · precio modificado a mano" : ""}`;
        if (j) $("#nr-clase", form).textContent = el.fecha.value > j.fecha ? "Lo recibido se guarda como abono (anticipo): no cuenta como venta hasta el día del partido."
          : el.fecha.value === j.fecha ? "Lo recibido cuenta como pago de la venta de hoy." : "";
      };
      ["fecha", "hora", "horas"].forEach((n) => el[n].addEventListener("change", recalcular));
      el.precio.addEventListener("input", () => { manual = true; recalcular(); });
      form.addEventListener("click", (ev) => {
        const b = ev.target.closest("[data-abono]");
        if (b) el.abono.value = b.dataset.abono === "total" ? N(el.precio.value) : b.dataset.abono;
      });
      recalcular();
    },
    async alEnviar(d) {
      const abono = N(d.abono);
      if (abono > N(d.precio)) throw new Error("Lo recibido no puede ser mayor que el precio.");
      await Api().insert("f10_reservas", { id: d.id, cancha: Number(d.cancha), fecha: d.fecha, hora_inicio: Number(d.hora), horas: Number(d.horas), precio: N(d.precio), cliente: d.cliente.trim(), telefono: d.telefono.trim() });
      let pagoOk = true;
      if (abono > 0 && E.jornada) {
        try { await Api().insert("f10_pagos", { id: d.pago_id, jornada_id: E.jornada.id, reserva_id: d.id, concepto: "cancha", medio: d.medio, valor: abono }); }
        catch (e) { pagoOk = false; aviso("La reserva se creó, pero el pago no se registró: " + e.message, true); }
      }
      if (pagoOk) aviso("Reserva guardada.");
      E.fechaCanchas = d.fecha;
      await refrescar();
      if (E.vista === "abonos") { await AlEntrar.abonos(); pintar(); }
    },
  });
};

/* ---------- detalle de una reserva ---------- */
const fechaViva = (r) => !E.ultima || r.fecha > E.ultima.fecha || (E.jornada && r.fecha === E.jornada.fecha);

async function abrirReserva(id) {
  const [[r], pagos] = await Promise.all([
    Api().select("f10_v_reservas", { eq: { id } }),
    Api().select("f10_v_pagos", { eq: { reserva_id: id }, orden: [["creado"]] }),
  ]);
  if (!r) return aviso("La reserva ya no existe.", true);
  const j = E.jornada, viva = fechaViva(r);
  const activa = r.estado === "reservada" || r.estado === "jugada";
  const saldo = N(r.saldo), neto = N(r.pagado_neto);
  const b = (act, txt, cls = "sec", extra = "") => `<button type="button" class="btn ${cls}" data-act="${act}" data-id="${r.id}" ${extra}>${txt}</button>`;
  let acciones = "";
  if (r.estado === "reservada") {
    if (j && j.fecha === r.fecha) acciones += b("estado-reserva", "✓ Marcar como jugada", "verde", `data-estado="jugada"`);
    acciones += b("estado-reserva", "No asistió", "sec", `data-estado="no_asistio"`) + b("estado-reserva", "Cancelar reserva", "peligro", `data-estado="cancelada"`);
  } else if (viva) {
    acciones += b("estado-reserva", r.estado === "jugada" ? "Deshacer: volver a reservada" : "Reactivar la reserva", "sec", `data-estado="reservada"`);
  }
  abrirModal({
    titulo: `Cancha ${r.cancha} · ${esc(fechaCorta(r.fecha))} · ${franjaTxt(r)}`,
    ancha: true,
    cuerpo: `<input type="hidden" name="pago_id" value="${uuid()}" />
      <div class="fila" style="align-items:center">${etiqueta(ESTADO_RESERVA[r.estado])} ${etiqueta(ESTADO_ABONO[r.estado_abono])} ${r.precio_manual ? `<span class="etiqueta ambar">Precio manual</span>` : ""}</div>
      <div class="tarjetas" style="margin:0">
        <div class="tarjeta"><div class="et">Precio</div><div class="val">${plata(r.precio)}</div></div>
        <div class="tarjeta"><div class="et">Pagado</div><div class="val">${plata(neto)}</div></div>
        <div class="tarjeta ${saldo > 0 ? "roja" : ""}"><div class="et">Saldo pendiente</div><div class="val">${plata(saldo)}</div></div>
      </div>
      ${pagos.length ? `<div class="tabla-env">${tablaPagos(pagos, false)}</div>` : `<div class="nota">Esta reserva no tiene pagos registrados.</div>`}
      ${activa && saldo > 0 ? (j ? `<div class="caja" style="margin:0"><header>Registrar pago</header><div class="cuerpo fila">
          <div class="campo"><label>Valor</label><input type="number" name="valor" min="1" max="${saldo}" step="1" inputmode="numeric" value="${saldo}" /></div>
          <div class="campo corto"><label>Medio</label><select name="medio">${opciones(MEDIO)}</select></div>
          <button class="btn" type="submit" name="accion" value="pagar">Registrar pago</button>
          <div class="nota" style="width:100%;margin:0">${r.fecha > j.fecha ? "Es un abono: el partido es en una fecha futura." : r.fecha < j.fecha ? "Es el cobro de un saldo de un día anterior: entra a la caja de hoy sin contar como venta nueva." : "Es el pago de una venta de hoy."}</div>
        </div></div>` : `<div class="alerta">Abre la jornada para poder registrar pagos.</div>`) : ""}
      ${!activa && neto > 0 ? (j ? `<div class="caja" style="margin:0"><header>Devolver el abono</header><div class="cuerpo fila">
          <div class="campo"><label>Valor a devolver</label><input type="number" name="valor" min="1" max="${neto}" step="1" inputmode="numeric" value="${neto}" /></div>
          <div class="campo corto"><label>Sale de</label><select name="medio">${opciones(MEDIO)}</select></div>
          <button class="btn peligro" type="submit" name="accion" value="reembolsar">Registrar reembolso</button>
          <div class="nota" style="width:100%;margin:0">Si no se devuelve, el abono queda como ingreso retenido del día de la reserva.</div>
        </div></div>` : `<div class="alerta">Abre la jornada para poder registrar el reembolso.</div>`) : ""}
      ${viva || r.estado === "reservada" ? `<details><summary style="cursor:pointer;font-weight:600;font-size:13px">Editar datos de la reserva</summary>
        <div class="fila" style="margin-top:10px">
          <div class="campo"><label>Cliente</label><input name="cliente" value="${esc(r.cliente)}" maxlength="80" /></div>
          <div class="campo"><label>Teléfono</label><input name="telefono" value="${esc(r.telefono)}" maxlength="20" /></div>
          <div class="campo corto"><label>Precio</label><input type="number" name="precio" min="${neto}" step="1000" value="${N(r.precio)}" /></div>
          <div class="campo" style="min-width:100%"><label>Notas</label><input name="notas" value="${esc(r.notas)}" maxlength="200" /></div>
          <button class="btn sec" type="submit" name="accion" value="editar">Guardar cambios</button>
        </div></details>` : `<div class="nota">La jornada de esta fecha ya está cerrada: la reserva no se puede modificar, pero sí se puede cobrar su saldo.</div>`}
      <div class="nota">Creada por ${esc(r.creado_por_nombre || "—")} el ${esc(new Date(r.creado).toLocaleString("es-CO"))}${r.telefono ? ` · Tel. ${esc(r.telefono)}` : ""}${r.notas ? ` · ${esc(r.notas)}` : ""}</div>`,
    botones: `${acciones}<button type="button" class="btn sec" data-act="cerrar-modal">Cerrar</button>`,
    async alEnviar(d, form, boton) {
      const accion = boton ? boton.value : "";
      if (accion === "pagar" || accion === "reembolsar") {
        if (!(N(d.valor) > 0)) throw new Error("Escribe un valor mayor que cero.");
        await Api().insert("f10_pagos", { id: d.pago_id, jornada_id: E.jornada.id, reserva_id: r.id, concepto: accion === "pagar" ? "cancha" : "reembolso", medio: d.medio, valor: N(d.valor) });
        aviso(accion === "pagar" ? "Pago registrado." : "Reembolso registrado.");
      } else if (accion === "editar") {
        await Api().update("f10_reservas", { id: r.id }, { cliente: d.cliente.trim(), telefono: d.telefono.trim(), precio: N(d.precio), notas: d.notas.trim() });
        aviso("Reserva actualizada.");
      } else return false;
      await despuesDeReserva(r.id);
      return false;
    },
  });
}
async function despuesDeReserva(id) {
  await refrescar();
  await abrirReserva(id);
}
Acciones["ver-reserva"] = (el) => abrirReserva(el.dataset.id);
Acciones["estado-reserva"] = async (el) => {
  const estado = el.dataset.estado;
  try {
    await Api().update("f10_reservas", { id: el.dataset.id }, { estado });
  } catch (e) {
    const err = $("#velo .error-form");
    if (err) { err.textContent = e.message; err.classList.remove("oculto"); return; }
    throw e;
  }
  aviso(`Reserva: ${ESTADO_RESERVA[estado][0].toLowerCase()}.`);
  await despuesDeReserva(el.dataset.id);
};

/* =====================================================================
   ABONOS Y SALDOS
   ===================================================================== */
AlEntrar.abonos = async () => {
  const [recientes, deudas] = await Promise.all([
    Api().select("f10_v_reservas", { gte: { fecha: sumarDias(hoyISO(), -45), pagado: 1 }, orden: [["fecha", false], ["hora_inicio"]], limite: 800 }),
    Api().select("f10_v_reservas", { eq: { estado: "jugada" }, gte: { saldo: 1 }, orden: [["fecha", false]], limite: 300 }),
  ]);
  const mapa = new Map();
  [...deudas, ...recientes].forEach((r) => mapa.set(r.id, r));
  E.abonos = [...mapa.values()].sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : a.hora_inicio - b.hora_inicio));
};

Vistas.abonos = () => {
  let h = cabecera("Abonos y saldos", "Anticipos recibidos para separar cancha y saldos por cobrar", `<button class="btn" data-act="nueva-reserva">+ Registrar abono</button>`);
  if (!E.abonos) return h + `<div class="vacio">Cargando…</div>`;
  const porCobrar = E.abonos.filter((r) => r.estado === "jugada" && N(r.saldo) > 0);
  const de = (estado) => E.abonos.filter((r) => r.estado_abono === estado);
  const pendientes = de("pendiente");
  const filtros = {
    pendiente: ["Pendientes de aplicar", pendientes], cobrar: ["Por cobrar", porCobrar], aplicado: ["Aplicados", de("aplicado")],
    cancelado: ["Retenidos", de("cancelado")], reembolsado: ["Reembolsados", de("reembolsado")], todos: ["Todos", E.abonos],
  };
  const lista = filtros[E.filtroAbonos][1];
  const c = E.calc;
  h += `<div class="tarjetas">
    <div class="tarjeta fuerte"><div class="et">Abonos pendientes de aplicar</div><div class="val">${plata(pendientes.reduce((a, r) => a + N(r.pagado_neto), 0))}</div><div class="det">${pendientes.length} reservas · dinero ya recibido de partidos que aún no se juegan</div></div>
    <div class="tarjeta ${porCobrar.length ? "roja" : ""}"><div class="et">Saldos por cobrar</div><div class="val">${plata(porCobrar.reduce((a, r) => a + N(r.saldo), 0))}</div><div class="det">${porCobrar.length} canchas jugadas sin pagar completas</div></div>
    <div class="tarjeta"><div class="et">Abonos recibidos hoy</div><div class="val">${c ? plata(c.abonos.recibidos_hoy) : "—"}</div><div class="det">para reservas de otros días</div></div>
    <div class="tarjeta"><div class="et">Abonos anteriores aplicados hoy</div><div class="val">${c ? plata(c.abonos.aplicados_anteriores) : "—"}</div><div class="det">ya estaban en caja o en el banco</div></div>
  </div>
  <div class="caja"><header><div class="chips">${Object.entries(filtros).map(([k, [t, l]]) => `<button class="chip ${E.filtroAbonos === k ? "activa" : ""}" data-act="filtro-abonos" data-f="${k}">${t} (${l.length})</button>`).join("")}</div></header>
    <div class="cuerpo sin-relleno tabla-env">${lista.length ? tablaReservas(lista) : `<div class="vacio">No hay registros en esta lista.</div>`}</div></div>
  <div class="nota">Un abono se aplica solo cuando la reserva se marca como jugada. Toca una fila para registrar el pago del saldo, un reembolso o cambiar el estado. Se muestran los últimos 45 días y todas las deudas pendientes.</div>`;
  return h;
};
Acciones["filtro-abonos"] = (el) => { E.filtroAbonos = el.dataset.f; pintar(); };
