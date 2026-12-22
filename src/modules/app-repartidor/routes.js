const express = require('express');
const router = express.Router();
const { authenticateRepartidor } = require('../../middleware/repartidorAuth');
const { uploadComprobantes, uploadEvidencias, uploadRepartidores } = require('../../utils/uploadImages');
const controller = require('./controller');

router.use(authenticateRepartidor);
router.get('/me', controller.me);
router.post('/me/foto', uploadRepartidores.single('foto'), controller.foto);
router.get('/jornada', controller.jornada);
router.put('/jornada/carga', controller.replaceCarga);
router.post('/jornada/iniciar', controller.iniciarRuta);
router.post('/jornada/evidencias', uploadEvidencias.single('foto'), controller.evidencia);
router.delete('/jornada/evidencias/:tipo', controller.quitarEvidencia);
router.post('/jornada/solicitar-validacion', controller.solicitarValidacion);
router.get('/jornada/bodega', controller.bodega);
router.post('/jornada/extras', controller.extras);
router.get('/jornada/paquetes', controller.paquetes);
router.post('/jornada/paquetes', controller.agregarPaquete);
router.delete('/jornada/paquetes/:pedidoId', controller.quitarPaquete);
router.get('/solicitudes/:notificacionId', controller.leerSolicitud);
router.get('/inventario', controller.inventario);
router.get('/velocidad', controller.velocidad);
router.post('/velocidad', controller.velocidad);
router.patch('/ubicacion', controller.ubicacionGps);
router.get('/avisos', controller.avisos);
router.post('/push-token', controller.pushToken);
router.delete('/push-token', controller.borrarPushToken);
router.get('/pedidos', controller.pedidos);
router.get('/pedidos/:id/ubicacion', controller.ubicacion);
router.get('/pedidos/:id', controller.pedido);
router.post('/pedidos/:id/llegada', controller.llegada);
router.post('/pedidos/:id/solicitar-llamada', controller.solicitarLlamada);
router.post('/pedidos/:id/no-entregado', controller.noEntregar);
router.post('/pedidos/:id/omitir', controller.omitir);
router.post('/pedidos/:id/retomar', controller.retomar);
router.post('/pedidos/:id/codigo', controller.codigo);
router.put('/pedidos/:id/productos', controller.productos);
router.post('/pedidos/:id/calificar', controller.calificar);
// shortcut: 4 fotos caben en el varchar de 255; más pide otra columna
router.post('/pedidos/:id/entregar', uploadComprobantes.fields([
  { name: 'comprobante', maxCount: 4 },
  { name: 'receptor', maxCount: 4 },
]), controller.entregar);
router.post('/caja', uploadComprobantes.single('comprobante'), controller.caja);
router.post('/soporte', controller.soporte);
router.get('/estadisticas', controller.estadisticas);
router.get('/logros', controller.logros);

module.exports = router;
