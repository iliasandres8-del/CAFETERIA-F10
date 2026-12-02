/* Exportación de cierres y reportes a PDF y Excel, y descarga de respaldos. */
"use strict";

const Exportar = {
  descargar(nombre, blob) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = nombre;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  },

  /* Filas [concepto, valor] que resumen un cierre; las comparten el PDF y el Excel. */
  filasResumen(d) {
    const ef = d.recaudo.efectivo, tr = d.recaudo.transferencia, k = d.conciliacion;
    return {
      ventas: [["Ventas de cafetería", N(d.cafeteria.ventas)], ["Ventas de canchas", N(d.canchas.ventas)], ["Ventas totales", N(d.ventas_totales)],
        ["Abonos retenidos (canceladas sin devolución)", N(d.abonos.retenidos)]],
      recaudo: [["Cafetería", N(ef.cafeteria), N(tr.cafeteria)], ["Canchas de hoy", N(ef.canchas_hoy), N(tr.canchas_hoy)],
        ["Abonos nuevos (reservas futuras)", N(ef.abonos_nuevos), N(tr.abonos_nuevos)], ["Saldos de días anteriores", N(ef.saldos_anteriores), N(tr.saldos_anteriores)],
        ["Total recibido", N(ef.ingresos), N(tr.ingresos)], ["Reembolsos de abonos", -N(ef.reembolsos), -N(tr.reembolsos)], ["Egresos", -N(ef.egresos), -N(tr.egresos)]],
      respaldo: [["Pagado hoy en efectivo", N(k.pagado_hoy_efectivo)], ["Pagado hoy por transferencia", N(k.pagado_hoy_transferencia)],
        ["Abonos recibidos en días anteriores", N(k.abonos_anteriores)], ["Pendiente por cobrar", N(k.por_cobrar)]],
      caja: [["Base de caja", N(d.caja.base)], ["Efectivo esperado", N(d.caja.esperado)], ["Efectivo contado", N(d.caja.contado)], ["Diferencia", N(d.caja.diferencia)]],
      abonos: [["Abonos recibidos hoy", N(d.abonos.recibidos_hoy)], ["Abonos anteriores aplicados hoy", N(d.abonos.aplicados_anteriores)], ["Total de transferencias", N(tr.ingresos)]],
    };
  },
  textoResultado(d) {
    const dif = N(d.caja.diferencia);
    return dif === 0 ? "CAJA CUADRADA" : `${dif > 0 ? "SOBRANTE" : "FALTANTE"} DE ${plata(Math.abs(dif))}`;
  },

  pdfCierre(c) {
    if (!window.jspdf) return aviso("No se pudo cargar el generador de PDF. Revisa la conexión.", true);
    const d = c.datos, f = this.filasResumen(d);
    const doc = new window.jspdf.jsPDF();
    const azul = [11, 31, 63], rojo = [208, 32, 42];
    doc.setFillColor(...azul); doc.rect(0, 0, 210, 26, "F");
    doc.setTextColor(255, 255, 255); doc.setFontSize(16); doc.setFont("helvetica", "bold");
    doc.text("Club Deportivo F-10", 14, 12);
    doc.setFontSize(10); doc.setFont("helvetica", "normal");
    doc.text("Cierre de caja - " + fechaLarga(c.fecha), 14, 19);
    doc.setTextColor(...rojo); doc.setFontSize(13); doc.setFont("helvetica", "bold");
    doc.text(this.textoResultado(d), 14, 36);
    doc.setTextColor(0, 0, 0);
    let y = 41;
    const tabla = (titulo, cabeza, cuerpo, ancho) => {
      doc.autoTable({ startY: y, head: [[{ content: titulo, colSpan: cabeza.length, styles: { fillColor: azul } }], cabeza], body: cuerpo,
        styles: { fontSize: 8.5, cellPadding: 1.6 }, headStyles: { fillColor: [20, 48, 94] }, theme: "grid",
        columnStyles: Object.fromEntries(cabeza.map((_, i) => [i, i === 0 ? {} : { halign: "right" }])), tableWidth: ancho || "auto", margin: { left: 14, right: 14 } });
      y = doc.lastAutoTable.finalY + 5;
    };
    const m = (filas) => filas.map((r) => r.map((v, i) => (i === 0 ? v : plata(v))));
    tabla("Ventas del día", ["Concepto", "Valor"], m(f.ventas));
    tabla("Dinero que se movió hoy", ["Concepto", "Efectivo", "Transferencia"], m(f.recaudo));
    tabla("Cómo se pagaron las ventas de hoy", ["Concepto", "Valor"], m(f.respaldo));
    tabla("Caja", ["Concepto", "Valor"], m(f.caja));
    tabla("Abonos", ["Concepto", "Valor"], m(f.abonos));
    const prods = d.cafeteria.productos.filter((p) => N(p.vendidas) || N(p.entradas) || N(p.ajustes));
    if (prods.length) tabla("Cafetería: detalle por producto", ["Producto", "Inicial", "Entradas", "Ajustes", "Final", "Vendidas", "Precio", "Venta"],
      prods.map((p) => [p.nombre, cant(p.inicial), cant(p.entradas), cant(p.ajustes), cant(p.final), cant(p.vendidas), plata(p.precio), plata(p.venta)]));
    if (d.canchas.reservas.length) tabla("Canchas: detalle", ["Hora", "Cancha", "Cliente", "Estado", "Precio", "Abono ant.", "Pagado hoy", "Saldo"],
      d.canchas.reservas.map((r) => [horaTxt(r.hora_inicio) + (r.horas > 1 ? ` (${r.horas} h)` : ""), String(r.cancha), r.cliente || "-", ESTADO_RESERVA[r.estado][0], plata(r.precio), plata(r.abono_anterior), plata(N(r.pagado_hoy_efectivo) + N(r.pagado_hoy_transferencia)), plata(r.saldo)]));
    const avisos = d.alertas.filter((a) => a.nivel !== "bloqueo");
    if (avisos.length || c.notas) tabla("Observaciones", ["Detalle"], [...(c.notas ? [["Nota: " + c.notas]] : []), ...avisos.map((a) => [a.texto])]);
    doc.setFontSize(8); doc.setTextColor(120, 120, 120);
    doc.text("Generado el " + new Date().toLocaleString("es-CO"), 14, 290);
    doc.save(`cierre-f10-${c.fecha}.pdf`);
  },

  libro(hojas, nombre) {
    if (!window.XLSX) return aviso("No se pudo cargar el generador de Excel. Revisa la conexión.", true);
    const wb = XLSX.utils.book_new();
    for (const [titulo, filas] of hojas) {
      const ws = XLSX.utils.aoa_to_sheet(filas);
      ws["!cols"] = (filas[0] || []).map((_, i) => ({ wch: Math.min(48, Math.max(12, ...filas.map((r) => String(r[i] == null ? "" : r[i]).length + 2))) }));
      XLSX.utils.book_append_sheet(wb, ws, titulo.slice(0, 31));
    }
    XLSX.writeFile(wb, nombre);
  },

  excelCierre(c) {
    const d = c.datos, f = this.filasResumen(d);
    this.libro([
      ["Resumen", [["Club Deportivo F-10 · Cierre de caja"], [fechaLarga(c.fecha)], [this.textoResultado(d)], [],
        ["VENTAS", "Valor"], ...f.ventas, [], ["DINERO QUE SE MOVIÓ HOY", "Efectivo", "Transferencia"], ...f.recaudo, [],
        ["CÓMO SE PAGARON LAS VENTAS", "Valor"], ...f.respaldo, [], ["CAJA", "Valor"], ...f.caja, [], ["ABONOS", "Valor"], ...f.abonos,
        ...(c.notas ? [[], ["Notas", c.notas]] : []), ...d.alertas.filter((a) => a.nivel !== "bloqueo").map((a) => ["Aviso", a.texto])]],
      ["Cafetería", [["Producto", "Categoría", "Inicial", "Entradas", "Ajustes", "Final", "Vendidas", "Precio", "Venta"],
        ...d.cafeteria.productos.map((p) => [p.nombre, p.categoria, N(p.inicial), N(p.entradas), N(p.ajustes), p.final == null ? "" : N(p.final), p.vendidas == null ? "" : N(p.vendidas), N(p.precio), p.venta == null ? "" : N(p.venta)])]],
      ["Canchas", [["Hora", "Horas", "Cancha", "Cliente", "Estado", "Precio", "Abono anterior", "Pagado hoy efectivo", "Pagado hoy transferencia", "Saldo"],
        ...d.canchas.reservas.map((r) => [horaTxt(r.hora_inicio), r.horas, r.cancha, r.cliente, ESTADO_RESERVA[r.estado][0], N(r.precio), N(r.abono_anterior), N(r.pagado_hoy_efectivo), N(r.pagado_hoy_transferencia), N(r.saldo)])]],
    ], `cierre-f10-${c.fecha}.xlsx`);
  },

  excelReporte(r) {
    this.libro([
      ["Por día", [["Fecha", "Cafetería", "Canchas", "Ventas totales", "Efectivo recibido", "Transferencias", "Efectivo esperado", "Efectivo contado", "Diferencia de caja", "Abonos recibidos", "Abonos aplicados", "Por cobrar", "Alquileres", "Resultado"],
        ...r.dias.map((x) => [x.fecha, N(x.ventas_cafeteria), N(x.ventas_canchas), N(x.ventas_totales), N(x.efectivo), N(x.transferencias), N(x.efectivo_esperado), N(x.efectivo_contado), N(x.diferencia), N(x.abonos_recibidos), N(x.abonos_aplicados), N(x.por_cobrar), N(x.alquileres), x.resultado]),
        ["TOTAL", N(r.totales.ventas_cafeteria), N(r.totales.ventas_canchas), N(r.totales.ventas_totales), N(r.totales.efectivo), N(r.totales.transferencias), "", "", N(r.totales.diferencia), "", "", "", N(r.totales.alquileres), ""]]],
      ["Productos", [["Producto", "Categoría", "Unidades vendidas", "Venta"], ...r.productos.map((p) => [p.nombre, p.categoria, N(p.unidades), N(p.venta)])]],
    ], `reporte-f10-${r.desde}-a-${r.hasta}.xlsx`);
  },

  excelRespaldo(r) {
    this.libro(Object.entries(r.tablas).map(([tabla, filas]) => {
      const cols = filas.length ? Object.keys(filas[0]) : ["(sin registros)"];
      return [tabla.replace("f10_", ""), [cols, ...filas.map((f) => cols.map((c) => (f[c] != null && typeof f[c] === "object" ? JSON.stringify(f[c]).slice(0, 32000) : f[c])))]];
    }), `respaldo-f10-${hoyISO()}.xlsx`);
  },
};
