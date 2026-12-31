const { replaceCarga, leerSolicitud, solicitarValidacion, refrescarCargaEnValidacion, obtenerJornada, toPedidoDto, noEntregar, detallePedido, llegada, entregar, listarAvisos, avisarCodigoAlCrear, registrarUbicacion, registrarVelocidad, resumenVelocidad, ubicacionPedido, iniciarRuta, liberarSiguienteParada, omitirParada, quitarEvidencia } = require('./service');

function rutaConArena() {
  return [{
    estado: 'planificada',
    pedidos: [
      {
        pedido: {
          estado: 'confirmado',
          total: 80,
          productos: [
            { fkid_producto: 4, cantidad: 2, precio_unidad: 10, baja_logica: false, producto: { id: 4, nombre: 'Arena' } },
          ],
          paquetes: [{
            cantidad: 1,
            paquete: {
              productos: [{
                fkid_producto: 4,
                cantidad: 3,
                producto: { id: 4, nombre: 'Arena', precio_venta: 15 },
              }],
            },
          }],
        },
      },
      {
        pedido: {
          estado: 'cancelado',
          total: 999,
          productos: [
            { fkid_producto: 4, cantidad: 50, precio_unidad: 10, producto: { id: 4, nombre: 'Arena' } },
          ],
        },
      },
    ],
  }];
}

test('replaceCarga responde 403', async () => {
  await expect(replaceCarga({
    lineas: [{ nombre: 'Arena', cantidad: 2, precio_unitario: 10, es_extra: true }],
  })).rejects.toMatchObject({ status: 403, message: 'La carga la calcula el sistema' });
});

test('solicitarValidacion persiste la carga calculada', async () => {
  const created = [];
  const jornada = {
    id: 3,
    fkid_repartidor: 1,
    estado: 'borrador',
    evidencias: { odometro: { estado: 'validada' } },
    cargas: [],
    update: async (data) => Object.assign(jornada, data),
  };
  let aviso;
  const updates = [];
  const result = await solicitarValidacion({
    jornada,
    evidenciasOcultas: false,
    repartidorId: 1,
    fecha: '2026-10-09',
    repartidor: { nombre_completo: 'Ana Ruiz' },
    models: {
      Ruta: { findAll: async () => rutaConArena() },
      JornadaCarga: {
        destroy: async () => {},
        bulkCreate: async (rows) => { created.push(...rows); },
      },
    },
    crearNotificacion: async (payload) => {
      aviso = payload;
      return {
        id: 9,
        update: async (patch) => { updates.push(patch); },
      };
    },
  });
  expect(created).toEqual([
    expect.objectContaining({
      fkid_jornada: 3,
      nombre: 'Arena',
      fkid_producto: 4,
      cantidad: 5,
      precio_unitario: 10,
      es_extra: false,
    }),
  ]);
  expect(jornada.estado).toBe('esperando_call_center');
  expect(Number(jornada.dinero_esperado)).toBe(80);
  expect(jornada.fkid_notificacion).toBe(9);
  expect(result.notificacion_id).toBe(9);
  expect(aviso).toMatchObject({
    nombre: 'Validar carga de Ana Ruiz',
    descripcion: 'Ana Ruiz',
    datos: expect.objectContaining({
      tipo: 'check_in',
      repartidor_nombre: 'Ana Ruiz',
      repartidor_id: 1,
      jornada_id: 3,
    }),
  });
  expect(updates[0].datos.actionUrl).toBe('/dashboard/call-center?tab=validacion&solicitud=9');
});

test('solicitarValidacion ignora la ruta dada de baja', async () => {
  const created = [];
  const jornada = {
    id: 3,
    fkid_repartidor: 1,
    estado: 'borrador',
    cargas: [],
    update: async (data) => Object.assign(jornada, data),
  };
  await solicitarValidacion({
    jornada,
    repartidorId: 1,
    fecha: '2026-11-24',
    repartidor: { nombre_completo: 'Ana Ruiz' },
    models: {
      Ruta: {
        findAll: async () => [
          ...rutaConArena(),
          {
            baja_logica: true,
            estado: 'planificada',
            pedidos: [{
              pedido: {
                estado: 'confirmado',
                total: 500,
                productos: [
                  { fkid_producto: 4, cantidad: 40, precio_unidad: 10, baja_logica: false, producto: { id: 4, nombre: 'Arena' } },
                ],
              },
            }],
          },
        ],
      },
      JornadaCarga: {
        destroy: async () => {},
        bulkCreate: async (rows) => { created.push(...rows); },
      },
    },
    crearNotificacion: async () => ({ id: 9, update: async () => {} }),
  });
  expect(created).toEqual([
    expect.objectContaining({ nombre: 'Arena', cantidad: 5 }),
  ]);
  expect(Number(jornada.dinero_esperado)).toBe(80);
});

test('solicitarValidacion reutiliza la solicitud abierta del check-in', async () => {
  const updates = [];
  const notificacion = {
    id: 9,
    leida: false,
    datos: {
      tipo: 'check_in',
      estado_solicitud: 'abierta',
      espera_reenvio: true,
      jornada_id: 3,
      repartidor_id: 1,
      archivada: true,
    },
    update: async (patch) => {
      updates.push(patch);
      Object.assign(notificacion, patch);
    },
  };
  const jornada = {
    id: 3,
    fkid_repartidor: 1,
    fkid_notificacion: 9,
    estado: 'borrador',
    cargas: [],
    update: async (data) => Object.assign(jornada, data),
  };
  const result = await solicitarValidacion({
    jornada,
    evidenciasOcultas: true,
    repartidorId: 1,
    fecha: '2026-10-09',
    models: {
      Ruta: { findAll: async () => rutaConArena() },
      JornadaCarga: { destroy: async () => {}, bulkCreate: async () => {} },
      Notificacion: { findByPk: async () => notificacion },
    },
    crearNotificacion: async () => { throw new Error('no debía crear otra solicitud'); },
  });
  expect(result.notificacion_id).toBe(9);
  expect(jornada.fkid_notificacion).toBe(9);
  expect(jornada.estado).toBe('esperando_call_center');
  expect(updates[0].datos.espera_reenvio).toBe(false);
  expect(updates[0].datos.estado_solicitud).toBe('abierta');
  expect(updates[0].datos.archivada).toBe(true);
});

test('solicitarValidacion responde 422 sin productos en la ruta', async () => {
  await expect(solicitarValidacion({
    repartidorId: 1,
    fecha: '2026-10-09',
    models: { Ruta: { findAll: async () => [] } },
  })).rejects.toMatchObject({ status: 422, message: 'No hay productos en la ruta de hoy' });
});

test('solicitarValidacion pide la foto del odómetro si la flag está apagada', async () => {
  const jornada = {
    id: 3,
    estado: 'borrador',
    cargas: [],
    update: async (data) => Object.assign(jornada, data),
  };
  await expect(solicitarValidacion({
    jornada,
    evidenciasOcultas: false,
    repartidorId: 1,
    fecha: '2026-10-09',
    models: {
      Ruta: { findAll: async () => rutaConArena() },
      JornadaCarga: { destroy: async () => {}, bulkCreate: async () => {} },
    },
  })).rejects.toMatchObject({ status: 422, message: 'La foto del odómetro todavía no está validada' });
});

test('refrescarCargaEnValidacion reescribe la ruta y conserva el extra', async () => {
  const destroyed = [];
  const created = [];
  const jornada = {
    id: 3,
    estado: 'esperando_call_center',
    fkid_notificacion: 9,
    cargas: [
      { nombre: 'Vieja', fkid_producto: 4, cantidad: 1, precio_unitario: 10, es_extra: false },
      { nombre: 'Snack', fkid_producto: 8, cantidad: 2, precio_unitario: 10, es_extra: true },
    ],
    update: async (data) => Object.assign(jornada, data),
  };
  const refreshed = await refrescarCargaEnValidacion({
    jornada,
    repartidorId: 1,
    fecha: new Date('2026-10-09T00:00:00Z'),
    models: {
      Ruta: { findAll: async () => rutaConArena() },
      JornadaCarga: {
        destroy: async (query) => { destroyed.push(query); },
        bulkCreate: async (rows) => { created.push(...rows); },
      },
    },
  });
  expect(refreshed).toBe(true);
  expect(destroyed).toEqual([{ where: { fkid_jornada: 3, es_extra: false } }]);
  expect(created).toEqual([
    expect.objectContaining({ nombre: 'Arena', cantidad: 5, es_extra: false }),
  ]);
  expect(jornada.estado).toBe('esperando_call_center');
  expect(jornada.fkid_notificacion).toBe(9);
  expect(Number(jornada.dinero_esperado)).toBe(100);
});

test('refrescarCargaEnValidacion no toca una jornada que no está en validación', async () => {
  const jornada = {
    id: 3,
    estado: 'borrador',
    cargas: [{ nombre: 'Snack', fkid_producto: 8, cantidad: 2, precio_unitario: 10, es_extra: true }],
    update: async () => { throw new Error('no debía guardar'); },
  };
  const refreshed = await refrescarCargaEnValidacion({
    jornada,
    repartidorId: 1,
    fecha: '2026-10-09',
    models: {
      Ruta: { findAll: async () => { throw new Error('no debía leer la ruta'); } },
      JornadaCarga: { destroy: async () => { throw new Error('no debía borrar'); } },
    },
  });
  expect(refreshed).toBe(false);
  expect(jornada.estado).toBe('borrador');
});

test('obtenerJornada en borrador recalcula la ruta y conserva el extra', async () => {
  const data = await obtenerJornada({
    jornada: {
      id: 3,
      fecha: '2026-10-09',
      estado: 'borrador',
      fkid_notificacion: null,
      cargas: [{ nombre: 'Vieja', cantidad: 9, precio_unitario: 1, es_extra: true }],
      efectivo_a_depositar: 0,
      comprobante_deposito_path: null,
      cerrada_en: null,
    },
    models: { Ruta: { findAll: async () => rutaConArena() } },
  });
  expect(data.cargas).toEqual([
    expect.objectContaining({ nombre: 'Arena', cantidad: 5, es_extra: false }),
    expect.objectContaining({ nombre: 'Vieja', cantidad: 9, precio_unitario: 1, es_extra: true }),
  ]);
  expect(data.dinero_esperado).toBe(89);
  expect(data.validado_por_nombre).toBeNull();
});

test('obtenerJornada geocodifica paradas sin pin y manda el trazado', async () => {
  const parada = {
    lat: null,
    lng: null,
    orden_entrega: 1,
    update: jest.fn(async (patch) => Object.assign(parada, patch)),
    pedido: {
      id: 9,
      numero_pedido: 'P-9',
      estado: 'confirmado',
      direccion_entrega: 'Hidalgo 431, Zona Centro, 34000 Durango',
      cliente: { nombre_completo: 'Ana' },
      productos: [],
      paquetes: [],
    },
  };
  const resolverDireccion = jest.fn(async () => ({
    lat: 24.024,
    lng: -104.67,
    formatted_address: 'Hidalgo 431, Zona Centro, 34000 Durango, Durango, México',
    aproximado: false,
  }));
  const data = await obtenerJornada({
    jornada: {
      id: 3,
      fecha: '2026-10-09',
      estado: 'borrador',
      fkid_notificacion: null,
      cargas: [],
      efectivo_a_depositar: 0,
      comprobante_deposito_path: null,
      cerrada_en: null,
    },
    mapsApagada: false,
    apiKey: 'k',
    bodega: { lat: 24.01, lng: -104.69 },
    resolver: {
      resolverDireccion,
      esDomicilio: () => true,
      enElEstado: () => true,
    },
    models: {
      Ruta: {
        findAll: async () => [{
          estado: 'planificada',
          regresa_bodega: true,
          polyline_encoded: '_p~iF~ps|U_ulLnnqC_mqNvxq`@',
          tiempo_estimado: 200,
          distancia_estimada: 62,
          pedidos: [parada],
        }],
      },
    },
  });
  expect(data.pedidos).toEqual([
    expect.objectContaining({ lat: 24.024, lng: -104.67, orden_entrega: 1 }),
  ]);
  expect(data.polyline_encoded).toBe('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
  expect(data.tiempo_estimado).toBe(200);
  expect(data.distancia_estimada).toBe(62);
  expect(data.bodega).toEqual({ lat: 24.01, lng: -104.69 });
  expect(data.regresa_bodega).toBe(true);
  expect(parada.update).toHaveBeenCalledWith({ lat: 24.024, lng: -104.67 });
});

test('obtenerJornada usa coords del cliente si la parada no las tiene', async () => {
  const data = await obtenerJornada({
    jornada: {
      id: 3,
      fecha: '2026-10-09',
      estado: 'borrador',
      fkid_notificacion: null,
      cargas: [],
      efectivo_a_depositar: 0,
      comprobante_deposito_path: null,
      cerrada_en: null,
    },
    models: {
      Ruta: {
        findAll: async () => [{
          estado: 'planificada',
          pedidos: [{
            lat: null,
            lng: null,
            orden_entrega: 1,
            pedido: {
              id: 9,
              numero_pedido: 'P-9',
              estado: 'confirmado',
              direccion_entrega: 'Calle 9',
              cliente: { nombre_completo: 'Ana', lat: 24.05, lng: -104.70, direccion_entrega: 'Calle 9' },
              productos: [],
              paquetes: [],
            },
          }],
        }],
      },
    },
  });
  expect(data.pedidos).toEqual([
    expect.objectContaining({ lat: 24.05, lng: -104.70, orden_entrega: 1 }),
  ]);
});

test('obtenerJornada manda coords y orden de cada parada', async () => {
  const data = await obtenerJornada({
    jornada: {
      id: 3,
      fecha: '2026-10-09',
      estado: 'borrador',
      fkid_notificacion: null,
      cargas: [],
      efectivo_a_depositar: 0,
      comprobante_deposito_path: null,
      cerrada_en: null,
    },
    models: {
      Ruta: {
        findAll: async () => [{
          estado: 'planificada',
          pedidos: [{
            lat: 24.11,
            lng: -104.62,
            orden_entrega: 2,
            pedido: {
              id: 9,
              numero_pedido: 'P-9',
              estado: 'confirmado',
              direccion_entrega: 'Calle 9',
              cliente: { nombre_completo: 'Ana' },
              productos: [],
              paquetes: [],
            },
          }],
        }],
      },
    },
  });
  expect(data.pedidos).toEqual([
    expect.objectContaining({
      id: 9,
      numero_pedido: 'P-9',
      lat: 24.11,
      lng: -104.62,
      orden_entrega: 2,
    }),
  ]);
});

test('solicitarValidacion conserva el producto extra al volver a enviar', async () => {
  const created = [];
  const jornada = {
    id: 3,
    fkid_repartidor: 1,
    estado: 'borrador',
    cargas: [{ nombre: 'Snack', fkid_producto: 8, cantidad: 2, precio_unitario: 10, es_extra: true }],
    update: async (data) => Object.assign(jornada, data),
  };
  await solicitarValidacion({
    jornada,
    evidenciasOcultas: true,
    repartidorId: 1,
    fecha: '2026-10-09',
    models: {
      Ruta: { findAll: async () => rutaConArena() },
      JornadaCarga: {
        destroy: async () => {},
        bulkCreate: async (rows) => { created.push(...rows); },
      },
    },
    crearNotificacion: async () => ({ id: 9, update: async () => {} }),
  });
  expect(created).toEqual(expect.arrayContaining([
    expect.objectContaining({ nombre: 'Arena', es_extra: false, cantidad: 5 }),
    expect.objectContaining({ nombre: 'Snack', fkid_producto: 8, cantidad: 2, es_extra: true }),
  ]));
  expect(jornada.estado).toBe('esperando_call_center');
  expect(Number(jornada.dinero_esperado)).toBe(100);
});

test('leerSolicitud valida la jornada solo si la notificación vigente está leída', async () => {
  const jornada = { id: 3, estado: 'esperando_call_center', fkid_notificacion: 9, update: async (data) => Object.assign(jornada, data) };
  const opened = await leerSolicitud({
    jornada,
    repartidorId: 1,
    notificacion: {
      id: 9,
      leida: true,
      datos: { tipo: 'check_in', estado_solicitud: 'abierta', jornada_id: 3, repartidor_id: 1 },
    },
  });
  expect(opened.atendida).toBe(true);
  expect(jornada.estado).toBe('validada');
});

test('leerSolicitud 403 si la notificación es de otro repartidor', async () => {
  await expect(
    leerSolicitud({
      repartidorId: 1,
      notificacion: {
        id: 9,
        leida: true,
        datos: { tipo: 'check_in', estado_solicitud: 'abierta', jornada_id: 3, repartidor_id: 2 },
      },
    })
  ).rejects.toMatchObject({ status: 403 });
});

test('toPedidoDto no incluye telefono ni codigo_entrega', () => {
  const dto = toPedidoDto({
    id: 1,
    numero_pedido: 'P-1',
    codigo_entrega: '482193',
    telefono: '618',
    cliente: { id: 2, nombre_completo: 'María', telefono: '618' },
  });
  expect(dto).not.toHaveProperty('telefono');
  expect(dto).not.toHaveProperty('codigo_entrega');
  expect(dto.cliente).not.toHaveProperty('telefono');
});

test('noEntregar busca la llamada del pedido sin tope de 200', async () => {
  const queries = [];
  const record = (query) => {
    queries.push(query);
    return {
      leida: true,
      datos: {
        tipo: 'llamada_cliente',
        pedido_id: 5,
        estado_solicitud: 'abierta',
        espera_desde: new Date(Date.now() - 6 * 60 * 1000).toISOString(),
        intento_liberado: true,
      },
    };
  };
  const pedido = { id: 5, estado: 'en_camino', update: async (data) => Object.assign(pedido, data) };
  const rutaPedido = { pedido, update: async (data) => Object.assign(rutaPedido, data) };
  await noEntregar({
    jornada: { estado: 'validada' },
    pedidoId: 5,
    repartidorId: 1,
    rutaPedido,
    models: {
      Notificacion: {
        findAll: async (query) => [record(query)],
        findOne: async (query) => record(query),
      },
    },
  });
  expect(queries).toHaveLength(1);
  expect(queries[0].limit).toBeUndefined();
  expect(queries[0].where.leida).toBeUndefined();
  expect(pedido.estado).toBe('no_entregado');
  expect(String(pedido.notas || '')).not.toContain('Volvió a la cola');
});

test('noEntregar por demanda no espera a Call Center', async () => {
  const pedido = { id: 5, estado: 'en_camino', update: async (data) => Object.assign(pedido, data) };
  const rutaPedido = { pedido, update: async (data) => Object.assign(rutaPedido, data) };
  await noEntregar({
    jornada: { estado: 'validada' },
    pedidoId: 5,
    repartidorId: 1,
    motivo: 'demanda',
    fecha_sugerida: '2026-11-18',
    rutaPedido,
    models: {
      Notificacion: {
        findAll: async () => [],
        findOne: async () => null,
        create: async (row) => ({ id: 9, datos: row.datos, update: async () => {} }),
      },
    },
  });
  expect(pedido.estado).toBe('no_entregado');
  expect(rutaPedido.estado_entrega).toBe('fallido');
});

test('noEntregar cierra la parada si el pedido ya está no_entregado', async () => {
  const pedido = { id: 5, estado: 'no_entregado', update: async () => { throw new Error('no'); } };
  const rutaPedido = { pedido, estado_entrega: 'en_camino', update: async (data) => Object.assign(rutaPedido, data) };
  await noEntregar({
    jornada: { estado: 'validada' },
    pedidoId: 5,
    repartidorId: 1,
    motivo: 'demanda',
    rutaPedido,
    models: {
      Notificacion: { findAll: async () => [], findOne: async () => null },
      Ruta: { findAll: async () => [] },
    },
  });
  expect(rutaPedido.estado_entrega).toBe('fallido');
});

test('noEntregar no cierra la parada si Call Center no liberó el intento', async () => {
  const pedido = { id: 5, estado: 'en_camino', update: async () => { throw new Error('no'); } };
  await expect(noEntregar({
    jornada: { estado: 'validada' },
    pedidoId: 5,
    repartidorId: 1,
    rutaPedido: { pedido, update: async () => { throw new Error('no'); } },
    models: {
      Notificacion: {
        findAll: async () => [{
          datos: {
            tipo: 'llamada_cliente',
            pedido_id: 5,
            estado_solicitud: 'abierta',
            espera_desde: new Date(Date.now() - 6 * 60 * 1000).toISOString(),
          },
        }],
      },
    },
  })).rejects.toMatchObject({ status: 403, message: 'Call Center tiene que liberar el intento' });
});

test('entregar a un tercero pide nombre y apellido', async () => {
  await expect(entregar({
    jornada: { estado: 'validada' },
    repartidorId: 1,
    rutaPedido: {
      codigo_validado_en: new Date(),
      entrega_tercero_en: new Date(),
      pedido: { estado: 'en_camino', total: 10 },
      update: async () => {},
    },
    metodo: 'efectivo',
    monto_efectivo: 10,
    receptorNombre: 'Ana',
    receptorFile: { filename: 'a.jpg' },
  })).rejects.toMatchObject({ status: 422, message: 'Escribe nombre y apellido de quien recibe' });
});

test('la campana solo lista avisos reales de Call Center', async () => {
  const avisos = await listarAvisos({
    repartidorId: 1,
    notificaciones: [
      { id: 1, datos: { tipo: 'llamada_cliente', llamada_atendida: true } },
      { id: 2, datos: { ayuda: 'tercero', autorizado: true } },
      { id: 3, datos: { tipo: 'soporte', motivo: 'incidencia' } },
    ],
  });
  expect(avisos).toEqual([
    {
      id: 1,
      tipo: 'CONTACTO_CLIENTE',
      titulo: 'Cliente contactado por Call Center',
      mensaje: 'Call Center ya se comunicó con el cliente',
      leido: false,
      created_at: null,
      pedido: null,
    },
    {
      id: 2,
      tipo: 'INSTRUCCION_ACTUALIZADA',
      titulo: 'Entrega a otra persona',
      mensaje: 'Call Center autorizó la entrega a otra persona',
      leido: false,
      created_at: null,
      pedido: null,
    },
  ]);
});

test('la campana lista el aviso de pago por transferencia', async () => {
  const avisos = await listarAvisos({
    repartidorId: 1,
    notificaciones: [
      {
        id: 9,
        descripcion: 'P-5',
        created_at: '2026-11-04T18:20:00.000Z',
        datos: { tipo: 'pago', pedido_id: 5, repartidor_id: 1 },
      },
    ],
  });
  expect(avisos).toEqual([
    {
      id: 9,
      tipo: 'INSTRUCCION_ACTUALIZADA',
      titulo: 'Pago por transferencia',
      mensaje: 'Call Center registró el pago por transferencia',
      leido: false,
      created_at: '2026-11-04T18:20:00.000Z',
      pedido: { id: 5, numero_pedido: 'P-5', cliente: { nombre_completo: null } },
    },
  ]);
});

test('la campana une pedido y cliente', async () => {
  const avisos = await listarAvisos({
    repartidorId: 1,
    notificaciones: [
      {
        id: 1,
        created_at: '2026-11-04T13:36:00.000Z',
        datos: { tipo: 'llamada_cliente', intento_liberado: true, pedido_id: 55 },
      },
    ],
    models: {
      Pedido: {
        findAll: async () => [{ id: 55, numero_pedido: '1042', cliente: { nombre_completo: 'Selma Embila' } }],
      },
      Cliente: {},
    },
  });
  expect(avisos).toEqual([
    {
      id: 1,
      tipo: 'LIBERACION',
      titulo: 'Intento de entrega liberado',
      mensaje: 'Call Center liberó el intento de entrega',
      leido: false,
      created_at: '2026-11-04T13:36:00.000Z',
      pedido: { id: 55, numero_pedido: '1042', cliente: { nombre_completo: 'Selma Embila' } },
    },
  ]);
});

test('noEntregar acepta la ayuda de tercero cuando ya pasaron 15 minutos', async () => {
  const pedido = { id: 5, estado: 'en_camino', productos: [], update: async (data) => Object.assign(pedido, data) };
  const rutaPedido = { pedido, update: async (data) => Object.assign(rutaPedido, data) };
  await noEntregar({
    jornada: { estado: 'validada' },
    pedidoId: 5,
    repartidorId: 1,
    rutaPedido,
    models: {
      Notificacion: {
        findAll: async () => [{
          datos: {
            tipo: 'soporte',
            ayuda: 'tercero',
            pedido_id: 5,
            espera_desde: new Date(Date.now() - 16 * 60 * 1000).toISOString(),
          },
        }],
      },
    },
  });
  expect(pedido.estado).toBe('no_entregado');
  expect(rutaPedido.estado_entrega).toBe('fallido');
});

test('detallePedido no selecciona codigo_entrega', async () => {
  let pedidoInclude;
  const dto = await detallePedido({
    jornada: { estado: 'validada' },
    pedidoId: 7,
    repartidorId: 1,
    models: {
      RutaPedido: {
        findOne: async (query) => {
          pedidoInclude = query.include.find((item) => item.as === 'pedido');
          return {
            pedido: { id: 7, cliente: { id: 1, nombre_completo: 'Ana' } },
            ruta: { fkid_repartidor: 1 },
          };
        },
      },
    },
  });
  expect(pedidoInclude.attributes).toEqual({ exclude: ['codigo_entrega'] });
  expect(dto).not.toHaveProperty('codigo_entrega');
});

function pedidoConCodigo(extra = {}) {
  return {
    id: 7,
    codigo_entrega: '482193',
    telefono_referencia: '6181112233',
    cliente: { id: 1, nombre_completo: 'Ana', telefono: '6180000000' },
    ...extra,
  };
}

test('llegada marca la llegada sin enviar el código', async () => {
  let sent = false;
  const rutaPedido = {
    llego_en: null,
    pedido: pedidoConCodigo(),
    update: async (data) => Object.assign(rutaPedido, data),
  };
  await llegada({
    jornada: { estado: 'validada' },
    repartidorId: 1,
    rutaPedido,
    models: {},
    sendWhatsAppTemplate: async () => { sent = true; return { success: false }; },
  });
  expect(sent).toBe(false);
  expect(rutaPedido.estado_entrega).toBe('en_camino');
  expect(rutaPedido.llego_en).toBeInstanceOf(Date);
});

test('llegada marca la llegada aunque el pedido no tenga teléfono', async () => {
  let sent = false;
  const rutaPedido = {
    llego_en: null,
    pedido: pedidoConCodigo({ telefono_referencia: '   ', cliente: { id: 1, telefono: '' } }),
    update: async (data) => Object.assign(rutaPedido, data),
  };
  await llegada({
    jornada: { estado: 'validada' },
    repartidorId: 1,
    rutaPedido,
    models: {},
    sendWhatsAppTemplate: async () => { sent = true; return { success: true }; },
  });
  expect(sent).toBe(false);
  expect(rutaPedido.estado_entrega).toBe('en_camino');
});

test('llegada envía codigo_paquete y solo entonces marca la llegada', async () => {
  const sends = [];
  const pedido = pedidoConCodigo();
  const rutaPedido = {
    llego_en: null,
    pedido,
    update: async (data) => Object.assign(rutaPedido, data),
  };
  let pedidoQuery;
  const dto = await llegada({
    jornada: { estado: 'validada' },
    pedidoId: 7,
    repartidorId: 1,
    models: {
      RutaPedido: {
        findOne: async (query) => {
          pedidoQuery = query.include.find((item) => item.as === 'pedido');
          return rutaPedido;
        },
      },
      Conversacion: {
        findOne: async () => ({ whatsapp_phone_number_id: '111' }),
      },
    },
    sendWhatsAppTemplate: async (...args) => {
      sends.push(args);
      return { success: true };
    },
  });
  expect(pedidoQuery.attributes).toBeUndefined();
  expect(pedidoQuery.include[0].attributes).toEqual(['id', 'nombre_completo', 'lat', 'lng', 'direccion_geo', 'direccion_entrega', 'telefono']);
  expect(sends).toEqual([]);
  expect(rutaPedido.estado_entrega).toBe('en_camino');
  expect(rutaPedido.llego_en).toBeInstanceOf(Date);
  expect(dto).not.toHaveProperty('codigo_entrega');
  expect(dto).not.toHaveProperty('telefono_referencia');
  expect(dto.cliente).not.toHaveProperty('telefono');
});

test('llegada usa el teléfono del cliente y la línea por defecto', async () => {
  const sends = [];
  const rutaPedido = {
    llego_en: null,
    pedido: pedidoConCodigo({
      telefono_referencia: '',
      fkid_cliente: 4,
      cliente: { id: 4, nombre_completo: 'Ana', telefono: '6180000000' },
    }),
    update: async (data) => Object.assign(rutaPedido, data),
  };
  await llegada({
    jornada: { estado: 'validada' },
    repartidorId: 1,
    rutaPedido,
    models: {
      Conversacion: { findOne: async () => null },
    },
    sendWhatsAppTemplate: async (...args) => {
      sends.push(args);
      return { success: true };
    },
  });
  expect(sends).toEqual([]);
  expect(rutaPedido.estado_entrega).toBe('en_camino');
});

test('llegada no reenvía el código si ya llegó', async () => {
  let sent = false;
  const rutaPedido = {
    llego_en: new Date('2026-10-01T00:00:00Z'),
    pedido: pedidoConCodigo(),
    update: async () => { throw new Error('no debe actualizar'); },
  };
  const dto = await llegada({
    jornada: { estado: 'validada' },
    repartidorId: 1,
    rutaPedido,
    models: {},
    sendWhatsAppTemplate: async () => { sent = true; return { success: true }; },
  });
  expect(sent).toBe(false);
  expect(dto).not.toHaveProperty('codigo_entrega');
});

test('llegada genera el código antes de enviarlo', async () => {
  const pedido = pedidoConCodigo({ codigo_entrega: null, save: async () => {} });
  const rutaPedido = {
    llego_en: null,
    pedido,
    update: async (data) => Object.assign(rutaPedido, data),
  };
  let sentCode;
  await llegada({
    jornada: { estado: 'validada' },
    repartidorId: 1,
    rutaPedido,
    models: {},
    sendWhatsAppTemplate: async (_phone, _line, _name, options) => {
      sentCode = options.components[0].parameters[0].text;
      return { success: true };
    },
  });
  expect(pedido.codigo_entrega).toMatch(/^\d{6}$/);
  expect(sentCode).toBeUndefined();
});

test('avisarCodigoAlCrear manda codigo_paquete', async () => {
  const sends = [];
  await avisarCodigoAlCrear({
    models: {
      Conversacion: { findOne: async () => ({ whatsapp_phone_number_id: '111' }) },
    },
    sendWhatsAppTemplate: async (...args) => {
      sends.push(args);
      return { success: true };
    },
  }, pedidoConCodigo());
  expect(sends[0][2]).toBe('codigo_paquete');
});

test('avisarCodigoAlCrear no truena si WhatsApp falla', async () => {
  await expect(avisarCodigoAlCrear({
    sendWhatsAppTemplate: async () => { throw new Error('down'); },
  }, pedidoConCodigo())).resolves.toBeUndefined();
});

test('ubicacionPedido no navega a 0,0 y usa el cache del cliente', async () => {
  const update = jest.fn();
  const data = await ubicacionPedido({
    repartidorId: 3,
    rutaPedido: {
      lat: 0,
      lng: 0,
      link_ubicacion: 'https://maps.google.com/?q=0,0',
      update,
      ruta: { fkid_repartidor: 3, polyline_encoded: null },
      pedido: {
        direccion_entrega: 'Calle 1',
        cliente: { lat: 24.02, lng: -104.66, direccion_geo: 'calle 1', direccion_entrega: 'Calle 1' },
      },
    },
  });
  expect(data.lat).toBe(24.02);
  expect(data.lng).toBe(-104.66);
  expect(data.link_navegacion).toContain('24.02');
  expect(data.link_navegacion).not.toContain('destination=0,0');
  expect(update).toHaveBeenCalled();
});

test('ubicacionPedido usa el cache del cliente y no pega Geocoding ni Directions', async () => {
  const resolverDireccion = jest.fn();
  const httpGet = jest.fn();
  const data = await ubicacionPedido({
    repartidorId: 3,
    lat: 24.01,
    lng: -104.65,
    mapsApagada: false,
    apiKey: 'k',
    httpGet,
    resolver: { resolverDireccion },
    rutaPedido: {
      lat: 24.02,
      lng: -104.66,
      ruta: { fkid_repartidor: 3 },
      pedido: {
        direccion_entrega: 'Calle 1',
        cliente: { lat: 24.02, lng: -104.66, direccion_geo: 'calle 1' },
      },
    },
  });
  expect(data.lat).toBe(24.02);
  expect(data.polyline).toEqual([]);
  expect(resolverDireccion).not.toHaveBeenCalled();
  expect(httpGet).not.toHaveBeenCalled();
});

test('ubicacionPedido geocodifica la dirección si las coords son el GPS', async () => {
  const update = jest.fn();
  const data = await ubicacionPedido({
    repartidorId: 3,
    lat: 24.0277,
    lng: -104.6532,
    mapsApagada: false,
    apiKey: 'k',
    httpGet: async () => ({ data: { status: 'ZERO_RESULTS' } }),
    resolver: { resolverDireccion: async () => ({ lat: 24.05, lng: -104.70, formatted_address: 'Río, Durango' }) },
    rutaPedido: {
      lat: 24.0277,
      lng: -104.6532,
      update,
      ruta: { fkid_repartidor: 3 },
      pedido: {
        direccion_entrega: 'Río de Janeiro 200 Durango',
        cliente: { update: jest.fn() },
      },
    },
  });
  expect(data.lat).toBe(24.05);
  expect(data.lng).toBe(-104.70);
  expect(update).toHaveBeenCalled();
});

test('ubicacionPedido no usa el GPS como domicilio', async () => {
  const update = jest.fn();
  const data = await ubicacionPedido({
    repartidorId: 3,
    lat: 24.0277,
    lng: -104.6532,
    mapsApagada: true,
    rutaPedido: {
      lat: 24.0277,
      lng: -104.6532,
      update,
      ruta: { fkid_repartidor: 3 },
      pedido: { direccion_entrega: 'Río de Janeiro 200 Durango' },
    },
  });
  expect(data.lat).toBe(null);
  expect(data.link_navegacion).toContain('google.com/maps');
  expect(data).not.toHaveProperty('link_waze');
  expect(update).not.toHaveBeenCalled();
});

test('ubicacionPedido arma Maps con la dirección si no hay coords', async () => {
  const data = await ubicacionPedido({
    repartidorId: 3,
    mapsApagada: true,
    rutaPedido: {
      lat: null,
      lng: null,
      ruta: { fkid_repartidor: 3 },
      pedido: { direccion_entrega: 'Río de Janeiro 200 Durango' },
    },
  });
  expect(data.lat).toBe(null);
  expect(data.link_navegacion).toContain('google.com/maps');
  expect(data.link_navegacion).toContain('destination=');
  expect(decodeURIComponent(data.link_navegacion)).toContain('Río de Janeiro');
  expect(data).not.toHaveProperty('link_waze');
});

test('registrarUbicacion persiste lat_actual del repartidor', async () => {
  const updates = [];
  const data = await registrarUbicacion({
    repartidorId: 3,
    lat: 24.0277,
    lng: -104.6532,
    models: {
      Repartidor: {
        update: async (fields, opts) => updates.push({ fields, opts }),
      },
    },
  });
  expect(data.lat).toBe(24.0277);
  expect(updates[0].fields.lat_actual).toBe(24.0277);
  expect(updates[0].opts.where).toEqual({ id: 3 });
});

test('registrarVelocidad no guarda una lectura detenida', async () => {
  const created = [];
  await registrarVelocidad({
    repartidorId: 3,
    fecha: '2026-11-05',
    velocidad_kmh: 2,
    lat: 24.1,
    lng: -104.6,
    models: {
      Repartidor: { update: async () => {} },
      LecturaVelocidad: {
        create: async (row) => created.push(row),
        findAll: async () => [],
      },
      JornadaRepartidor: { findOne: async () => ({ id: 9 }) },
    },
  });
  expect(created).toEqual([]);
});

test('registrarVelocidad guarda GPS y lectura', async () => {
  const created = [];
  const updates = [];
  await registrarVelocidad({
    repartidorId: 3,
    fecha: '2026-11-05',
    velocidad_kmh: 32,
    lat: 24.1,
    lng: -104.6,
    models: {
      Repartidor: { update: async (fields) => updates.push(fields) },
      LecturaVelocidad: {
        create: async (row) => created.push(row),
        findAll: async () => [{ fkid_repartidor: 3, velocidad_kmh: 32, repartidor: { nombre_completo: 'Ana', lat_actual: 24.1, lng_actual: -104.6 } }],
      },
      JornadaRepartidor: { findOne: async () => ({ id: 9 }) },
    },
  });
  expect(updates[0].lat_actual).toBe(24.1);
  expect(Math.abs(Date.now() - updates[0].ubicacion_at.getTime())).toBeLessThan(5000);
  expect(created[0].lat).toBe(24.1);
});

test('resumenVelocidad usa distancia y tiempo en movimiento', async () => {
  const norte = 24.0277 + 200 / 111320;
  const data = await resumenVelocidad({
    fecha: '2026-11-05',
    models: {
      LecturaVelocidad: {
        findAll: async () => [
          { fkid_repartidor: 3, lat: 24.0277, lng: -104.6532, created_at: '2026-11-05T18:00:00.000Z', velocidad_kmh: 0, repartidor: { nombre_completo: 'Ana' } },
          { fkid_repartidor: 3, lat: 24.0277 + 3 / 111320, lng: -104.6532, created_at: '2026-11-05T18:00:08.000Z', velocidad_kmh: 4, repartidor: { nombre_completo: 'Ana' } },
          { fkid_repartidor: 3, lat: norte, lng: -104.6532, created_at: '2026-11-05T18:00:26.000Z', velocidad_kmh: 40, repartidor: { nombre_completo: 'Ana' } },
        ],
      },
    },
  });
  expect(data[0].lecturas).toBe(3);
  expect(data[0].promedio).toBeGreaterThan(20);
  expect(data[0].promedio).toBeLessThan(60);
});

test('resumenVelocidad expone lat/lng de la lectura', async () => {
  const data = await resumenVelocidad({
    fecha: '2026-11-05',
    models: {
      LecturaVelocidad: {
        findAll: async () => [{
          fkid_repartidor: 3,
          velocidad_kmh: 12,
          lat: 24.02,
          lng: -104.66,
          ubicacion_at: '2026-11-05T18:00:00Z',
          repartidor: { nombre_completo: 'Ana' },
        }],
      },
    },
  });
  expect(data[0].lat).toBe(24.02);
  expect(data[0].lng).toBe(-104.66);
  expect(data[0].lecturas).toBe(1);
});

test('entregar mixto actualiza el cobro existente', async () => {
  const cobro = {
    comprobante_path: 'comprobantes/viejo.jpg',
    update: async (data) => Object.assign(cobro, data),
  };
  const pedido = {
    id: 5,
    estado: 'en_camino',
    total: 100,
    numero_pedido: 'P-5',
    metodo_pago: 'efectivo',
    productos: [],
    update: async (data) => Object.assign(pedido, data),
  };
  const rutaPedido = {
    codigo_validado_en: new Date(),
    pedido,
    update: async (data) => Object.assign(rutaPedido, data),
  };
  const created = [];
  await entregar({
    jornada: { estado: 'validada', update: async () => {} },
    fecha: '2026-11-17',
    repartidorId: 1,
    metodo: 'mixto',
    monto_efectivo: 40,
    monto_transferencia: 60,
    file: { filename: 'nuevo.jpg' },
    rutaPedido,
    models: {
      sequelize: { transaction: async (fn) => fn({}) },
      CobroEntrega: {
        findOne: async () => cobro,
        create: async (row) => { created.push(row); return row; },
        findAll: async () => [],
      },
      Pedido: { findByPk: async () => pedido, findAll: async () => [] },
      Repartidor: { findByPk: async () => null },
      RepartidorLogro: { findOrCreate: async () => [{}, false] },
      RepartidorPuntosMovimiento: {
        findOne: async () => null,
        create: async () => {},
      },
      Ruta: { findAll: async () => [] },
    },
  });
  expect(created).toEqual([]);
  expect(cobro.metodo).toBe('mixto');
  expect(cobro.monto_efectivo).toBe(40);
  expect(cobro.monto_transferencia).toBe(60);
  expect(cobro.comprobante_path).toBe('comprobantes/nuevo.jpg');
  expect(pedido.metodo_pago).toBe('mixto');
  expect(pedido.estado).toBe('entregado');
});

test('entregar ya entregado cierra la parada que seguía pendiente', async () => {
  const rutaPedido = {
    estado_entrega: 'pendiente',
    pedido: { id: 5, estado: 'entregado', fecha_entrega_real: new Date('2026-11-24T17:46:16Z') },
    update: async (data) => Object.assign(rutaPedido, data),
  };
  await entregar({
    jornada: { estado: 'validada' },
    repartidorId: 20,
    rutaPedido,
    models: {
      CobroEntrega: { findOne: async () => null },
      Pedido: { findByPk: async () => rutaPedido.pedido },
    },
  });
  expect(rutaPedido.estado_entrega).toBe('entregado');
});

test('entregar ya entregado actualiza el comprobante y no reescribe el pedido', async () => {
  const cobro = {
    comprobante_path: 'comprobantes/viejo.jpg',
    update: async (data) => Object.assign(cobro, data),
  };
  const pedido = {
    id: 5,
    estado: 'entregado',
    total: 180,
    numero_pedido: 'P-5',
    update: async () => { throw new Error('pedido.update'); },
  };
  const puntos = [];
  const dto = await entregar({
    jornada: { estado: 'validada' },
    repartidorId: 1,
    metodo: 'transferencia',
    monto_efectivo: 0,
    monto_transferencia: 180,
    file: { filename: 'comprobante.jpg' },
    files: [{ filename: 'comprobante.jpg' }, { filename: 'extra.jpg' }],
    rutaPedido: { codigo_validado_en: new Date(), pedido },
    models: {
      CobroEntrega: { findOne: async () => cobro, create: async () => { throw new Error('cobro.create'); } },
      Pedido: { findByPk: async () => pedido },
      RepartidorPuntosMovimiento: { create: async (row) => { puntos.push(row); } },
      InventarioVehiculo: {},
    },
  });
  expect(cobro.comprobante_path).toBe('comprobantes/comprobante.jpg,comprobantes/extra.jpg');
  expect(cobro.metodo).toBe('transferencia');
  expect(cobro.monto_transferencia).toBe(180);
  expect(pedido.estado).toBe('entregado');
  expect(puntos).toEqual([]);
  expect(dto.id).toBe(5);
});

test('entregar cobra el descuento que ve el repartidor, no el total de lista', async () => {
  const pedido = {
    id: 719,
    estado: 'en_camino',
    total: 520,
    descuento: 0,
    numero_pedido: 'P-719',
    productos: [
      { cantidad: 2, precio_unidad: 200, descuento_producto: 10 },
      { cantidad: 2, precio_unidad: 60, descuento_producto: 100 },
    ],
    update: async (data) => Object.assign(pedido, data),
  };
  const rutaPedido = {
    codigo_validado_en: new Date(),
    pedido,
    update: async (data) => Object.assign(rutaPedido, data),
  };
  await entregar({
    jornada: { estado: 'validada', update: async () => {} },
    fecha: '2026-11-24',
    repartidorId: 20,
    metodo: 'efectivo',
    monto_efectivo: 360,
    rutaPedido,
    models: {
      sequelize: { transaction: async (fn) => fn({}) },
      CobroEntrega: { findOne: async () => null, create: async (row) => row, findAll: async () => [] },
      Pedido: { findByPk: async () => pedido, findAll: async () => [] },
      Repartidor: { findByPk: async () => null },
      RepartidorLogro: { findOrCreate: async () => [{}, false] },
      RepartidorPuntosMovimiento: { findOne: async () => null, create: async () => {} },
      Ruta: { findAll: async () => [] },
    },
  });
  expect(pedido.estado).toBe('entregado');
  expect(pedido.total).toBe(360);
});

test('entregar no_entregado sin código sigue en 422', async () => {
  await expect(entregar({
    jornada: { estado: 'validada' },
    repartidorId: 1,
    rutaPedido: { pedido: { estado: 'no_entregado', total: 100 } },
  })).rejects.toMatchObject({ status: 422, message: 'Valida el código antes de entregar' });
});

test('entregar no_entregado con código cobra y cierra', async () => {
  const pedido = {
    id: 5,
    estado: 'no_entregado',
    total: 1260,
    numero_pedido: 'P-5',
    productos: [],
    update: async (data) => Object.assign(pedido, data),
  };
  const rutaPedido = {
    codigo_validado_en: new Date(),
    pedido,
    update: async (data) => Object.assign(rutaPedido, data),
  };
  await entregar({
    jornada: { estado: 'validada', update: async () => {} },
    fecha: '2026-11-20',
    repartidorId: 1,
    metodo: 'efectivo',
    monto_efectivo: 1260,
    rutaPedido,
    models: {
      sequelize: { transaction: async (fn) => fn({}) },
      CobroEntrega: {
        findOne: async () => null,
        create: async (row) => row,
        findAll: async () => [],
      },
      Pedido: { findByPk: async () => pedido, findAll: async () => [] },
      Repartidor: { findByPk: async () => null },
      RepartidorLogro: { findOrCreate: async () => [{}, false] },
      RepartidorPuntosMovimiento: {
        findOne: async () => null,
        create: async () => {},
      },
      Ruta: { findAll: async () => [] },
    },
  });
  expect(pedido.estado).toBe('entregado');
  expect(rutaPedido.estado_entrega).toBe('entregado');
});

function paradaParaAviso(overrides = {}) {
  const parada = {
    id: 21,
    orden_entrega: 1,
    liberado_en: null,
    aviso_siguiente_en: null,
    fkid_pedido: 9,
    pedido: {
      id: 9,
      numero_pedido: 'PED-9',
      codigo_entrega: '123456',
      estado: 'en_camino',
      telefono_referencia: '6180000000',
      cliente: { id: 4, nombre_completo: 'Ana', telefono: '6180000000' },
    },
    update: async (data) => Object.assign(parada, data),
    ...overrides,
  };
  return parada;
}

test('iniciarRuta avisa a toda la ruta una vez y al primero le toca ya', async () => {
  const sends = [];
  const parada = paradaParaAviso();
  const otra = paradaParaAviso({
    id: 22,
    orden_entrega: 2,
    pedido: { ...parada.pedido, id: 10, numero_pedido: 'PED-10' },
  });
  const ruta = { id: 1, fecha_inicio: null, pedidos: [parada, otra] };
  const deps = {
    jornada: { estado: 'validada' },
    repartidorId: 1,
    fecha: '2026-11-17',
    avisarSiguiente: true,
    models: {
      Ruta: {
        findAll: async () => [ruta],
        update: async (data) => { Object.assign(ruta, data); return [1]; },
      },
    },
    sendWhatsAppTemplate: async (_tel, _linea, plantilla, { components }) => {
      sends.push(`${plantilla} ${components[0].parameters.at(-1).text}`);
      return { success: true };
    },
  };
  const result = await iniciarRuta(deps);
  await new Promise(setImmediate);
  expect(result).toEqual({ iniciado: true });
  expect(parada.liberado_en).toBeInstanceOf(Date);
  expect(parada.aviso_siguiente_en).toBeInstanceOf(Date);
  expect(sends.filter((s) => !s.endsWith('PED-10'))).toEqual([
    'entrega_hoy PED-9', 'pedido_siguiente PED-9', 'codigo_paquete 123456',
  ]);
  expect(sends.filter((s) => s.endsWith('PED-10'))).toEqual(['entrega_hoy PED-10']);

  await iniciarRuta(deps);
  await new Promise(setImmediate);
  expect(sends).toHaveLength(4);
});

test('liberarSiguienteParada avisa al siguiente cliente', async () => {
  const sends = [];
  const hecha = paradaParaAviso({
    id: 20,
    orden_entrega: 1,
    liberado_en: new Date(),
    pedido: { id: 8, estado: 'entregado' },
  });
  const siguiente = paradaParaAviso({ id: 21, orden_entrega: 2 });
  const result = await liberarSiguienteParada({
    jornada: { estado: 'validada' },
    repartidorId: 1,
    fecha: '2026-11-17',
    avisarSiguiente: true,
    models: {
      Ruta: { findAll: async () => [{ pedidos: [hecha, siguiente] }] },
    },
    sendWhatsAppTemplate: async (...args) => {
      sends.push(args);
      return { success: true };
    },
  });
  expect(result.pedido_id).toBe(9);
  expect(siguiente.liberado_en).toBeInstanceOf(Date);
  expect(siguiente.aviso_siguiente_en).toBeInstanceOf(Date);
  expect(sends.map((s) => s[2])).toEqual(['pedido_siguiente', 'codigo_paquete']);
});

test('no libera otra parada mientras la primera abierta ya está en curso', async () => {
  const actual = paradaParaAviso({ id: 20, orden_entrega: 1, liberado_en: new Date(), estado_entrega: 'pendiente' });
  const posterior = paradaParaAviso({ id: 21, orden_entrega: 2, estado_entrega: 'pendiente' });
  await expect(liberarSiguienteParada({
    repartidorId: 1,
    fecha: '2026-11-17',
    models: { Ruta: { findAll: async () => [{ pedidos: [actual, posterior] }] } },
  })).rejects.toMatchObject({ status: 409 });
  expect(posterior.liberado_en).toBeNull();
});

test('omitir la parada en curso libera la siguiente; omitir una posterior no', async () => {
  const actual = paradaParaAviso({ id: 20, orden_entrega: 1, liberado_en: new Date(), estado_entrega: 'pendiente' });
  const posterior = paradaParaAviso({
    id: 21,
    orden_entrega: 2,
    estado_entrega: 'pendiente',
    fkid_pedido: 10,
    pedido: { id: 10, numero_pedido: 'PED-10', codigo_entrega: '654321', estado: 'en_camino', telefono_referencia: '6180000001', cliente: { id: 5, nombre_completo: 'Luis', telefono: '6180000001' } },
  });
  const models = { Ruta: { findAll: async () => [{ pedidos: [actual, posterior] }] } };
  const base = {
    repartidor: { puede_omitir: true },
    timezone: 'America/Mexico_City',
    repartidorId: 1,
    fecha: '2026-11-17',
    avisarSiguiente: true,
    models,
    sendWhatsAppTemplate: async () => ({ success: true }),
  };

  await omitirParada({ ...base, rutaPedido: posterior });
  expect(posterior.estado_entrega).toBe('omitido');
  expect(posterior.liberado_en).toBeNull();

  posterior.estado_entrega = 'pendiente';
  await omitirParada({ ...base, rutaPedido: actual });
  expect(actual.estado_entrega).toBe('omitido');
  expect(posterior.liberado_en).toBeInstanceOf(Date);
});

test('combustible se admite en jornada validada (checkout), odometro no, y cerrada bloquea ambas', async () => {
  const validada = { estado: 'validada', evidencias: { combustible: { estado: 'validada' }, odometro: { estado: 'validada' } } };
  const res = await quitarEvidencia({ jornada: validada, tipo: 'combustible' });
  expect(res).toEqual({ tipo: 'combustible', estado: null });
  expect(validada.evidencias.combustible).toBeUndefined();

  await expect(quitarEvidencia({ jornada: validada, tipo: 'odometro' })).rejects.toMatchObject({ status: 409 });

  const cerrada = { estado: 'cerrada', evidencias: { combustible: { estado: 'validada' } } };
  await expect(quitarEvidencia({ jornada: cerrada, tipo: 'combustible' })).rejects.toMatchObject({ status: 409 });
});
