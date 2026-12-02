const {
  approveCheck,
  attendCheck,
  appendNota,
  transition,
  reassignCheck,
  siniestroCompleto,
  puedeAsignarConSiniestro,
  toRepartidorOpcion,
  stamp,
  phoneOf,
  isOpenSolicitud,
  alertaIncidencia,
  sigueHoy,
  esDeHoy,
  isValidatedCheckIn,
  toCargaValidada,
  toSolicitudDetalle,
  toPedidoDia,
  puedeAutorizarExcepcion,
  reagendarCheck,
  normalizarContacto,
  normalizarLineas,
  quitarRepartidores,
  telefonoDeRepartidor,
  cierreDirectoCheck,
  NOTE_LIMIT,
} = require('./domain');

test('aprobar solo un check-in vigente sin leer', () => {
  const ok = { tipo: 'check_in', leida: false, estadoSolicitud: 'abierta', jornadaEstado: 'esperando_call_center', vigente: true };
  expect(approveCheck(ok).ok).toBe(true);
  expect(approveCheck({ ...ok, leida: true }).statusCode).toBe(409);
  expect(approveCheck({ ...ok, estadoSolicitud: 'cancelada' }).ok).toBe(false);
  expect(approveCheck({ ...ok, vigente: false }).ok).toBe(false);
  expect(approveCheck({ ...ok, tipo: 'soporte' }).ok).toBe(false);
});

test('atender llamada o soporte abiertos', () => {
  expect(attendCheck({ tipo: 'llamada_cliente', leida: false, estadoSolicitud: 'abierta' }).ok).toBe(true);
  expect(attendCheck({ tipo: 'soporte', leida: false, estadoSolicitud: 'abierta' }).ok).toBe(true);
  expect(attendCheck({ tipo: 'soporte', leida: false, estadoSolicitud: undefined }).ok).toBe(true);
  expect(attendCheck({ tipo: 'soporte', leida: false, estadoSolicitud: 'atendida' }).ok).toBe(false);
  expect(attendCheck({ tipo: 'check_in', leida: false, estadoSolicitud: 'abierta' }).statusCode).toBe(409);
  expect(attendCheck({ tipo: 'soporte', leida: true, estadoSolicitud: 'abierta' }).ok).toBe(false);
});

test('la nota se agrega sin borrar y respeta 1000', () => {
  const stampText = '2026-10-07 12:45';
  expect(appendNota(null, '  ', stampText)).toEqual({ ok: true, notas: null, changed: false });
  expect(appendNota(null, 'No contestó', stampText).notas).toBe('[Call Center 2026-10-07 12:45] No contestó');
  expect(appendNota('Hola', 'No contestó', stampText).notas).toBe('Hola\n[Call Center 2026-10-07 12:45] No contestó');
  expect(appendNota('x'.repeat(NOTE_LIMIT), 'a', stampText).statusCode).toBe(422);
});

test('stamp usa la zona de la ciudad', () => {
  expect(stamp(new Date('2026-10-07T18:45:00Z'), 'America/Mexico_City')).toBe('2026-10-07 12:45');
});

test('transiciones de la pantalla Pedidos', () => {
  expect(transition('pendiente', 'confirmado')).toMatchObject({ ok: true, method: 'confirmar', route: null });
  expect(transition('confirmado', 'en_preparacion').method).toBe('preparar');
  expect(transition('en_preparacion', 'en_camino').method).toBe('enviar');
  expect(transition('en_camino', 'entregado')).toMatchObject({
    method: 'entregar',
    route: { estado_entrega: 'entregado', fecha_entrega_real: true },
  });
  expect(transition('en_camino', 'no_entregado').route).toEqual({ estado_entrega: 'fallido', fecha_entrega_real: true });
  expect(transition('pendiente', 'cancelado').route).toEqual({ estado_entrega: 'fallido', fecha_entrega_real: false });
  expect(transition('no_entregado', 'entregado').ok).toBe(true);
  expect(transition('en_preparacion', 'no_entregado').statusCode).toBe(422);
  expect(transition('entregado', 'cancelado').ok).toBe(false);
});

test('siniestro completo pide vigencia, fotos, nss, sangre, consentimiento e ine', () => {
  const ok = {
    licencia_vigencia: '2027-01-01',
    licencia_foto: 'lic.jpg',
    seguro_social: '123',
    tipo_sangre: 'O+',
    consentimiento_at: '2026-01-01',
    consentimiento_archivo: 'ok.jpg',
    ine_archivo: 'ine.jpg',
  };
  expect(siniestroCompleto(ok)).toBe(true);
  expect(siniestroCompleto({ ...ok, ine_archivo: null })).toBe(false);
  expect(siniestroCompleto({ ...ok, licencia_vigencia: '2020-01-01' })).toBe(false);
  expect(siniestroCompleto(undefined)).toBe(false);
  expect(siniestroCompleto(null)).toBe(false);
  expect(siniestroCompleto({})).toBe(false);
  expect(puedeAsignarConSiniestro(undefined)).toBe(false);
  expect(puedeAsignarConSiniestro({ es_prueba: true })).toBe(true);
  expect(puedeAsignarConSiniestro(ok)).toBe(true);
  expect(puedeAsignarConSiniestro({ ...ok, es_prueba: false, ine_archivo: '' })).toBe(false);
  expect(toRepartidorOpcion(ok).siniestro_completo).toBe(true);
});

test('reasignar rechaza cerrado, otra ciudad, inactivo y el mismo repartidor', () => {
  const base = { pedidoEstado: 'en_camino', sameDriver: false, driverFound: true, sameCity: true, driverEstado: 'en_ruta' };
  expect(reassignCheck(base).ok).toBe(true);
  expect(reassignCheck({ ...base, pedidoEstado: 'entregado' }).statusCode).toBe(409);
  expect(reassignCheck({ ...base, pedidoEstado: 'cancelado' }).statusCode).toBe(409);
  expect(reassignCheck({ ...base, sameCity: false }).statusCode).toBe(403);
  expect(reassignCheck({ ...base, driverFound: false }).statusCode).toBe(403);
  expect(reassignCheck({ ...base, driverEstado: 'inactivo' }).statusCode).toBe(403);
  expect(reassignCheck({ ...base, bajaLogica: true }).statusCode).toBe(403);
  expect(reassignCheck({ ...base, sameDriver: true }).statusCode).toBe(422);
});

test('el teléfono prefiere la referencia y el dto no lleva código', () => {
  expect(phoneOf({ telefono_referencia: ' 618111 ', cliente: { telefono: '618222' } })).toBe('618111');
  expect(phoneOf({ telefono_referencia: '', cliente: { telefono: '618222' } })).toBe('618222');
  const dia = toPedidoDia({
    pedido: {
      id: 4,
      numero_pedido: 'P-4',
      estado: 'en_camino',
      codigo_entrega: '123456',
      telefono_referencia: '618111',
      direccion_entrega: 'Calle 1',
      cliente: { nombre_completo: 'Ana', telefono: '618222', lat: 24.02, lng: -104.65 },
    },
    rutaPedido: { id: 9, estado_entrega: 'pendiente' },
    ruta: { fkid_ciudad: 2, fkid_repartidor: 3, tiempo_estimado: 200, distancia_estimada: 62, repartidor: { id: 3, nombre_completo: 'Luis', lat_actual: 24.01, lng_actual: -104.64 } },
  });
  expect(dia.telefono).toBe('618111');
  expect(dia.repartidor.lat).toBe(24.01);
  expect(dia.repartidor.lng).toBe(-104.64);
  expect(dia.lat).toBe(24.02);
  expect(dia.lng).toBe(-104.65);
  expect(dia.codigo_entrega).toBeUndefined();
  expect(dia.ciudad_id).toBe(2);
  expect(dia.tiempo_estimado).toBe(200);
  expect(dia.distancia_estimada).toBe(62);
  expect(dia.modificado).toBe(false);
  expect(dia.comprobante_url).toBeNull();
  expect(dia.total).toBe(0);
  expect(toPedidoDia({
    pedido: { id: 8, numero_pedido: 'P-8', estado: 'no_entregado', fecha_entrega_real: '2026-11-09T23:30:00Z' },
    rutaPedido: { id: 13, estado_entrega: 'fallido' },
    ruta: {},
  }).fecha_incidencia).toBe('2026-11-09');
  const tocado = toPedidoDia({
    pedido: {
      id: 4,
      numero_pedido: 'P-4',
      estado: 'en_camino',
      created_at: '2026-10-07T12:00:00Z',
      metodo_pago: 'efectivo',
      productos: [{ created_at: '2026-10-07T12:00:00Z', updated_at: '2026-10-07T12:10:00Z', baja_logica: false }],
    },
    rutaPedido: { id: 9, estado_entrega: 'en_camino' },
    ruta: {},
  });
  expect(tocado.modificado).toBe(true);
  const cobroDistinto = toPedidoDia({
    pedido: {
      id: 5,
      numero_pedido: 'P-5',
      estado: 'entregado',
      metodo_pago: 'efectivo',
      productos: [],
      cobro_entrega: { metodo: 'transferencia', comprobante_path: 'comprobantes/pago-5.jpg' },
    },
    rutaPedido: { id: 10, estado_entrega: 'entregado' },
    ruta: {},
  });
  expect(cobroDistinto.modificado).toBe(true);
  expect(cobroDistinto.comprobante_url).toBe('/uploads/comprobantes/pago-5.jpg');
  expect(cobroDistinto.estado_cobro).toBe('completo');
  expect(toPedidoDia({
    pedido: { id: 6, numero_pedido: 'P-6', estado: 'en_camino', metodo_pago: 'transferencia' },
    rutaPedido: { id: 11, estado_entrega: 'pendiente' },
    ruta: {},
  }).estado_cobro).toBe('falta cobro');
  expect(toPedidoDia({
    pedido: {
      id: 7,
      numero_pedido: 'P-7',
      estado: 'entregado',
      metodo_pago: 'transferencia',
      cobro_entrega: { metodo: 'transferencia', monto_transferencia: 90, comprobante_path: null },
    },
    rutaPedido: { id: 12, estado_entrega: 'entregado' },
    ruta: {},
  }).estado_cobro).toBe('falta comprobante');
  const detalle = toSolicitudDetalle({
    notificacion: { id: 8, datos: { tipo: 'check_in' }, fecha_creacion: '2026-10-07', hora_creacion: '09:00:00' },
    repartidor: { id: 3, nombre_completo: 'Luis' },
    cargas: [{ id: 4, fkid_producto: 8, nombre: 'Arena', cantidad: 2, precio_unitario: 10, es_extra: false, secreto: 1 }],
    dineroEsperado: 80,
    pedido: { codigo_entrega: '123456', telefono_referencia: '618' },
  });
  expect(detalle.dinero_esperado).toBe(80);
  expect(detalle.cargas).toEqual([{
    id: 4,
    fkid_producto: 8,
    nombre: 'Arena',
    cantidad: 2,
    precio_unitario: 10,
    es_extra: false,
  }]);
  expect(toSolicitudDetalle({
    notificacion: { id: 8, datos: { tipo: 'check_in' }, fecha_creacion: '2026-10-07', hora_creacion: '09:00:00' },
    repartidor: { id: 3, nombre_completo: 'Luis' },
    cargas: [
      { id: 4, fkid_producto: 8, nombre: 'Costal de 20 kg', cantidad: 5, precio_unitario: 10, es_extra: false },
      { id: 5, fkid_producto: 11, nombre: 'Perlas', cantidad: 1, precio_unitario: 20, es_extra: false },
      { id: 6, fkid_producto: 9, nombre: 'Costal de 20 kg', cantidad: 1, precio_unitario: 10, es_extra: false },
    ],
    dineroEsperado: 80,
  }).cargas).toEqual([
    { id: 4, fkid_producto: 8, nombre: 'Costal de 20 kg', cantidad: 6, precio_unitario: 10, es_extra: false },
    { id: 5, fkid_producto: 11, nombre: 'Perlas', cantidad: 1, precio_unitario: 20, es_extra: false },
  ]);
  expect(detalle.codigo_entrega).toBeUndefined();
  expect(JSON.stringify(detalle)).not.toContain('123456');
});

test('el histórico solo incluye check-in leídos y no cancelados', () => {
  const base = { leida: true, datos: { tipo: 'check_in', estado_solicitud: 'abierta' } };
  expect(isValidatedCheckIn(base)).toBe(true);
  expect(isValidatedCheckIn({ ...base, leida: false })).toBe(false);
  expect(isValidatedCheckIn({ leida: true, datos: { tipo: 'check_in', estado_solicitud: 'cancelada' } })).toBe(false);
  expect(isValidatedCheckIn({ leida: true, datos: { tipo: 'soporte', estado_solicitud: 'abierta' } })).toBe(false);
  const row = toCargaValidada({
    notificacion: { id: 2, datos: { tipo: 'check_in' }, fecha_creacion: '2026-10-09', hora_creacion: '10:00:00' },
    repartidor: { id: 3, nombre_completo: 'Luis' },
    jornada: {
      dinero_esperado: 80,
      validado_por_nombre: 'Mariana G.',
      cargas: [{ id: 1, fkid_producto: 4, nombre: 'Arena', cantidad: 2, precio_unitario: 10, es_extra: false }],
    },
  });
  expect(row.validado_por_nombre).toBe('Mariana G.');
  expect(row.dinero_esperado).toBe(80);
  expect(row.cargas[0].nombre).toBe('Arena');
  expect(row.cobros).toEqual([]);
});

test('reagendar el mismo día solo lo hace un super admin', () => {
  expect(reagendarCheck({ fecha: '2026-10-24', hoy: '2026-10-23', rol: 'user' }).ok).toBe(true);
  expect(reagendarCheck({ fecha: '2026-10-23', hoy: '2026-10-23', rol: 'admin' }).statusCode).toBe(403);
  expect(reagendarCheck({ fecha: '2026-10-23', hoy: '2026-10-23', rol: 'super_admin' }).ok).toBe(true);
  expect(reagendarCheck({ fecha: '2026-10-22', hoy: '2026-10-23', rol: 'super_admin' }).statusCode).toBe(422);
});

test('un repartidor queda con un solo contacto de incidencia', () => {
  const norma = normalizarContacto({ telefono: '618 189 2035', repartidorIds: [2, 2, 4] });
  expect(norma.ok).toBe(true);
  expect(norma.repartidorIds).toEqual([2, 4]);
  expect(normalizarContacto({ telefono: '12', repartidorIds: [] }).statusCode).toBe(422);
  const rows = quitarRepartidores([
    { usuarioId: 1, telefono: '1111111111', repartidorIds: [2, 3] },
    { usuarioId: 8, telefono: '6181892035', repartidorIds: [9] },
  ], 8, norma.repartidorIds);
  expect(rows[0].repartidorIds).toEqual([3]);
  expect(telefonoDeRepartidor(rows, 2)).toBe('6181892035');
  expect(telefonoDeRepartidor(rows, 3)).toBe('1111111111');
  const varias = normalizarLineas([
    { telefono: '6181111111', repartidor_ids: [2] },
    { telefono: '6182222222', repartidor_ids: [4] },
  ]);
  expect(varias.ok).toBe(true);
  expect(telefonoDeRepartidor([{ telefono: varias.telefono, repartidores: varias.numeros }], 4)).toBe('6182222222');
  expect(normalizarLineas([
    { telefono: '6181111111', repartidor_ids: [2] },
    { telefono: '6182222222', repartidor_ids: [2] },
  ]).statusCode).toBe(422);
});

test('solo un super admin autoriza una excepción, un contacto o un cierre directo', () => {
  expect(puedeAutorizarExcepcion('super_admin')).toBe(true);
  expect(puedeAutorizarExcepcion({ role: 'super_admin' })).toBe(true);
  expect(puedeAutorizarExcepcion({ rol: { nombre: 'super_admin' } })).toBe(true);
  expect(puedeAutorizarExcepcion({ role: 'admin' })).toBe(false);
  expect(puedeAutorizarExcepcion('admin')).toBe(false);
  expect(puedeAutorizarExcepcion('supervisor_ventas')).toBe(false);
  expect(puedeAutorizarExcepcion('user')).toBe(false);
  expect(puedeAutorizarExcepcion('')).toBe(false);
  expect(cierreDirectoCheck({ rol: 'admin', tieneJornada: true, estado: 'validada' }).statusCode).toBe(403);
  expect(cierreDirectoCheck({ rol: 'super_admin', tieneJornada: false, estado: null }).statusCode).toBe(404);
  expect(cierreDirectoCheck({ rol: 'super_admin', tieneJornada: true, estado: 'cerrada' }).statusCode).toBe(409);
  expect(cierreDirectoCheck({ rol: 'super_admin', tieneJornada: true, estado: 'validada' }).ok).toBe(true);
});

test('la cola ignora leídas, canceladas y otros tipos', () => {
  expect(isOpenSolicitud({ leida: false, datos: { tipo: 'soporte', estado_solicitud: 'abierta' } })).toBe(true);
  expect(isOpenSolicitud({ leida: false, datos: { tipo: 'soporte', estado_solicitud: 'abierta', archivada: true } })).toBe(false);
  expect(isOpenSolicitud({ leida: true, datos: { tipo: 'soporte', estado_solicitud: 'abierta' } })).toBe(false);
  expect(alertaIncidencia({ fecha_creacion: '2026-10-29', datos: { tipo: 'soporte' } }, '2026-10-29')).toBe(true);
  expect(alertaIncidencia({ fecha_creacion: '2026-10-25', datos: { tipo: 'soporte' } }, '2026-10-29')).toBe(true);
  expect(alertaIncidencia({ fecha_creacion: '2026-10-24', datos: { tipo: 'soporte' } }, '2026-10-29')).toBe(false);
  expect(isOpenSolicitud({ leida: false, datos: { tipo: 'check_in', estado_solicitud: 'cancelada' } })).toBe(false);
  expect(isOpenSolicitud({ leida: false, datos: { tipo: 'stock', estado_solicitud: 'abierta' } })).toBe(false);
  const ayer = { leida: false, fecha_creacion: '2026-10-28', datos: { tipo: 'cierre_dia', estado_solicitud: 'abierta' } };
  expect(sigueHoy(ayer, '2026-10-29')).toBe(false);
  expect(sigueHoy({ ...ayer, datos: { tipo: 'check_in' } }, '2026-10-29')).toBe(false);
  expect(sigueHoy({ ...ayer, fecha_creacion: '2026-10-29' }, '2026-10-29')).toBe(true);
  expect(sigueHoy({ ...ayer, datos: { tipo: 'soporte' } }, '2026-10-29')).toBe(true);
  expect(esDeHoy(ayer, '2026-10-29')).toBe(false);
  expect(esDeHoy({ ...ayer, datos: { tipo: 'llamada_cliente' } }, '2026-10-29')).toBe(false);
  expect(esDeHoy({ ...ayer, fecha_creacion: '2026-10-29', datos: { tipo: 'llamada_cliente' } }, '2026-10-29')).toBe(true);
});
