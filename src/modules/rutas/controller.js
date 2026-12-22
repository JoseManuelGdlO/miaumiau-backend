const { Ruta, RutaPedido, Pedido, Repartidor, City, Cliente, Inventario, CategoriaProducto, ProductoPedido, PaquetePedido, Paquete, CobroEntrega } = require('../../models');
const { exigirCupo } = require('./cupo');
const { Op } = require('sequelize');
const { validationResult } = require('express-validator');
const { applyCityFilter } = require('../../utils/cityFilter');
const { ensureDeliveryCode } = require('../app-repartidor/assignCode');
const { dayKey } = require('../app-repartidor/domain');
const { franjaDeHorario } = require('../pedidos/horario');
const { reencolarNoEntregados } = require('../pedidos/reencolar');
const { avisar } = require('../push-nativo');
const { avisoDeEvento } = require('../app-repartidor/avisos');
const { refrescarCargaEnValidacion, olvidarOrdenRuta, ordenarUnaRuta } = require('../app-repartidor/service');
const { geocodePedido, refrescarPolylineRuta, puntoDe, pinDeClienteParaPedido, pinPrestado } = require('../maps/google');
const { Logger } = require('../../utils/logger');

const log = new Logger('Rutas');

async function coordsDePedido(pedidoRow) {
  return geocodePedido(pedidoRow);
}

async function rellenarCoordsParada(rutaPedido, data) {
  // shortcut: un pin ya cotejado con la calle no se vuelve a pedir
  const { claveCalle } = require('../maps/controller');
  const clave = claveCalle(data.pedido?.direccion_entrega);
  const cotejado = !clave || data.pedido?.pin_calle === clave;
  const actual = puntoDe({ lat: data.lat, lng: data.lng });
  if (actual && cotejado && !pinPrestado(data.pedido, actual)) {
    data.lat = actual.lat;
    data.lng = actual.lng;
    return false;
  }
  const coords = (cotejado && (puntoDe(data.pedido) || pinDeClienteParaPedido(data.pedido))) || await coordsDePedido(rutaPedido.pedido);
  if (!coords) {
    if (actual) {
      data.lat = actual.lat;
      data.lng = actual.lng;
    }
    return false;
  }
  data.lat = coords.lat;
  data.lng = coords.lng;
  try {
    await rutaPedido.update({ lat: coords.lat, lng: coords.lng });
  } catch (error) {
    log.warn('[RUTAS] No se guardaron coords de parada', { message: error.message });
  }
  return true;
}

async function refrescarFotoDeRuta(repartidorId, fecha) {
  if (repartidorId == null || repartidorId === '') return;
  try {
    await refrescarCargaEnValidacion({ repartidorId, fecha });
  } catch (error) {
    log.warn('[RUTAS] No se pudo refrescar la carga en validación', { message: error.message });
  }
}

class RutaController {
  // Crear nueva ruta
  async createRuta(req, res) {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          message: 'Datos de entrada inválidos',
          errors: errors.array()
        });
      }

      const {
        nombre_ruta,
        fecha_ruta,
        fkid_ciudad,
        fkid_repartidor,
        estado = 'planificada',
        notas
      } = req.body;

      let repartidorId = fkid_repartidor || null;
      if (repartidorId) {
        const repartidor = await Repartidor.findByPk(repartidorId, {
          include: ['ciudad']
        });

        if (!repartidor) {
          return res.status(404).json({
            success: false,
            message: 'Repartidor no encontrado'
          });
        }

        if (repartidor.estado !== 'disponible' && repartidor.estado !== 'activo') {
          return res.status(400).json({
            success: false,
            message: 'El repartidor no está disponible para asignar rutas'
          });
        }
      }

      // Verificar que la ciudad existe
      const ciudad = await City.findByPk(fkid_ciudad);
      if (!ciudad) {
        return res.status(404).json({
          success: false,
          message: 'Ciudad no encontrada'
        });
      }

      // Crear la ruta
      const ruta = await Ruta.create({
        nombre_ruta,
        fecha_ruta,
        fkid_ciudad,
        fkid_repartidor: repartidorId,
        estado,
        notas,
        total_pedidos: 0,
        total_entregados: 0,
        distancia_estimada: 0.00,
        tiempo_estimado: 0
      });

      // Obtener la ruta creada con sus asociaciones
      const rutaCompleta = await Ruta.findByPk(ruta.id, {
        include: [
          {
            model: Repartidor,
            as: 'repartidor',
            include: ['ciudad']
          },
          {
            model: City,
            as: 'ciudad'
          }
        ]
      });

      res.status(201).json({
        success: true,
        message: 'Ruta creada exitosamente',
        data: rutaCompleta
      });

    } catch (error) {
      log.error('Error al crear ruta:', error);
      res.status(500).json({
        success: false,
        message: 'Error interno del servidor',
        error: error.message
      });
    }
  }

  // Obtener todas las rutas con filtros
  async getAllRutas(req, res) {
    try {
      const {
        page = 1,
        limit = 20,
        estado,
        fecha_ruta,
        fkid_ciudad,
        fkid_repartidor,
        search
      } = req.query;

      const offset = (page - 1) * limit;
      const where = { baja_logica: false };

      // Aplicar filtros
      if (estado) {
        where.estado = estado;
      }

      if (fecha_ruta) {
        where.fecha_ruta = fecha_ruta;
      }

      if (fkid_ciudad) {
        where.fkid_ciudad = fkid_ciudad;
      }

      // Aplicar filtro de ciudad según el usuario autenticado
      // Si el usuario tiene ciudad asignada, solo puede ver rutas de su ciudad
      // Si no tiene ciudad asignada, puede ver todas las rutas
      applyCityFilter(req, where, 'fkid_ciudad');

      if (fkid_repartidor) {
        where.fkid_repartidor = fkid_repartidor;
      }

      if (search) {
        where.nombre_ruta = {
          [Op.iLike]: `%${search}%`
        };
      }

      const { count, rows: rutas } = await Ruta.findAndCountAll({
        where,
        include: [
          {
            model: Repartidor,
            as: 'repartidor',
            include: ['ciudad']
          },
          {
            model: City,
            as: 'ciudad'
          },
          {
            model: RutaPedido,
            as: 'pedidos',
            include: [
              {
                model: Pedido,
                as: 'pedido',
                include: [
                  {
                    model: Cliente,
                    as: 'cliente'
                  },
                  {
                    model: CobroEntrega,
                    as: 'cobro_entrega',
                    required: false,
                  },
                  {
                    model: ProductoPedido,
                    as: 'productos',
                    required: false,
                    include: [{ model: Inventario, as: 'producto', attributes: ['id', 'nombre'], required: false }],
                  },
                  {
                    model: PaquetePedido,
                    as: 'paquetes',
                    required: false,
                    include: [{ model: Paquete, as: 'paquete', attributes: ['id', 'nombre'], required: false }],
                  },
                ]
              }
            ]
          }
        ],
        order: [['fecha_ruta', 'DESC'], ['created_at', 'DESC']],
        limit: parseInt(limit),
        offset: parseInt(offset)
      });

      res.json({
        success: true,
        data: {
          rutas,
          total: count,
          page: parseInt(page),
          limit: parseInt(limit),
          totalPages: Math.ceil(count / limit)
        }
      });

    } catch (error) {
      log.error('Error al obtener rutas:', error);
      res.status(500).json({
        success: false,
        message: 'Error interno del servidor',
        error: error.message
      });
    }
  }

  // Obtener rutas por día específico
  async getRutasByDate(req, res) {
    try {
      const { fecha } = req.params;
      const { fkid_ciudad, estado } = req.query;

      log.debug(`[getRutasByDate] Obteniendo rutas para fecha: ${fecha}, ciudad: ${fkid_ciudad}, estado: ${estado}`);

      const where = {
        fecha_ruta: fecha,
        baja_logica: false,
        estado: 'planificada' // Solo rutas planificadas
      };

      if (fkid_ciudad) {
        where.fkid_ciudad = fkid_ciudad;
      }

      // Aplicar filtro de ciudad según el usuario autenticado
      applyCityFilter(req, where, 'fkid_ciudad');

      // Si se especifica un estado diferente, se puede sobrescribir
      if (estado) {
        where.estado = estado;
      }

      const rutas = await Ruta.findAll({
        where,
        include: [
          {
            model: Repartidor,
            as: 'repartidor',
            include: ['ciudad']
          },
          {
            model: City,
            as: 'ciudad'
          },
          {
            model: RutaPedido,
            as: 'pedidos',
            include: [
              {
                model: Pedido,
                as: 'pedido',
                include: [
                  {
                    model: Cliente,
                    as: 'cliente'
                  },
                  {
                    model: ProductoPedido,
                    as: 'productos',
                    required: false,
                    separate: true
                  },
                  {
                    model: PaquetePedido,
                    as: 'paquetes',
                    required: false,
                    separate: true
                  },
                  {
                    model: CobroEntrega,
                    as: 'cobro_entrega',
                    required: false,
                  }
                ]
              }
            ],
            order: [['orden_entrega', 'ASC']]
          }
        ],
        order: [['created_at', 'ASC']]
      });

      log.debug(`[getRutasByDate] Encontradas ${rutas.length} rutas`);

      // Cargar productos y paquetes para cada pedido manualmente
      const rutasConDetalles = [];
      for (const ruta of rutas) {
        log.debug(`[getRutasByDate] Procesando ruta ${ruta.id} con ${ruta.pedidos.length} pedidos`);
        const rutaData = ruta.toJSON();
        const pedidosConDetalles = [];
        let coordsNuevas = false;
        
        for (const rutaPedido of ruta.pedidos) {
          const rutaPedidoData = rutaPedido.toJSON();
          if (await rellenarCoordsParada(rutaPedido, rutaPedidoData)) coordsNuevas = true;
          
          if (rutaPedidoData.pedido && rutaPedidoData.pedido.id) {
            // Cargar productos manualmente
            const productos = await ProductoPedido.findAll({
              where: { fkid_pedido: rutaPedidoData.pedido.id },
              include: [
                {
                  model: Inventario,
                  as: 'producto',
                  required: false
                }
              ]
            });
            
            // Cargar paquetes manualmente
            const paquetes = await PaquetePedido.findAll({
              where: { fkid_pedido: rutaPedidoData.pedido.id },
              include: [
                {
                  model: Paquete,
                  as: 'paquete',
                  required: false
                }
              ]
            });
            
            // Asignar productos y paquetes al pedido
            rutaPedidoData.pedido.productos = productos.map(p => p.toJSON());
            rutaPedidoData.pedido.paquetes = paquetes.map(p => p.toJSON());
            
            // Log para depuración
            log.debug(`Pedido ${rutaPedidoData.pedido.id} (${rutaPedidoData.pedido.numero_pedido}): ${productos.length} productos, ${paquetes.length} paquetes`);
          }
          
          pedidosConDetalles.push(rutaPedidoData);
        }
        
        rutaData.pedidos = pedidosConDetalles;
        if (coordsNuevas || ruta.ciudad?.direccion_operaciones || ruta.regresa_bodega) {
          try {
            const rutaConParadas = await Ruta.findByPk(ruta.id, {
              include: [
                { model: City, as: 'ciudad', attributes: ['id', 'nombre', 'departamento', 'direccion_operaciones', 'prioridad_ruta'], required: false },
                {
                  model: RutaPedido,
                  as: 'pedidos',
                  include: [{ model: Pedido, as: 'pedido', attributes: ['id', 'horario_preferente'], required: false }],
                },
              ],
            });
            const sinManual = !(rutaConParadas?.pedidos || []).some((parada) => parada.orden_manual);
            if (sinManual && rutaConParadas) {
              if (typeof rutaConParadas.update === 'function') await rutaConParadas.update({ regresa_bodega: true });
              else rutaConParadas.regresa_bodega = true;
              await ordenarUnaRuta(rutaConParadas, { prioridad: 'distancia' });
              const ordenPorId = new Map((rutaConParadas.pedidos || []).map((parada) => [parada.id, parada.orden_entrega]));
              for (const parada of rutaData.pedidos) {
                if (ordenPorId.has(parada.id)) parada.orden_entrega = ordenPorId.get(parada.id);
              }
              rutaData.pedidos.sort((a, b) => (Number(a.orden_entrega) || 0) - (Number(b.orden_entrega) || 0));
            }
            const geo = await refrescarPolylineRuta(rutaConParadas);
            rutaData.polyline_encoded = geo?.encoded ?? rutaConParadas?.polyline_encoded ?? rutaData.polyline_encoded;
            rutaData.tiempo_estimado = geo?.minutos ?? rutaConParadas?.tiempo_estimado ?? rutaData.tiempo_estimado;
            rutaData.distancia_estimada = geo?.km ?? rutaConParadas?.distancia_estimada ?? rutaData.distancia_estimada;
          } catch (polyError) {
            log.warn('[RUTAS] No se pudo guardar la polyline', { message: polyError.message });
          }
        }
        rutasConDetalles.push(rutaData);
      }

      // Usar las rutas con detalles cargados manualmente
      const rutasJSON = rutasConDetalles;

      res.json({
        success: true,
        data: {
          fecha,
          rutas: rutasJSON,
          total_rutas: rutas.length,
          total_pedidos: rutas.reduce((sum, ruta) => sum + ruta.pedidos.length, 0)
        }
      });

    } catch (error) {
      log.error('Error al obtener rutas por fecha:', error);
      res.status(500).json({
        success: false,
        message: 'Error interno del servidor',
        error: error.message
      });
    }
  }

  // Obtener pedidos sin asignar por día
  async getPedidosSinAsignar(req, res) {
    try {
      const { fecha } = req.params;
      const { fkid_ciudad, page = 1, limit = 50 } = req.query;

      const offset = (page - 1) * limit;

      if (fecha === dayKey(new Date(), 'America/Mexico_City')) {
        try {
          await reencolarNoEntregados({ Pedido, fecha });
        } catch (error) {
          log.warn('No se reencolaron los no entregados', { message: error.message });
        }
      }

      // Crear rango de fechas para buscar todo el día
      const fechaInicio = new Date(fecha + 'T00:00:00.000Z');
      const fechaFin = new Date(fecha + 'T23:59:59.999Z');

      // Construir whereClause para pedidos
      const pedidoWhere = {
        fecha_entrega_estimada: {
          [Op.between]: [fechaInicio, fechaFin]
        },
        baja_logica: false
      };

      // Aplicar filtro de ciudad según el usuario autenticado
      // Si el usuario tiene ciudad asignada, solo puede ver pedidos de su ciudad
      if (fkid_ciudad) {
        pedidoWhere.fkid_ciudad = fkid_ciudad;
      }
      applyCityFilter(req, pedidoWhere, 'fkid_ciudad');

      // Buscar pedidos que no estén asignados a ninguna ruta para esa fecha de entrega
      const pedidosSinAsignar = await Pedido.findAll({
        where: {
          ...pedidoWhere,
          id: {
            [Op.notIn]: await RutaPedido.findAll({
              attributes: ['fkid_pedido'],
              include: [
                {
                  model: Ruta,
                  as: 'ruta',
                  where: {
                    fecha_ruta: fecha,
                    baja_logica: false
                  },
                  attributes: []
                }
              ]
            }).then(results => results.map(r => r.fkid_pedido))
          }
        },
        include: [
          {
            model: Cliente,
            as: 'cliente',
            attributes: ['id', 'nombre_completo', 'telefono', 'email', 'fkid_ciudad', 'lat', 'lng'],
            include: [
              {
                model: City,
                as: 'ciudad',
                attributes: ['id', 'nombre', 'departamento']
              }
            ],
            required: false
          },
          {
            model: City,
            as: 'ciudad',
            attributes: ['id', 'nombre', 'departamento'],
            required: false
          },
          {
            model: ProductoPedido,
            as: 'productos',
            include: [
              {
                model: Inventario,
                as: 'producto',
                include: [
                  {
                    model: CategoriaProducto,
                    as: 'categoria'
                  }
                ]
              }
            ]
          }
        ],
        order: [['created_at', 'ASC']],
        limit: parseInt(limit),
        offset: parseInt(offset)
      });

      // Filtrar por ciudad si se especifica
      let pedidosFiltrados = pedidosSinAsignar;
      if (fkid_ciudad) {
        pedidosFiltrados = pedidosSinAsignar.filter(pedido => 
          pedido.cliente && pedido.cliente.fkid_ciudad == fkid_ciudad
        );
      }

      // Contar total para paginación
      const totalCount = await Pedido.count({
        where: {
          fecha_entrega_estimada: {
            [Op.between]: [fechaInicio, fechaFin]
          },
          baja_logica: false,
          id: {
            [Op.notIn]: await RutaPedido.findAll({
              attributes: ['fkid_pedido'],
              include: [
                {
                  model: Ruta,
                  as: 'ruta',
                  where: {
                    fecha_ruta: fecha,
                    baja_logica: false
                  },
                  attributes: []
                }
              ]
            }).then(results => results.map(r => r.fkid_pedido))
          }
        },
        include: [
          {
            model: Cliente,
            as: 'cliente',
            where: fkid_ciudad ? { fkid_ciudad } : undefined,
            attributes: []
          }
        ]
      });

      res.json({
        success: true,
        data: {
          fecha,
          pedidos: pedidosFiltrados,
          total: fkid_ciudad ? pedidosFiltrados.length : totalCount,
          page: parseInt(page),
          limit: parseInt(limit),
          totalPages: Math.ceil((fkid_ciudad ? pedidosFiltrados.length : totalCount) / limit)
        }
      });

    } catch (error) {
      log.error('Error al obtener pedidos sin asignar:', error);
      res.status(500).json({
        success: false,
        message: 'Error interno del servidor',
        error: error.message
      });
    }
  }

  // Obtener ruta por ID
  async getRutaById(req, res) {
    try {
      const { id } = req.params;

      const ruta = await Ruta.findByPk(id, {
        include: [
          {
            model: Repartidor,
            as: 'repartidor',
            include: ['ciudad']
          },
          {
            model: City,
            as: 'ciudad'
          },
          {
            model: RutaPedido,
            as: 'pedidos',
            include: [
              {
                model: Pedido,
                as: 'pedido',
                include: [
                  {
                    model: Cliente,
                    as: 'cliente',
                    include: ['ciudad']
                  },
                  {
                    model: ProductoPedido,
                    as: 'productos',
                    required: false,
                    include: [{
                      model: Inventario,
                      as: 'producto',
                      attributes: ['id', 'nombre', 'descripcion'],
                      required: false,
                    }],
                  },
                  {
                    model: PaquetePedido,
                    as: 'paquetes',
                    required: false,
                    include: [{
                      model: Paquete,
                      as: 'paquete',
                      attributes: ['id', 'nombre', 'descripcion'],
                      required: false,
                    }],
                  },
                  {
                    model: CobroEntrega,
                    as: 'cobro_entrega',
                    required: false,
                  }
                ]
              }
            ],
            order: [['orden_entrega', 'ASC']]
          }
        ]
      });

      if (!ruta) {
        return res.status(404).json({
          success: false,
          message: 'Ruta no encontrada'
        });
      }

      res.json({
        success: true,
        data: ruta
      });

    } catch (error) {
      log.error('Error al obtener ruta:', error);
      res.status(500).json({
        success: false,
        message: 'Error interno del servidor',
        error: error.message
      });
    }
  }

  // Actualizar ruta
  async updateRuta(req, res) {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          message: 'Datos de entrada inválidos',
          errors: errors.array()
        });
      }

      const { id } = req.params;
      const updateData = req.body;

      const ruta = await Ruta.findByPk(id);
      if (!ruta) {
        return res.status(404).json({
          success: false,
          message: 'Ruta no encontrada'
        });
      }

      // Si se está cambiando el repartidor, verificar disponibilidad
      const repartidorAnterior = ruta.fkid_repartidor;
      if (updateData.fkid_repartidor && updateData.fkid_repartidor !== ruta.fkid_repartidor) {
        const repartidor = await Repartidor.findByPk(updateData.fkid_repartidor);
        if (!repartidor) {
          return res.status(404).json({
            success: false,
            message: 'Repartidor no encontrado'
          });
        }

        if (repartidor.estado !== 'disponible' && repartidor.estado !== 'activo') {
          return res.status(400).json({
            success: false,
            message: 'El repartidor no está disponible para asignar rutas'
          });
        }
      }

      await ruta.update(updateData);

      // Obtener la ruta actualizada con sus asociaciones
      const rutaActualizada = await Ruta.findByPk(id, {
        include: [
          {
            model: Repartidor,
            as: 'repartidor',
            include: ['ciudad']
          },
          {
            model: City,
            as: 'ciudad'
          },
          {
            model: RutaPedido,
            as: 'pedidos',
            include: [
              {
                model: Pedido,
                as: 'pedido',
                include: [
                  {
                    model: Cliente,
                    as: 'cliente'
                  }
                ]
              }
            ]
          }
        ]
      });

      if (updateData.fkid_repartidor && Number(updateData.fkid_repartidor) !== Number(repartidorAnterior)) {
        const pedidoId = Number(rutaActualizada?.pedidos?.[0]?.fkid_pedido);
        try {
          const event = Number.isFinite(pedidoId)
            ? { type: 'ruta.actualizada', pedidoId }
            : { type: 'jornada.actualizada' };
          avisar(updateData.fkid_repartidor, event, avisoDeEvento(event));
        } catch (notifyError) {
          log.warn('[RUTAS] No se pudo avisar al repartidor de la ruta asignada', {
            message: notifyError.message,
          });
        }
      }

      res.json({
        success: true,
        message: 'Ruta actualizada exitosamente',
        data: rutaActualizada
      });

    } catch (error) {
      log.error('Error al actualizar ruta:', error);
      res.status(500).json({
        success: false,
        message: 'Error interno del servidor',
        error: error.message
      });
    }
  }

  // Asignar pedidos a una ruta
  async asignarPedidos(req, res) {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          message: 'Datos de entrada inválidos',
          errors: errors.array()
        });
      }

      const { id } = req.params;
      const { pedidos } = req.body;

      const ruta = await Ruta.findByPk(id);
      if (!ruta) {
        return res.status(404).json({
          success: false,
          message: 'Ruta no encontrada'
        });
      }
      // Verificar que los pedidos existen y no están asignados
      const pedidoIds = pedidos.map(p => p.fkid_pedido);
      const pedidosExistentes = await Pedido.findAll({
        where: {
          id: pedidoIds,
          baja_logica: false
        }
      });

      if (pedidosExistentes.length !== pedidoIds.length) {
        return res.status(400).json({
          success: false,
          message: 'Algunos pedidos no existen o están dados de baja'
        });
      }

      // Verificar que los pedidos no estén ya asignados a otra ruta
      const pedidosAsignados = await RutaPedido.findAll({
        where: {
          fkid_pedido: pedidoIds,
          estado_entrega: { [Op.notIn]: ['entregado', 'fallido'] }
        },
        include: [
          {
            model: Ruta,
            as: 'ruta',
            where: {
              baja_logica: false
            },
            attributes: ['id', 'nombre_ruta', 'fecha_ruta']
          }
        ]
      });

      if (pedidosAsignados.length > 0) {
        const rutasConflictivas = pedidosAsignados.map(rp => ({
          pedido_id: rp.fkid_pedido,
          ruta_id: rp.ruta.id,
          ruta_nombre: rp.ruta.nombre_ruta,
          fecha: rp.ruta.fecha_ruta
        }));

        return res.status(400).json({
          success: false,
          message: 'Algunos pedidos ya están asignados a otras rutas',
          pedidos_conflictivos: rutasConflictivas
        });
      }

      if (ruta.fkid_repartidor) {
        try {
          await exigirCupo({ Ruta, RutaPedido }, {
            repartidorId: ruta.fkid_repartidor,
            fecha: ruta.fecha_ruta,
            extra: pedidos.length,
          });
        } catch (error) {
          if (error.status === 409) {
            return res.status(409).json({
              success: false,
              message: error.message,
            });
          }
          throw error;
        }
      }

      // Crear las asignaciones de pedidos
      log.debug(`[RUTAS] Asignando ${pedidos.length} pedidos a la ruta ${id}`);
      log.debug(`[RUTAS] Datos recibidos:`, JSON.stringify(pedidos, null, 2));
      log.debug(`[RUTAS] ID de ruta (tipo): ${typeof id}, valor: ${id}`);
      
      const rutaPedidos = [];
      const errores = [];
      
      for (const pedido of pedidos) {
        try {
          log.debug(`[RUTAS] Intentando crear RutaPedido para pedido ${pedido.fkid_pedido}...`);
          const pedidoAsignado = await Pedido.findByPk(pedido.fkid_pedido, {
            include: [
              { model: City, as: 'ciudad', attributes: ['id', 'nombre', 'departamento'], required: false },
              { model: Cliente, as: 'cliente', attributes: ['id', 'nombre_completo', 'lat', 'lng', 'direccion_geo', 'direccion_entrega'], required: false },
            ],
          });
          const { puntoDe } = require('../maps/google');
          let lat = pedido.lat !== undefined && pedido.lat !== null ? parseFloat(pedido.lat) : null;
          let lng = pedido.lng !== undefined && pedido.lng !== null ? parseFloat(pedido.lng) : null;
          if (!puntoDe({ lat, lng })) {
            const coords = await coordsDePedido(pedidoAsignado);
            if (coords) {
              lat = coords.lat;
              lng = coords.lng;
            } else {
              lat = null;
              lng = null;
            }
          }
          const rutaPedido = await RutaPedido.create({
            fkid_ruta: parseInt(id),
            fkid_pedido: parseInt(pedido.fkid_pedido),
            orden_entrega: parseInt(pedido.orden_entrega),
            lat,
            lng,
            link_ubicacion: pedido.link_ubicacion || null,
            estado_entrega: 'pendiente',
            notas_entrega: pedido.notas_entrega || null
          });
          log.debug(`[RUTAS] ✅ Pedido ${pedido.fkid_pedido} asignado exitosamente (orden ${pedido.orden_entrega}), ID: ${rutaPedido.id}`);
          rutaPedidos.push(rutaPedido);
          try {
            const franja = franjaDeHorario(pedidoAsignado?.horario_preferente);
            if (franja) await rutaPedido.update({ franja });
            await ensureDeliveryCode(pedidoAsignado);
          } catch (codeError) {
            log.error(`[RUTAS] Error generando código de entrega para pedido ${pedido.fkid_pedido}:`, codeError);
          }
        } catch (error) {
          log.error(`[RUTAS] ❌ Error asignando pedido ${pedido.fkid_pedido}:`, error);
          log.error(`[RUTAS] Error details:`, {
            message: error.message,
            name: error.name,
            stack: error.stack,
            parent: error.parent ? error.parent.message : undefined
          });
          errores.push({
            pedido_id: pedido.fkid_pedido,
            error: error.message
          });
        }
      }
      
      log.debug(`[RUTAS] Total de pedidos asignados exitosamente: ${rutaPedidos.length} de ${pedidos.length}`);

      if (rutaPedidos.length > 0) {
        const fecha = String(ruta.fecha_ruta || '').slice(0, 10);
        if (req.body.cierre === 'bodega' || req.body.cierre === 'ultima') {
          await ruta.update({ regresa_bodega: req.body.cierre === 'bodega' });
        }
        if (ruta.fkid_repartidor) olvidarOrdenRuta(ruta.fkid_repartidor, fecha);
        try {
          const rutaParaOrden = await Ruta.findByPk(id, {
            include: [
              { model: City, as: 'ciudad', attributes: ['id', 'nombre', 'departamento', 'direccion_operaciones'], required: false },
              {
                model: RutaPedido,
                as: 'pedidos',
                include: [{ model: Pedido, as: 'pedido', attributes: ['id', 'horario_preferente'], required: false }],
              },
            ],
          });
          await ordenarUnaRuta(rutaParaOrden, {
            prioridad: req.body.prioridad === 'hora' ? 'hora' : req.body.prioridad === 'circular' ? 'circular' : 'distancia',
          });
        } catch (ordenError) {
          log.warn('[RUTAS] No se pudo ordenar la ruta', { message: ordenError.message });
        }
        if (ruta.fkid_repartidor) {
          await refrescarFotoDeRuta(ruta.fkid_repartidor, ruta.fecha_ruta);
          try {
            const pedidoNuevo = Number(rutaPedidos[0].fkid_pedido);
            const event = {
              type: 'ruta.actualizada',
              pedidoId: Number.isFinite(pedidoNuevo) ? pedidoNuevo : rutaPedidos[0].fkid_pedido,
            };
            avisar(ruta.fkid_repartidor, event, avisoDeEvento(event));
          } catch (notifyError) {
            log.warn('[RUTAS] No se pudo avisar al repartidor de la jornada actualizada', {
              message: notifyError.message,
            });
          }
        }
      }

      if (rutaPedidos.length > 0) {
        try {
          const rutaConParadas = await Ruta.findByPk(id, {
            include: [
              { model: City, as: 'ciudad', attributes: ['id', 'nombre', 'departamento', 'direccion_operaciones'], required: false },
              { model: RutaPedido, as: 'pedidos' },
            ],
          });
          await refrescarPolylineRuta(rutaConParadas);
        } catch (polyError) {
          log.warn('[RUTAS] No se pudo guardar la polyline', { message: polyError.message });
        }
      }
      
      if (errores.length > 0) {
        log.error(`[RUTAS] Errores al asignar pedidos:`, errores);
        return res.status(400).json({
          success: false,
          message: `Error al asignar algunos pedidos. ${rutaPedidos.length} asignados, ${errores.length} fallaron`,
          pedidos_asignados: rutaPedidos.length,
          errores: errores
        });
      }
      
      if (rutaPedidos.length === 0) {
        return res.status(400).json({
          success: false,
          message: 'No se pudo asignar ningún pedido a la ruta'
        });
      }

      // Actualizar el total de pedidos en la ruta
      const nuevoTotal = ruta.total_pedidos + rutaPedidos.length;
      await ruta.update({
        total_pedidos: nuevoTotal
      });
      
      // Recargar la ruta para obtener el valor actualizado
      await ruta.reload();
      
      log.debug(`[RUTAS] Total de pedidos en ruta actualizado a: ${ruta.total_pedidos}`);

      // Obtener los pedidos asignados con sus detalles
      const pedidosAsignadosCompletos = await RutaPedido.findAll({
        where: {
          fkid_ruta: parseInt(id)
        },
        include: [
          {
            model: Pedido,
            as: 'pedido',
            include: [
              {
                model: Cliente,
                as: 'cliente',
                include: ['ciudad']
              }
            ]
          }
        ],
        order: [['orden_entrega', 'ASC']]
      });
      
      log.debug(`[RUTAS] Pedidos encontrados en BD después de asignar: ${pedidosAsignadosCompletos.length}`);

      res.json({
        success: true,
        message: 'Pedidos asignados a la ruta exitosamente',
        data: {
          ruta_id: parseInt(id),
          pedidos_asignados: rutaPedidos.length,
          total_pedidos_ruta: ruta.total_pedidos + rutaPedidos.length,
          pedidos: pedidosAsignadosCompletos
        }
      });

    } catch (error) {
      log.error('Error al asignar pedidos:', error);
      res.status(500).json({
        success: false,
        message: 'Error interno del servidor',
        error: error.message
      });
    }
  }

  // Cambiar estado de la ruta
  async cambiarEstado(req, res) {
    try {
      const { id } = req.params;
      const { estado } = req.body;

      const ruta = await Ruta.findByPk(id);
      if (!ruta) {
        return res.status(404).json({
          success: false,
          message: 'Ruta no encontrada'
        });
      }

      await ruta.update({ estado });

      res.json({
        success: true,
        message: `Ruta ${estado} exitosamente`,
        data: {
          id: ruta.id,
          nombre_ruta: ruta.nombre_ruta,
          estado: ruta.estado,
          updated_at: ruta.updated_at
        }
      });

    } catch (error) {
      log.error('Error al cambiar estado de ruta:', error);
      res.status(500).json({
        success: false,
        message: 'Error interno del servidor',
        error: error.message
      });
    }
  }

  // Eliminar ruta (soft delete)
  async deleteRuta(req, res) {
    try {
      const { id } = req.params;

      const ruta = await Ruta.findByPk(id);
      if (!ruta) {
        return res.status(404).json({
          success: false,
          message: 'Ruta no encontrada'
        });
      }

      await ruta.update({ baja_logica: true });

      res.json({
        success: true,
        message: 'Ruta eliminada exitosamente'
      });

    } catch (error) {
      log.error('Error al eliminar ruta:', error);
      res.status(500).json({
        success: false,
        message: 'Error interno del servidor',
        error: error.message
      });
    }
  }

  // Restaurar ruta
  async restoreRuta(req, res) {
    try {
      const { id } = req.params;

      const ruta = await Ruta.findByPk(id);
      if (!ruta) {
        return res.status(404).json({
          success: false,
          message: 'Ruta no encontrada'
        });
      }

      await ruta.update({ baja_logica: false });

      res.json({
        success: true,
        message: 'Ruta restaurada exitosamente',
        data: {
          id: ruta.id,
          nombre_ruta: ruta.nombre_ruta,
          baja_logica: false,
          updated_at: ruta.updated_at
        }
      });

    } catch (error) {
      log.error('Error al restaurar ruta:', error);
      res.status(500).json({
        success: false,
        message: 'Error interno del servidor',
        error: error.message
      });
    }
  }

  // Obtener estadísticas de rutas
  async getEstadisticas(req, res) {
    try {
      const { fecha_inicio, fecha_fin, fkid_ciudad } = req.query;

      const where = { baja_logica: false };

      if (fecha_inicio && fecha_fin) {
        where.fecha_ruta = {
          [Op.between]: [fecha_inicio, fecha_fin]
        };
      }

      if (fkid_ciudad) {
        where.fkid_ciudad = fkid_ciudad;
      }

      // Aplicar filtro de ciudad según el usuario autenticado
      applyCityFilter(req, where, 'fkid_ciudad');

      const rutas = await Ruta.findAll({
        where,
        include: [
          {
            model: RutaPedido,
            as: 'pedidos'
          }
        ]
      });

      const estadisticas = {
        total_rutas: rutas.length,
        rutas_por_estado: {},
        total_pedidos: 0,
        total_entregados: 0,
        distancia_total: 0,
        tiempo_total: 0
      };

      rutas.forEach(ruta => {
        // Contar por estado
        estadisticas.rutas_por_estado[ruta.estado] = 
          (estadisticas.rutas_por_estado[ruta.estado] || 0) + 1;

        // Sumar totales
        estadisticas.total_pedidos += ruta.total_pedidos;
        estadisticas.total_entregados += ruta.total_entregados;
        estadisticas.distancia_total += parseFloat(ruta.distancia_estimada || 0);
        estadisticas.tiempo_total += parseInt(ruta.tiempo_estimado || 0);
      });

      res.json({
        success: true,
        data: estadisticas
      });

    } catch (error) {
      log.error('Error al obtener estadísticas:', error);
      res.status(500).json({
        success: false,
        message: 'Error interno del servidor',
        error: error.message
      });
    }
  }

  // Desasignar un pedido específico de una ruta
  async desasignarPedido(req, res) {
    try {
      const { id, pedidoId } = req.params;

      // Verificar que la ruta existe
      const ruta = await Ruta.findByPk(id);
      if (!ruta) {
        return res.status(404).json({
          success: false,
          message: 'Ruta no encontrada'
        });
      }

      // Verificar que el pedido está asignado a esta ruta
      const rutaPedido = await RutaPedido.findOne({
        where: {
          fkid_ruta: id,
          fkid_pedido: pedidoId
        },
        include: [
          {
            model: Pedido,
            as: 'pedido',
            include: [
              {
                model: Cliente,
                as: 'cliente'
              }
            ]
          }
        ]
      });

      if (!rutaPedido) {
        return res.status(404).json({
          success: false,
          message: 'El pedido no está asignado a esta ruta'
        });
      }

      // Verificar que la ruta no esté en progreso o completada
      if (ruta.estado === 'en_progreso' || ruta.estado === 'completada') {
        return res.status(400).json({
          success: false,
          message: 'No se puede desasignar pedidos de una ruta en progreso o completada'
        });
      }

      // Eliminar la asignación del pedido
      await rutaPedido.destroy();

      if (ruta.fkid_repartidor) {
        await refrescarFotoDeRuta(ruta.fkid_repartidor, ruta.fecha_ruta);
        try {
          avisar(ruta.fkid_repartidor, { type: 'jornada.actualizada' }, avisoDeEvento({ type: 'jornada.actualizada' }));
        } catch (notifyError) {
          log.warn('[RUTAS] No se pudo avisar al repartidor de la jornada actualizada', {
            message: notifyError.message,
          });
        }
      }

      // Actualizar el total de pedidos en la ruta
      await ruta.update({
        total_pedidos: Math.max(0, ruta.total_pedidos - 1)
      });

      // Reordenar los pedidos restantes
      const pedidosRestantes = await RutaPedido.findAll({
        where: {
          fkid_ruta: id
        },
        order: [['orden_entrega', 'ASC']]
      });

      // Actualizar el orden de entrega de los pedidos restantes
      for (let i = 0; i < pedidosRestantes.length; i++) {
        await pedidosRestantes[i].update({
          orden_entrega: i + 1
        });
      }

      try {
        await ruta.reload({ include: [{ model: RutaPedido, as: 'pedidos' }] });
        await refrescarPolylineRuta(ruta);
      } catch (polyError) {
        log.warn('[RUTAS] No se pudo guardar la polyline', { message: polyError.message });
      }

      res.json({
        success: true,
        message: 'Pedido desasignado de la ruta exitosamente',
        data: {
          ruta_id: id,
          pedido_id: pedidoId,
          pedido_desasignado: {
            id: rutaPedido.id,
            pedido: rutaPedido.pedido,
            orden_entrega: rutaPedido.orden_entrega
          },
          total_pedidos_restantes: pedidosRestantes.length,
          total_pedidos_ruta: ruta.total_pedidos
        }
      });

    } catch (error) {
      log.error('Error al desasignar pedido:', error);
      res.status(500).json({
        success: false,
        message: 'Error interno del servidor',
        error: error.message
      });
    }
  }

  // Desasignar repartidor de una ruta
  async desasignarRepartidor(req, res) {
    try {
      const { id } = req.params;

      // Verificar que la ruta existe
      const ruta = await Ruta.findByPk(id, {
        include: [
          {
            model: Repartidor,
            as: 'repartidor',
            include: ['ciudad']
          },
          {
            model: City,
            as: 'ciudad'
          }
        ]
      });

      if (!ruta) {
        return res.status(404).json({
          success: false,
          message: 'Ruta no encontrada'
        });
      }

      // Verificar que la ruta tiene un repartidor asignado
      if (!ruta.fkid_repartidor) {
        return res.status(400).json({
          success: false,
          message: 'La ruta no tiene un repartidor asignado'
        });
      }

      // Verificar que la ruta no esté en progreso o completada
      if (ruta.estado === 'en_progreso' || ruta.estado === 'completada') {
        return res.status(400).json({
          success: false,
          message: 'No se puede desasignar el repartidor de una ruta en progreso o completada'
        });
      }

      // Guardar información del repartidor antes de desasignarlo
      const repartidorDesasignado = {
        id: ruta.repartidor.id,
        codigo_repartidor: ruta.repartidor.codigo_repartidor,
        nombre_completo: ruta.repartidor.nombre_completo,
        tipo_vehiculo: ruta.repartidor.tipo_vehiculo,
        estado: ruta.repartidor.estado
      };

      // Desasignar el repartidor (establecer como null)
      await ruta.update({
        fkid_repartidor: null
      });

      // Actualizar el estado del repartidor a disponible si estaba ocupado
      if (ruta.repartidor.estado === 'ocupado' || ruta.repartidor.estado === 'en_ruta') {
        await ruta.repartidor.update({
          estado: 'disponible'
        });
      }

      res.json({
        success: true,
        message: 'Repartidor desasignado de la ruta exitosamente',
        data: {
          ruta_id: id,
          ruta_nombre: ruta.nombre_ruta,
          repartidor_desasignado: repartidorDesasignado,
          ruta_actualizada: {
            id: ruta.id,
            nombre_ruta: ruta.nombre_ruta,
            fkid_repartidor: null,
            estado: ruta.estado,
            total_pedidos: ruta.total_pedidos
          }
        }
      });

    } catch (error) {
      log.error('Error al desasignar repartidor:', error);
      res.status(500).json({
        success: false,
        message: 'Error interno del servidor',
        error: error.message
      });
    }
  }

  async moverParada(req, res) {
    try {
      const dir = req.body.direccion === 'subir' ? -1 : req.body.direccion === 'bajar' ? 1 : 0;
      if (!dir) {
        return res.status(422).json({ success: false, message: 'La dirección no es válida' });
      }
      const ruta = await Ruta.findByPk(req.params.id, {
        include: [{ model: RutaPedido, as: 'pedidos' }],
      });
      if (!ruta) {
        return res.status(404).json({ success: false, message: 'Ruta no encontrada' });
      }
      const hermanas = [...(ruta.pedidos || [])].sort((a, b) => {
        const orden = (Number(a.orden_entrega) || 0) - (Number(b.orden_entrega) || 0);
        return orden !== 0 ? orden : Number(a.id) - Number(b.id);
      });
      const parada = hermanas.find((row) => Number(row.fkid_pedido) === Number(req.params.pedidoId));
      if (!parada) {
        return res.status(409).json({ success: false, message: 'Ese pedido no está en esta ruta' });
      }
      const index = hermanas.findIndex((row) => Number(row.id) === Number(parada.id));
      const vecino = hermanas[index + dir];
      if (index < 0 || !vecino) {
        return res.json({ success: true, data: { orden_entrega: parada.orden_entrega, orden_manual: true } });
      }
      const ordenActual = parada.orden_entrega;
      const ordenVecino = vecino.orden_entrega;
      await parada.update({ orden_entrega: ordenVecino, orden_manual: true });
      if (typeof vecino.update === 'function') {
        await vecino.update({ orden_entrega: ordenActual, orden_manual: true });
      }
      for (const row of hermanas) {
        if (Number(row.id) === Number(parada.id) || Number(row.id) === Number(vecino.id)) continue;
        if (!row.orden_manual && typeof row.update === 'function') await row.update({ orden_manual: true });
      }
      if (ruta.fkid_repartidor) {
        olvidarOrdenRuta(ruta.fkid_repartidor, String(ruta.fecha_ruta || '').slice(0, 10));
      }
      try {
        const rutaConParadas = await Ruta.findByPk(ruta.id, {
          include: [{ model: RutaPedido, as: 'pedidos' }],
        });
        await refrescarPolylineRuta(rutaConParadas);
      } catch (polyError) {
        log.warn('[RUTAS] No se pudo guardar la polyline', { message: polyError.message });
      }
      return res.json({ success: true, data: { orden_entrega: ordenVecino, orden_manual: true } });
    } catch (error) {
      log.error('Error al mover la parada:', error);
      return res.status(500).json({
        success: false,
        message: 'Error interno del servidor',
        error: error.message,
      });
    }
  }

  async getTrazado(req, res) {
    try {
      const { id } = req.params;
      const ruta = await Ruta.findByPk(id, {
        include: [
          { model: Repartidor, as: 'repartidor', attributes: ['id', 'nombre_completo', 'lat_actual', 'lng_actual', 'ubicacion_at'] },
          { model: City, as: 'ciudad', attributes: ['id', 'nombre', 'departamento'] },
          {
            model: RutaPedido,
            as: 'pedidos',
            include: [{
              model: Pedido,
              as: 'pedido',
              include: [{ model: Cliente, as: 'cliente', attributes: ['id', 'nombre_completo', 'lat', 'lng'] }],
            }],
          },
        ],
      });
      if (!ruta) {
        return res.status(404).json({ success: false, message: 'Ruta no encontrada' });
      }
      const { construirTrazado } = require('../maps/google');
      const data = await construirTrazado(ruta);
      return res.json({ success: true, data });
    } catch (error) {
      log.error('Error al armar el trazado:', error);
      return res.status(500).json({
        success: false,
        message: 'Error interno del servidor',
        error: error.message,
      });
    }
  }
}

module.exports = new RutaController();
