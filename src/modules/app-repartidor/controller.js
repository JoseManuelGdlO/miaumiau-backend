const { City } = require('../../models');
const { dayKey } = require('./domain');
const service = require('./service');
const { guardarToken, borrarToken } = require('../push-nativo');
const { Logger } = require('../../utils/logger');

const log = new Logger('AppRepartidor');
const MUTATIONS = new Set([
  'replaceCarga',
  'solicitarValidacion',
  'llegada',
  'solicitarLlamada',
  'noEntregar',
  'codigo',
  'productos',
  'entregar',
  'caja',
  'soporte',
]);

async function fechaDeHoy(req) {
  let timezone = req.repartidor?.ciudad?.timezone;
  if (!timezone && req.repartidor?.fkid_ciudad) {
    const ciudad = await City.findByPk(req.repartidor.fkid_ciudad);
    timezone = ciudad?.timezone;
  }
  return { fecha: dayKey(new Date(), timezone), timezone };
}

function mensajeAlRepartidor(status, message) {
  if (status >= 500) return 'No se pudo completar. Intenta de nuevo.';
  return message || 'No se pudo completar la solicitud';
}

function depsFrom(req, extra = {}) {
  return {
    repartidorId: req.repartidorId,
    repartidor: req.repartidor,
    pedidoId: req.params.id,
    ...extra,
  };
}

async function handle(req, res, run, action) {
  try {
    const data = await run();
    if (data && data.statusCode && data.statusCode !== 200) {
      const status = data.statusCode;
      if (status >= 500) log.error(`${action} falló`, { message: data.message });
      else log.warn(`${action} rechazado`, { status, reason: data.message || 'rechazado' });
      return res.status(status).json({
        success: false,
        message: mensajeAlRepartidor(status, data.message),
      });
    }
    if (MUTATIONS.has(action)) log.info(action, { id: req.params && req.params.id });
    return res.json({ success: true, data });
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) log.error(`${action} falló`, { message: err.message });
    else log.warn(`${action} rechazado`, { status, reason: err.message });
    return res.status(status).json({ success: false, message: mensajeAlRepartidor(status, err.message) });
  }
}

async function me(req, res) {
  return handle(req, res, async () => {
    const { fecha, timezone } = await fechaDeHoy(req);
    return service.perfil(depsFrom(req, { fecha, timezone }));
  }, 'me');
}

async function foto(req, res) {
  return handle(req, res, async () => {
    if (req.fileValidationError) {
      const err = Object.assign(new Error(req.fileValidationError), { status: 422 });
      throw err;
    }
    return service.actualizarFoto(depsFrom(req, { file: req.file }));
  }, 'foto');
}

async function evidencia(req, res) {
  return handle(req, res, async () => {
    if (req.fileValidationError) throw Object.assign(new Error(req.fileValidationError), { status: 422 });
    const { fecha, timezone } = await fechaDeHoy(req);
    return service.guardarEvidencia(depsFrom(req, {
      fecha,
      timezone,
      tipo: req.body.tipo,
      file: req.file,
      fechaCaptura: req.body.fechaCaptura,
      vehiculoId: req.body.vehiculoId,
      origen: req.body.origen,
    }));
  }, 'evidencia');
}

async function quitarEvidencia(req, res) {
  return handle(req, res, async () => {
    const { fecha, timezone } = await fechaDeHoy(req);
    return service.quitarEvidencia(depsFrom(req, { fecha, timezone, tipo: req.params.tipo }));
  }, 'quitarEvidencia');
}

async function jornada(req, res) {
  return handle(req, res, async () => {
    const { fecha, timezone } = await fechaDeHoy(req);
    return service.obtenerJornada(depsFrom(req, { fecha, timezone }));
  }, 'jornada');
}

async function replaceCarga(req, res) {
  return handle(req, res, async () => {
    const { fecha, timezone } = await fechaDeHoy(req);
    return service.replaceCarga(depsFrom(req, {
      fecha,
      timezone,
      lineas: req.body.lineas || req.body.cargas || [],
    }));
  }, 'replaceCarga');
}

async function bodega(req, res) {
  return handle(req, res, async () => service.buscarBodega(depsFrom(req, { q: req.query.q })), 'bodega');
}

async function extras(req, res) {
  return handle(req, res, async () => {
    const { fecha, timezone } = await fechaDeHoy(req);
    return service.agregarExtra(depsFrom(req, {
      fecha,
      timezone,
      fkid_producto: req.body.fkid_producto,
      cantidad: req.body.cantidad,
    }));
  }, 'extras');
}

async function paquetes(req, res) {
  return handle(req, res, async () => {
    const { fecha, timezone } = await fechaDeHoy(req);
    return service.listarPaquetesDisponibles(depsFrom(req, { fecha, timezone }));
  }, 'paquetes');
}

async function agregarPaquete(req, res) {
  return handle(req, res, async () => {
    const { fecha, timezone } = await fechaDeHoy(req);
    return service.agregarPaqueteParada(depsFrom(req, {
      fecha,
      timezone,
      fkid_paquete: req.body.fkid_paquete,
      cantidad: req.body.cantidad,
    }));
  }, 'agregarPaquete');
}

async function quitarPaquete(req, res) {
  return handle(req, res, async () => {
    const { fecha, timezone } = await fechaDeHoy(req);
    return service.quitarPaqueteParada(depsFrom(req, {
      fecha,
      timezone,
      pedidoId: req.params.pedidoId,
    }));
  }, 'quitarPaquete');
}

async function iniciarRuta(req, res) {
  return handle(req, res, async () => {
    const { fecha, timezone } = await fechaDeHoy(req);
    return service.iniciarRuta(depsFrom(req, { fecha, timezone }));
  }, 'iniciarRuta');
}

async function solicitarValidacion(req, res) {
  return handle(req, res, async () => {
    const { fecha, timezone } = await fechaDeHoy(req);
    return service.solicitarValidacion(depsFrom(req, { fecha, timezone }));
  }, 'solicitarValidacion');
}

async function leerSolicitud(req, res) {
  return handle(req, res, async () => {
    const { fecha, timezone } = await fechaDeHoy(req);
    return service.leerSolicitud(depsFrom(req, {
      fecha,
      timezone,
      notificacionId: req.params.notificacionId,
    }));
  }, 'leerSolicitud');
}

async function pedidos(req, res) {
  return handle(req, res, async () => {
    const { fecha, timezone } = await fechaDeHoy(req);
    return service.listarPedidos(depsFrom(req, { fecha, timezone, franja: req.query.franja }));
  }, 'pedidos');
}

async function inventario(req, res) {
  return handle(req, res, async () => service.inventarioVehiculo(depsFrom(req)), 'inventario');
}

async function velocidad(req, res) {
  return handle(req, res, async () => {
    const { fecha } = await fechaDeHoy(req);
    if (req.method === 'GET') return service.resumenVelocidad(depsFrom(req, { fecha }));
    return service.registrarVelocidad(depsFrom(req, {
      fecha,
      velocidad_kmh: req.body?.velocidad_kmh,
      lat: req.body?.lat,
      lng: req.body?.lng,
    }));
  }, 'velocidad');
}

async function ubicacionGps(req, res) {
  return handle(req, res, async () => service.registrarUbicacion(depsFrom(req, {
    lat: req.body?.lat,
    lng: req.body?.lng,
  })), 'ubicacionGps');
}

async function ubicacion(req, res) {
  return handle(req, res, async () => {
    const { fecha, timezone } = await fechaDeHoy(req);
    return service.ubicacionPedido(depsFrom(req, {
      fecha,
      timezone,
      lat: req.query?.lat ?? req.body?.lat,
      lng: req.query?.lng ?? req.body?.lng,
    }));
  }, 'ubicacion');
}

async function pedido(req, res) {
  return handle(req, res, async () => {
    const { fecha, timezone } = await fechaDeHoy(req);
    return service.detallePedido(depsFrom(req, { fecha, timezone }));
  }, 'pedido');
}

async function llegada(req, res) {
  return handle(req, res, async () => {
    const { fecha, timezone } = await fechaDeHoy(req);
    return service.llegada(depsFrom(req, { fecha, timezone }));
  }, 'llegada');
}

async function solicitarLlamada(req, res) {
  return handle(req, res, async () => {
    const { fecha, timezone } = await fechaDeHoy(req);
    return service.crearSoporte(depsFrom(req, {
      fecha,
      timezone,
      motivo: 'llamada',
      pedidoId: req.params.id,
    }));
  }, 'solicitarLlamada');
}

async function omitir(req, res) {
  return handle(req, res, async () => {
    const { fecha, timezone } = await fechaDeHoy(req);
    return service.omitirParada(depsFrom(req, { fecha, timezone }));
  }, 'omitir');
}

async function retomar(req, res) {
  return handle(req, res, async () => {
    const { fecha, timezone } = await fechaDeHoy(req);
    return service.retomarParada(depsFrom(req, { fecha, timezone }));
  }, 'retomar');
}

async function noEntregar(req, res) {
  return handle(req, res, async () => {
    const { fecha, timezone } = await fechaDeHoy(req);
    return service.noEntregar(depsFrom(req, {
      fecha,
      timezone,
      motivo: req.body?.motivo,
      nota: req.body?.nota,
      fecha_sugerida: req.body?.fecha_sugerida,
    }));
  }, 'noEntregar');
}

async function codigo(req, res) {
  return handle(req, res, async () => {
    const { fecha, timezone } = await fechaDeHoy(req);
    return service.validarCodigo(depsFrom(req, {
      fecha,
      timezone,
      codigo: req.body.codigo,
    }));
  }, 'codigo');
}

async function productos(req, res) {
  return handle(req, res, async () => {
    const { fecha, timezone } = await fechaDeHoy(req);
    return service.ajustarProductos(depsFrom(req, {
      fecha,
      timezone,
      items: req.body.items || req.body.productos || req.body.lineas || [],
    }));
  }, 'productos');
}

async function entregar(req, res) {
  return handle(req, res, async () => {
    if (req.fileValidationError) {
      const err = Object.assign(new Error(req.fileValidationError), { status: 422 });
      throw err;
    }
    const { fecha, timezone } = await fechaDeHoy(req);
    return service.entregar(depsFrom(req, {
      fecha,
      timezone,
      metodo: req.body.metodo,
      monto_efectivo: req.body.monto_efectivo,
      monto_transferencia: req.body.monto_transferencia,
      efectivo: req.body.efectivo,
      transferencia: req.body.transferencia,
      file: req.file || req.files?.comprobante?.[0],
      files: req.files?.comprobante || [],
      receptorNombre: req.body.receptor_nombre,
      lugar: req.body.lugar,
      receptorFile: req.files?.receptor?.[0],
      receptorFiles: req.files?.receptor || [],
    }));
  }, 'entregar');
}

async function caja(req, res) {
  return handle(req, res, async () => {
    if (req.fileValidationError) {
      const err = Object.assign(new Error(req.fileValidationError), { status: 422 });
      throw err;
    }
    const { fecha, timezone } = await fechaDeHoy(req);
    return service.registrarCaja(depsFrom(req, {
      fecha,
      timezone,
      efectivo: req.body.efectivo,
      motivo: req.body.motivo,
      nota: req.body.nota,
      file: req.file,
    }));
  }, 'caja');
}

async function soporte(req, res) {
  return handle(req, res, async () => {
    const { fecha, timezone } = await fechaDeHoy(req);
    return service.crearSoporte(depsFrom(req, {
      fecha,
      timezone,
      motivo: req.body.motivo,
      nota: req.body.nota,
      pedidoId: req.body.pedido_id || req.body.pedidoId,
    }));
  }, 'soporte');
}

async function estadisticas(req, res) {
  return handle(req, res, async () => {
    const { fecha, timezone } = await fechaDeHoy(req);
    return service.estadisticas(depsFrom(req, { fecha, timezone }));
  }, 'estadisticas');
}

async function calificar(req, res) {
  return handle(req, res, () => service.calificarCliente(depsFrom(req, {
    estrellas: req.body?.estrellas,
    comentario: req.body?.comentario,
  })), 'calificar');
}

async function avisos(req, res) {
  return handle(req, res, () => service.listarAvisos(depsFrom(req)), 'avisos');
}

async function pushToken(req, res) {
  return handle(req, res, () => guardarToken({ repartidorId: req.repartidorId, token: req.body?.token }), 'pushToken');
}

async function borrarPushToken(req, res) {
  return handle(req, res, () => borrarToken({ repartidorId: req.repartidorId, token: req.body?.token || req.query?.token }), 'borrarPushToken');
}

async function logros(req, res) {
  return handle(req, res, async () => {
    const { fecha, timezone } = await fechaDeHoy(req);
    return service.logros(depsFrom(req, { fecha, timezone }));
  }, 'logros');
}

module.exports = {
  me,
  foto,
  jornada,
  evidencia,
  quitarEvidencia,
  replaceCarga,
  inventario,
  velocidad,
  ubicacionGps,
  bodega,
  extras,
  paquetes,
  agregarPaquete,
  quitarPaquete,
  iniciarRuta,
  solicitarValidacion,
  leerSolicitud,
  pedidos,
  ubicacion,
  pedido,
  llegada,
  solicitarLlamada,
  noEntregar,
  omitir,
  retomar,
  codigo,
  productos,
  entregar,
  calificar,
  caja,
  soporte,
  avisos,
  pushToken,
  borrarPushToken,
  estadisticas,
  logros,
};
