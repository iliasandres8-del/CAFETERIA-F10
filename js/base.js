/* Núcleo: utilidades, estado, carga de datos, ventanas modales y enrutado de eventos. */
"use strict";

/* ---------- utilidades ---------- */
const $ = (sel, raiz = document) => raiz.querySelector(sel);
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const N = (v) => Number(v) || 0;
const plata = (n) => (N(n) < 0 ? "-$" : "$") + Math.abs(Math.round(N(n))).toLocaleString("es-CO");
const pl = (n, uno, varios) => `${cant(n)} ${N(n) === 1 ? uno : varios}`;
const cant = (n) => (n == null ? "—" : N(n).toLocaleString("es-CO"));
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));

function isoLocal(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
const hoyISO = () => isoLocal(new Date());
const aFecha = (iso) => new Date(iso + "T12:00:00");
function sumarDias(iso, n) { const d = aFecha(iso); d.setDate(d.getDate() + n); return isoLocal(d); }
const fechaLarga = (iso) => aFecha(iso).toLocaleDateString("es-CO", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const fechaCorta = (iso) => aFecha(iso).toLocaleDateString("es-CO", { weekday: "short", day: "2-digit", month: "short" }).replace(/\./g, "");
const horaReloj = (ts) => new Date(ts).toLocaleTimeString("es-CO", { hour: "numeric", minute: "2-digit" });
function horaTxt(h) { const x = ((h + 11) % 12) + 1; return `${x}:00 ${h % 24 < 12 ? "a. m." : "p. m."}`; }
const franjaTxt = (r) => `${horaTxt(r.hora_inicio)} – ${horaTxt(r.hora_inicio + r.horas)}`;

const TIPO_DIA = { lun_jue: "Lunes a jueves", viernes: "Viernes", finde_festivo: "Sábado, domingo o festivo" };
const ESTADO_RESERVA = { reservada: ["Reservada", ""], jugada: ["Jugada", "verde"], cancelada: ["Cancelada", "gris"], no_asistio: ["No asistió", "gris"] };
const ESTADO_ABONO = { sin_abono: ["Sin abono", "gris"], pendiente: ["Pendiente de aplicar", "ambar"], aplicado: ["Aplicado", "verde"], cancelado: ["Retenido (no devuelto)", "roja"], reembolsado: ["Reembolsado", "gris"] };
const CLASE_PAGO = { cafeteria: "Cafetería", pago_del_dia: "Cancha de hoy", abono_nuevo: "Abono (reserva futura)", saldo_anterior: "Saldo de día anterior", reembolso: "Reembolso de abono" };
const MOTIVO = { compra: "Compra / entrada", danado: "Dañado", consumo_interno: "Consumo interno", vencido: "Vencido", cortesia: "Cortesía", otro: "Otro" };
const TIPO_EGRESO = { compra_mercancia: "Compra de mercancía", gasto: "Gasto", retiro: "Retiro del dueño", otro: "Otro" };
const MEDIO = { efectivo: "Efectivo", transferencia: "Transferencia" };

function tipoDia(iso) {
  if (E.festivos.some((f) => f.fecha === iso)) return "finde_festivo";
  const d = aFecha(iso).getDay();
  return d === 0 || d === 6 ? "finde_festivo" : d === 5 ? "viernes" : "lun_jue";
}
/* Mismo cálculo que f10_precio_reserva: suma hora por hora; null si falta tarifa. */
function precioReserva(iso, hora, horas) {
  const tipo = tipoDia(iso);
  let total = 0;
  for (let h = hora; h < hora + horas; h++) {
    const t = E.tarifas.find((x) => x.tipo_dia === tipo && x.hora_desde <= h && h < x.hora_hasta);
    if (!t) return null;
    total += N(t.precio);
  }
  return total;
}
function horasDelDia(iso) {
  const ts = E.tarifas.filter((x) => x.tipo_dia === tipoDia(iso));
  const desde = ts.length ? Math.min(...ts.map((t) => t.hora_desde)) : 15;
  const hasta = ts.length ? Math.max(...ts.map((t) => t.hora_hasta)) : 23;
  return Array.from({ length: hasta - desde }, (_, i) => desde + i);
}

/* ---------- estado ---------- */
const E = {
  usuario: null, perfil: null, vista: "panel",
  ultima: null, jornada: null, calc: null,
  categorias: [], productos: [], tarifas: [], festivos: [], existencias: [],
  pagos: [], egresos: [], movs: [],
  fechaCanchas: hoyISO(), reservasDia: [],
  abonos: null, filtroAbonos: "pendiente",
  invTab: "conteo", movsHist: null,
  rango: "semana", reporte: null, desde: null, hasta: null,
  usuarios: null, auditoria: null, cfgTab: "tarifas",
  ultimosCierres: [], contado: "",
};
const esAdmin = () => E.perfil && E.perfil.rol === "admin";

/* ---------- avisos ---------- */
let avisoT = null;
function aviso(texto, error) {
  const a = $("#aviso");
  a.textContent = texto;
  a.className = "ver" + (error ? " error" : "");
  clearTimeout(avisoT);
  avisoT = setTimeout(() => (a.className = ""), error ? 5200 : 2600);
}
const fallo = (e) => { console.error(e); aviso(e.message || "Ocurrió un error.", true); };

/* ---------- ventana modal ---------- */
/* abrirModal({ titulo, cuerpo, botones, ancha, alEnviar(datos, form), alAbrir(modal) }) */
function abrirModal(o) {
  cerrarModal();
  const velo = document.createElement("div");
  velo.className = "velo";
  velo.id = "velo";
  velo.innerHTML = `<form class="modal ${o.ancha ? "ancha" : ""}" novalidate>
    <header><h2>${o.titulo}</h2><button type="button" data-act="cerrar-modal" aria-label="Cerrar">✕</button></header>
    <div class="cuerpo">${o.cuerpo}<div class="error-form oculto"></div></div>
    <footer>${o.botones != null ? o.botones : `<button type="button" class="btn sec" data-act="cerrar-modal">Cancelar</button><button class="btn" type="submit">Guardar</button>`}</footer>
  </form>`;
  document.body.appendChild(velo);
  const form = $("form", velo);
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (!o.alEnviar || form.dataset.ocupado) return;
    const err = $(".error-form", form);
    err.classList.add("oculto");
    if (!form.checkValidity()) { form.reportValidity(); return; }
    form.dataset.ocupado = "1";
    const btn = ev.submitter || $("button[type=submit]", form);
    if (btn) btn.disabled = true;
    try {
      const cerrar = await o.alEnviar(Object.fromEntries(new FormData(form)), form, ev.submitter);
      if (cerrar !== false) cerrarModal();
    } catch (e) {
      err.textContent = e.message || "No se pudo guardar.";
      err.classList.remove("oculto");
    } finally {
      delete form.dataset.ocupado;
      if (btn) btn.disabled = false;
    }
  });
  if (o.alAbrir) o.alAbrir(form);
  const primero = $("[autofocus]", form);
  if (primero) setTimeout(() => primero.focus(), 30);
  return form;
}
function cerrarModal() { const v = $("#velo"); if (v) v.remove(); }
const hayModal = () => !!$("#velo");

/* confirmar(texto, { boton, peligro, motivo }) → true / motivo escrito / null */
function confirmar(texto, o = {}) {
  return new Promise((resolver) => {
    let resuelto = false;
    const form = abrirModal({
      titulo: o.titulo || "Confirmar",
      cuerpo: `<div>${texto}</div>${o.motivo ? `<div class="campo"><label>${esc(o.motivo)}</label><input name="motivo" required minlength="5" autofocus autocomplete="off" /></div>` : ""}`,
      botones: `<button type="button" class="btn sec" data-act="cerrar-modal">No</button><button class="btn ${o.peligro ? "" : "azul"}" type="submit">${o.boton || "Sí, continuar"}</button>`,
      alEnviar: (d) => { resuelto = true; resolver(o.motivo ? d.motivo.trim() : true); },
    });
    const obs = new MutationObserver(() => {
      if (!document.body.contains(form)) { obs.disconnect(); if (!resuelto) resolver(null); }
    });
    obs.observe(document.body, { childList: true });
  });
}

/* ---------- carga de datos ---------- */
const Api = () => window.F10Api;

async function cargarBase() {
  const [perfiles, categorias, productos, tarifas, festivos, jornadas, cierres] = await Promise.all([
    Api().select("f10_usuarios", { eq: { user_id: E.usuario.id } }),
    Api().select("f10_categorias", { orden: [["orden"], ["nombre"]] }),
    Api().select("f10_productos", { orden: [["nombre"]] }),
    Api().select("f10_tarifas", { orden: [["tipo_dia"], ["hora_desde"]] }),
    Api().select("f10_festivos", { orden: [["fecha"]] }),
    Api().select("f10_jornadas", { orden: [["fecha", false]], limite: 1 }),
    Api().select("f10_cierres", { eq: { anulado: false }, orden: [["fecha", false]], limite: 7 }),
  ]);
  E.perfil = perfiles.find((p) => p.activo) || null;
  E.categorias = categorias; E.productos = productos; E.tarifas = tarifas; E.festivos = festivos;
  E.ultima = jornadas[0] || null;
  E.jornada = E.ultima && E.ultima.estado === "abierta" ? E.ultima : null;
  E.ultimosCierres = cierres.reverse();
}

async function cargarJornada() {
  const tareas = [
    Api().select("f10_v_existencias", { orden: [["nombre"]] }),
    Api().select("f10_v_reservas", { eq: { fecha: E.fechaCanchas }, orden: [["hora_inicio"], ["cancha"]] }),
  ];
  if (E.jornada) {
    tareas.push(
      Api().rpc("f10_calcular_jornada", { p_jornada: E.jornada.id }),
      Api().select("f10_v_pagos", { eq: { jornada_id: E.jornada.id }, orden: [["creado", false]] }),
      Api().select("f10_v_egresos", { eq: { jornada_id: E.jornada.id }, orden: [["creado", false]] }),
      Api().select("f10_v_movimientos", { eq: { jornada_id: E.jornada.id }, orden: [["creado", false]] }),
    );
  }
  const [existencias, reservasDia, calc, pagos, egresos, movs] = await Promise.all(tareas);
  E.existencias = existencias; E.reservasDia = reservasDia;
  E.calc = calc || null; E.pagos = pagos || []; E.egresos = egresos || []; E.movs = movs || [];
}

/* Recarga todo lo que puede haber cambiado y repinta la vista actual. */
async function refrescar(opciones = {}) {
  try {
    await cargarBase();
    if (!E.perfil) return mostrarSinAcceso();
    await cargarJornada();
    if (!opciones.sinVista && AlEntrar[E.vista]) await AlEntrar[E.vista](true);
    pintar();
  } catch (e) { fallo(e); }
}

/* ---------- pintado ---------- */
const Vistas = {};      // nombre → función que devuelve HTML
const AlEntrar = {};    // nombre → carga asíncrona de datos propios de la vista
const Acciones = {};    // data-act → función(elemento, evento)
const Cambios = {};     // data-cambio → función(elemento)

const MENU = [
  ["panel", "📊", "Panel"], ["caja", "💵", "Caja"], ["canchas", "⚽", "Canchas"], ["abonos", "🧾", "Abonos"],
  ["inventario", "📦", "Inventario"], ["cierre", "🔒", "Cierre"], ["historial", "📅", "Historial"],
  ["productos", "🏷️", "Productos"], ["config", "⚙️", "Configuración", true],
];

function pintarMenu() {
  const sinResolver = E.calc ? E.calc.canchas.sin_resolver : 0;
  $("#menu").innerHTML = MENU.filter((m) => !m[3] || esAdmin()).map(([id, ico, nombre]) =>
    `<button class="nav ${E.vista === id ? "activa" : ""}" data-act="ir" data-vista="${id}"><i>${ico}</i><span>${nombre}</span>${id === "canchas" && sinResolver ? `<span class="pill">${sinResolver}</span>` : ""}</button>`).join("") +
    `<button class="nav" data-act="salir"><i>⎋</i><span>Salir</span></button>`;
  $("#pie-usuario").innerHTML = `<b>${esc(E.perfil.nombre || E.perfil.email)}</b>${esAdmin() ? "Administrador" : "Trabajador"}`;
}

/* Clave estable de un campo para reencontrarlo después de repintar. */
function claveCampo(el) {
  if (el.dataset && el.dataset.foco) return `[data-foco="${el.dataset.foco}"]`;
  const f = el.form && el.form.dataset.form;
  return f && el.name ? `form[data-form="${f}"] [name="${el.name}"]` : null;
}
const editado = (el) => (el.tagName === "SELECT" ? [...el.options].some((o) => o.selected !== o.defaultSelected) : el.type !== "hidden" && el.value !== el.defaultValue);

function pintar() {
  if (!E.perfil) return;
  // Conserva lo que la persona ya escribió y dónde estaba el cursor: los datos pueden llegar
  // y repintar la pantalla en medio de una digitación.
  const principal = $("#principal");
  // excluye: formularios que se están enviando (deben quedar limpios) y casillas que se guardan solas
  const escritos = [...principal.querySelectorAll("input, select, textarea")]
    .filter((el) => editado(el) && !el.dataset.cambio)
    .map((el) => [claveCampo(el), el.value]).filter(([k]) => k);
  const activo = document.activeElement;
  const foco = activo && principal.contains(activo) ? claveCampo(activo) : null;
  pintarMenu();
  principal.innerHTML = (Vistas[E.vista] || Vistas.panel)();
  for (const [clave, valor] of escritos) { const el = $(clave, principal); if (el && !editado(el)) el.value = valor; }
  if (foco) { const el = $(foco, principal); if (el) el.focus(); }
}

function cabecera(titulo, sub, acciones = "") {
  const j = E.jornada;
  const estado = j ? `<span class="estado-j">Jornada abierta · ${esc(fechaCorta(j.fecha))}</span>` : `<span class="estado-j cerrada">Sin jornada abierta</span>`;
  return `<div class="cabecera"><div><h1>${titulo}</h1>${sub ? `<div class="sub">${sub}</div>` : ""}</div><div class="fila acciones">${acciones}${estado}</div></div>`;
}
const sinJornada = (texto) => `<div class="caja"><div class="cuerpo"><div class="alerta">${texto || "No hay una jornada abierta."} Ábrela desde el <a href="#" data-act="ir" data-vista="panel">Panel</a>.</div></div></div>`;

async function ir(vista) {
  E.vista = vista;
  pintar();
  window.scrollTo(0, 0);
  if (AlEntrar[vista]) { try { await AlEntrar[vista](); pintar(); } catch (e) { fallo(e); } }
}
Acciones["ir"] = (el, ev) => { ev.preventDefault(); ir(el.dataset.vista); };
Acciones["cerrar-modal"] = () => cerrarModal();
Acciones["salir"] = () => Api().auth.salir();

document.addEventListener("click", (ev) => {
  const el = ev.target.closest("[data-act]");
  if (!el || el.disabled) return;
  const f = Acciones[el.dataset.act];
  if (f) Promise.resolve(f(el, ev)).catch(fallo);
});
document.addEventListener("change", (ev) => {
  const el = ev.target.closest("[data-cambio]");
  if (!el) return;
  const f = Cambios[el.dataset.cambio];
  if (f) Promise.resolve(f(el, ev)).catch(fallo);
});
document.addEventListener("keydown", (ev) => { if (ev.key === "Escape") cerrarModal(); });
// seleccionar todo al entrar a un campo numérico ahorra borrar el valor anterior
document.addEventListener("focusin", (ev) => { if (ev.target.matches && ev.target.matches("input[type=number]")) ev.target.select(); });

/* ---------- sesión ---------- */
let modoPuerta = "entrar";
function ponerModoPuerta(m) {
  modoPuerta = m;
  $("#puerta-sub").textContent = m === "entrar" ? "Sistema privado · solo personal autorizado" : "Solo funciona si el administrador ya autorizó tu correo";
  $("#puerta-btn").textContent = m === "entrar" ? "Entrar" : "Activar mi acceso";
  $("#puerta-cambiar").textContent = m === "entrar" ? "Primera vez: activar mi acceso" : "Ya tengo acceso: iniciar sesión";
  $("#puerta-clave").autocomplete = m === "entrar" ? "current-password" : "new-password";
  $("#puerta-msg").textContent = "";
}
function mostrarPuerta() {
  $("#cargando").classList.add("oculto"); $("#app").classList.remove("ver");
  $("#puerta").classList.remove("oculto"); $("#puerta-form").classList.remove("oculto"); $("#sin-acceso").classList.add("oculto");
}
function mostrarSinAcceso() {
  mostrarPuerta();
  $("#puerta-form").classList.add("oculto"); $("#sin-acceso").classList.remove("oculto");
  $("#sin-acceso-correo").textContent = E.usuario ? E.usuario.email : "";
}
const ERRORES_SESION = [
  [/invalid login credentials/i, "Correo o contraseña incorrectos."],
  [/email not confirmed/i, "Falta confirmar el correo: revisa tu bandeja de entrada."],
  [/already registered/i, "Ese correo ya tiene cuenta: inicia sesión."],
  [/at least 6 characters/i, "La contraseña debe tener al menos 6 caracteres."],
  [/rate limit|too many/i, "Demasiados intentos. Espera un momento."],
];

function iniciarSesion() {
  $("#puerta-cambiar").onclick = () => ponerModoPuerta(modoPuerta === "entrar" ? "activar" : "entrar");
  $("#sin-acceso-salir").onclick = () => Api().auth.salir();
  $("#puerta-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const email = $("#puerta-correo").value.trim(), clave = $("#puerta-clave").value;
    const msg = $("#puerta-msg");
    if (!email || !clave) { msg.textContent = "Escribe tu correo y contraseña."; return; }
    $("#puerta-btn").disabled = true;
    try {
      if (modoPuerta === "entrar") await Api().auth.entrar(email, clave);
      else {
        const r = await Api().auth.registrar(email, clave);
        if (!r.sesion) { ponerModoPuerta("entrar"); msg.textContent = "Cuenta creada. Confirma tu correo y luego inicia sesión."; }
      }
    } catch (e) {
      const t = ERRORES_SESION.find(([re]) => re.test(e.message));
      msg.textContent = t ? t[1] : e.message;
    } finally { $("#puerta-btn").disabled = false; }
  });

  Api().auth.alCambiar(async (usuario) => {
    if (!usuario) { E.usuario = null; E.perfil = null; cerrarModal(); mostrarPuerta(); return; }
    if (E.usuario && E.usuario.id === usuario.id && E.perfil) return; // renovación de sesión: nada que hacer
    // otra persona en el mismo dispositivo: no hereda la pantalla ni los datos de la sesión anterior
    Object.assign(E, { usuario, perfil: null, vista: "panel", abonos: null, reporte: null, usuarios: null, auditoria: null, movsHist: null, contado: "", fechaCanchas: hoyISO() });
    try {
      await cargarBase();
      if (!E.perfil) return mostrarSinAcceso();
      await cargarJornada();
      $("#cargando").classList.add("oculto"); $("#puerta").classList.add("oculto"); $("#app").classList.add("ver");
      pintar();
    } catch (e) { mostrarPuerta(); $("#puerta-msg").textContent = e.message; }
  });

  const conexion = () => $("#sin-conexion").classList.toggle("ver", !navigator.onLine);
  window.addEventListener("online", () => { conexion(); if (E.perfil) refrescar(); });
  window.addEventListener("offline", conexion);
  conexion();

  // Mantiene los datos al día si hay varios dispositivos trabajando, sin interrumpir a quien escribe.
  setInterval(() => {
    const escribiendo = document.activeElement && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
    if (E.perfil && !document.hidden && !hayModal() && !escribiendo && navigator.onLine) refrescar();
  }, 45000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && E.perfil && !hayModal()) refrescar(); });
}
