const { City, CityPointOfSale, Cliente, CityWhatsappProfile } = require('../../models');
const { Op } = require('sequelize');
const { mapCityNameToId, validateAndGetCity } = require('../../utils/cityMapper');
const { sequelize } = require('../../config/database');
const { issueCityProfile } = require('../../services/cityWhatsappService');
const { describeWhatsapp, inviteUrlFor } = require('../../services/cityWhatsappInvite');
const { createCityWhatsappRepository } = require('../../services/cityWhatsappRepository');
const graph = require('../../services/metaGraphClient');
const { presentCity, removeProfileOnDelete } = require('./whatsappController');

function errorDeRuta(body) {
  const entregas = body?.entregas_por_horario;
  if (entregas !== undefined && entregas !== null
    && entregas !== true && entregas !== false && entregas !== 0 && entregas !== 1) {
    return 'entregas_por_horario debe ser verdadero o falso';
  }
  const prioridad = body?.prioridad_ruta;
  if (prioridad !== undefined && prioridad !== null && prioridad !== ''
    && prioridad !== 'hora' && prioridad !== 'distancia') {
    return 'La prioridad de la ruta debe ser hora o distancia';
  }
  return null;
}

function aplicarRuta(body) {
  const out = {};
  if (body?.entregas_por_horario !== undefined && body?.entregas_por_horario !== null) {
    out.entregas_por_horario = body.entregas_por_horario !== false && body.entregas_por_horario !== 0;
  }
  if (body?.prioridad_ruta === 'hora' || body?.prioridad_ruta === 'distancia') {
    out.prioridad_ruta = body.prioridad_ruta;
  }
  return out;
}

// Validar horario_por_dia: objeto con claves "0"-"6", valores { inicio, fin } (0-23, inicio < fin)
function validateHorarioPorDia(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object' || Array.isArray(value)) {
    return 'horario_por_dia debe ser un objeto';
  }
  const validKeys = ['0', '1', '2', '3', '4', '5', '6'];
  for (const key of Object.keys(value)) {
    if (!validKeys.includes(String(key))) {
      return `horario_por_dia: clave "${key}" inválida. Debe ser "0"-"6" (0=domingo, 6=sábado)`;
    }
    const slot = value[key];
    if (!slot || typeof slot !== 'object') {
      return `horario_por_dia["${key}"] debe ser un objeto con inicio y fin`;
    }
    const inicio = typeof slot.inicio === 'number' ? slot.inicio : parseInt(slot.inicio, 10);
    const fin = typeof slot.fin === 'number' ? slot.fin : parseInt(slot.fin, 10);
    if (!Number.isInteger(inicio) || !Number.isInteger(fin)) {
      return `horario_por_dia["${key}"]: inicio y fin deben ser números`;
    }
    if (inicio < 0 || inicio > 23 || fin < 0 || fin > 23) {
      return `horario_por_dia["${key}"]: inicio y fin deben estar entre 0 y 23`;
    }
    if (inicio >= fin) {
      return `horario_por_dia["${key}"]: inicio debe ser menor que fin`;
    }
  }
  return null;
}

const { Logger } = require('../../utils/logger');

const log = new Logger('Cities');
const whatsappRepo = createCityWhatsappRepository(CityWhatsappProfile);

class CityController {
  // Obtener todas las ciudades
  async getAllCities(req, res, next) {
    try {
      const { 
        departamento, 
        estado_inicial, 
        activos = 'true',
        search,
        page = 1,
        limit = 10
      } = req.query;
      
      let whereClause = {};
      
      // Filtrar por activos/inactivos
      if (activos === 'true') {
        whereClause.baja_logica = false;
      } else if (activos === 'false') {
        whereClause.baja_logica = true;
      }
      
      // Filtrar por departamento
      if (departamento) {
        whereClause.departamento = departamento;
      }
      
      // Filtrar por estado
      if (estado_inicial) {
        whereClause.estado_inicial = estado_inicial;
      }

      // Búsqueda por nombre o departamento
      if (search) {
        whereClause[Op.or] = [
          { nombre: { [Op.like]: `%${search}%` } },
          { departamento: { [Op.like]: `%${search}%` } },
          { manager: { [Op.like]: `%${search}%` } }
        ];
      }

      const offset = (page - 1) * limit;

      const { count, rows: cities } = await City.findAndCountAll({
        where: whereClause,
        order: [['created_at', 'DESC'], ['updated_at', 'DESC']],
        limit: parseInt(limit),
        offset: parseInt(offset)
      });
      const profiles = await whatsappRepo.findByCityIds(cities.map((city) => city.id));
      const profilesByCityId = new Map(profiles.map((profile) => [profile.city_id, profile]));
      const presentedCities = cities.map((city) => presentCity(city, profilesByCityId.get(city.id)));

      res.json({
        success: true,
        data: {
          cities: presentedCities,
          pagination: {
            total: count,
            page: parseInt(page),
            limit: parseInt(limit),
            totalPages: Math.ceil(count / limit)
          }
        }
      });
    } catch (error) {
      log.error('getAllCities falló', { message: error.message });
      next(error);
    }
  }

  // Obtener una ciudad por ID o nombre
  async getCityById(req, res, next) {
    try {
      const { id } = req.params;
      
      // Intentar convertir nombre a ID si es necesario
      const cityId = await mapCityNameToId(id);
      if (!cityId) {
        return res.status(404).json({
          success: false,
          message: `Ciudad "${id}" no encontrada`
        });
      }
      
      // Validar que la ciudad existe (puede ser que el ID sea válido pero la ciudad no exista)
      const city = await City.findByPk(cityId, {
        include: [
          {
            model: CityPointOfSale,
            as: 'puntos_venta',
            where: { baja_logica: false },
            required: false
          }
        ]
      });
      
      if (!city) {
        return res.status(404).json({
          success: false,
          message: `Ciudad "${id}" no encontrada`
        });
      }
      const profile = await whatsappRepo.findByCityId(city.id);

      res.json({
        success: true,
        data: { city: presentCity(city, profile) }
      });
    } catch (error) {
      log.error('getCityById falló', { message: error.message });
      next(error);
    }
  }

  // Obtener número de soporte al cliente por cityId o teléfono de cliente
  async getNumeroSoporteCliente(req, res, next) {
    try {
      const { cityId, telefono } = req.params;
      let city = null;

      if (cityId) {
        const resolvedCityId = await mapCityNameToId(cityId);
        if (!resolvedCityId) {
          return res.status(404).json({
            success: false,
            message: `Ciudad con ID ${cityId} no encontrada`
          });
        }

        city = await City.findByPk(resolvedCityId, {
          attributes: ['id', 'nombre', 'numero_soporte_cliente']
        });

        if (!city) {
          return res.status(404).json({
            success: false,
            message: `Ciudad con ID ${cityId} no encontrada`
          });
        }
      } else if (telefono) {
        const cliente = await Cliente.findOne({
          where: {
            telefono,
            isActive: true
          },
          include: [
            {
              model: City,
              as: 'ciudad',
              attributes: ['id', 'nombre', 'numero_soporte_cliente']
            }
          ]
        });

        if (!cliente) {
          return res.status(404).json({
            success: false,
            message: 'Cliente no encontrado con ese número de teléfono'
          });
        }

        if (!cliente.ciudad) {
          return res.status(404).json({
            success: false,
            message: 'No se encontró ciudad asociada al cliente'
          });
        }

        city = cliente.ciudad;
      } else {
        log.warn('getNumeroSoporteCliente rechazado', { status: 400, reason: "Debe proporcionar cityId o telefono" });
        return res.status(400).json({
          success: false,
          message: 'Debe proporcionar cityId o telefono'
        });
      }

      res.json({
        success: true,
        data: {
          ciudad_id: city.id,
          nombre: city.nombre,
          numero_soporte_cliente: city.numero_soporte_cliente
        }
      });
    } catch (error) {
      log.error('getNumeroSoporteCliente falló', { message: error.message });
      next(error);
    }
  }

  // Crear nueva ciudad
  async createCity(req, res, next) {
    try {
      const {
        nombre,
        departamento,
        direccion_operaciones,
        codigo_postal_operaciones,
        estado_inicial = 'activa',
        numero_zonas_entrega = 1,
        area_cobertura,
        tiempo_promedio_entrega,
        horario_atencion,
        manager,
        telefono,
        email_contacto,
        numero_soporte_cliente,
        notas_adicionales,
        max_pedidos_por_horario = 5,
        dias_trabajo = [0, 1, 2, 3, 4, 5, 6],
        horario_por_dia,
        entregas_por_horario = true,
        prioridad_ruta = 'hora',
      } = req.body;

      // Verificar si la ciudad ya existe
      const existingCity = await City.findByNameAndDepartment(nombre, departamento);

      if (existingCity) {
        log.warn('createCity rechazado', { status: 400, reason: "Ya existe una ciudad con ese nombre en ese departamento" });
        return res.status(400).json({
          success: false,
          message: 'Ya existe una ciudad con ese nombre en ese departamento'
        });
      }

      // Validar dias_trabajo si se proporciona
      if (dias_trabajo !== undefined && dias_trabajo !== null) {
        if (!Array.isArray(dias_trabajo) || dias_trabajo.length === 0) {
          log.warn('createCity rechazado', { status: 400, reason: "dias_trabajo debe ser un array con al menos un día" });
          return res.status(400).json({
            success: false,
            message: 'dias_trabajo debe ser un array con al menos un día'
          });
        }
        const validDays = [0, 1, 2, 3, 4, 5, 6];
        for (const day of dias_trabajo) {
          if (!validDays.includes(day)) {
            log.warn('createCity rechazado', { status: 400, reason: "dias_trabajo debe contener solo valores entre 0 y 6 (0=domingo, 6=sábado)" });
            return res.status(400).json({
              success: false,
              message: 'dias_trabajo debe contener solo valores entre 0 y 6 (0=domingo, 6=sábado)'
            });
          }
        }
      }

      // Validar max_pedidos_por_horario si se proporciona
      if (max_pedidos_por_horario !== undefined && max_pedidos_por_horario !== null) {
        if (typeof max_pedidos_por_horario !== 'number' || max_pedidos_por_horario < 1 || max_pedidos_por_horario > 100) {
          log.warn('createCity rechazado', { status: 400, reason: "max_pedidos_por_horario debe ser un número entre 1 y 100" });
          return res.status(400).json({
            success: false,
            message: 'max_pedidos_por_horario debe ser un número entre 1 y 100'
          });
        }
      }

      if (horario_por_dia !== undefined && horario_por_dia !== null) {
        const horarioError = validateHorarioPorDia(horario_por_dia);
        if (horarioError) {
          log.warn('createCity rechazado', { status: 400, reason: "rechazado" });
          return res.status(400).json({
            success: false,
            message: horarioError
          });
        }
        var horasEntregaData = { horario_por_dia };
      }

      const rutaError = errorDeRuta({ entregas_por_horario, prioridad_ruta });
      if (rutaError) {
        log.warn('createCity rechazado', { status: 400, reason: rutaError });
        return res.status(400).json({
          success: false,
          message: rutaError
        });
      }
      const ruta = aplicarRuta({ entregas_por_horario, prioridad_ruta });

      const { city, issued } = await sequelize.transaction(async (transaction) => {
        const createdCity = await City.create({
          nombre,
          departamento,
          direccion_operaciones,
          codigo_postal_operaciones,
          estado_inicial,
          numero_zonas_entrega,
          area_cobertura,
          tiempo_promedio_entrega,
          horario_atencion,
          manager,
          telefono,
          email_contacto,
          numero_soporte_cliente,
          notas_adicionales,
          max_pedidos_por_horario,
          dias_trabajo,
          entregas_por_horario: ruta.entregas_por_horario ?? true,
          prioridad_ruta: ruta.prioridad_ruta ?? 'hora',
          ...horasEntregaData
        }, { transaction });
        const createdProfile = await issueCityProfile({
          repo: whatsappRepo,
          cityId: createdCity.id,
          transaction
        });
        return { city: createdCity, issued: createdProfile };
      });

      log.info('createCity', { id: city.id });
      res.status(201).json({
        success: true,
        message: 'Ciudad creada exitosamente',
        data: {
          city: presentCity(city, issued.profile),
          whatsapp: {
            ...describeWhatsapp(issued.profile),
            inviteUrl: inviteUrlFor(req, issued.invite.token),
            expiresAt: issued.invite.expiresAt
          }
        }
      });
    } catch (error) {
      log.error('createCity falló', { message: error.message });
      if (error.status) {
        return res.status(error.status).json({
          success: false,
          message: error.message
        });
      }
      next(error);
    }
  }

  // Actualizar ciudad
  async updateCity(req, res, next) {
    try {
      const { id } = req.params;
      const updateData = req.body;

      // Intentar convertir nombre a ID si es necesario
      const cityId = await mapCityNameToId(id);
      if (!cityId) {
        log.warn('updateCity rechazado', { status: 404, reason: "rechazado" });
        return res.status(404).json({
          success: false,
          message: `Ciudad "${id}" no encontrada`
        });
      }

      const city = await City.findByPk(cityId);
      
      if (!city) {
        log.warn('updateCity rechazado', { status: 404, reason: "rechazado" });
        return res.status(404).json({
          success: false,
          message: `Ciudad "${id}" no encontrada`
        });
      }

      // Verificar si el nuevo nombre y departamento ya existen (si se están cambiando)
      if (updateData.nombre && updateData.departamento) {
        const existingCity = await City.findOne({
          where: { 
            nombre: updateData.nombre,
            departamento: updateData.departamento,
            id: { [Op.ne]: cityId }
          }
        });
        
        if (existingCity) {
          log.warn('updateCity rechazado', { status: 400, reason: "Ya existe una ciudad con ese nombre en ese departamento" });
          return res.status(400).json({
            success: false,
            message: 'Ya existe una ciudad con ese nombre en ese departamento'
          });
        }
      }

      // Validar dias_trabajo si se proporciona en la actualización
      if (updateData.dias_trabajo !== undefined && updateData.dias_trabajo !== null) {
        if (!Array.isArray(updateData.dias_trabajo) || updateData.dias_trabajo.length === 0) {
          log.warn('updateCity rechazado', { status: 400, reason: "dias_trabajo debe ser un array con al menos un día" });
          return res.status(400).json({
            success: false,
            message: 'dias_trabajo debe ser un array con al menos un día'
          });
        }
        const validDays = [0, 1, 2, 3, 4, 5, 6];
        for (const day of updateData.dias_trabajo) {
          if (!validDays.includes(day)) {
            log.warn('updateCity rechazado', { status: 400, reason: "dias_trabajo debe contener solo valores entre 0 y 6 (0=domingo, 6=sábado)" });
            return res.status(400).json({
              success: false,
              message: 'dias_trabajo debe contener solo valores entre 0 y 6 (0=domingo, 6=sábado)'
            });
          }
        }
      }

      // Validar max_pedidos_por_horario si se proporciona en la actualización
      if (updateData.max_pedidos_por_horario !== undefined && updateData.max_pedidos_por_horario !== null) {
        if (typeof updateData.max_pedidos_por_horario !== 'number' || updateData.max_pedidos_por_horario < 1 || updateData.max_pedidos_por_horario > 100) {
          log.warn('updateCity rechazado', { status: 400, reason: "max_pedidos_por_horario debe ser un número entre 1 y 100" });
          return res.status(400).json({
            success: false,
            message: 'max_pedidos_por_horario debe ser un número entre 1 y 100'
          });
        }
      }

      const rutaError = errorDeRuta(updateData);
      if (rutaError) {
        log.warn('updateCity rechazado', { status: 400, reason: rutaError });
        return res.status(400).json({
          success: false,
          message: rutaError
        });
      }
      Object.assign(updateData, aplicarRuta(updateData));

      if (updateData.horario_por_dia !== undefined) {
        if (updateData.horario_por_dia !== null) {
          const horarioError = validateHorarioPorDia(updateData.horario_por_dia);
          if (horarioError) {
            log.warn('updateCity rechazado', { status: 400, reason: "rechazado" });
            return res.status(400).json({
              success: false,
              message: horarioError
            });
          }
        }
        // null o objeto válido: se persiste tal cual
      }

      // Solo se cambian por PUT /cities/bot, que valida el número de contacto
      delete updateData.bot_activo;
      delete updateData.bot_numero_contacto;

      await city.update(updateData);

      log.info('updateCity', { id: id });
      res.json({
        success: true,
        message: 'Ciudad actualizada exitosamente',
        data: { city }
      });
    } catch (error) {
      log.error('updateCity falló', { message: error.message });
      next(error);
    }
  }

  // Eliminar ciudad (baja lógica)
  async deleteCity(req, res, next) {
    try {
      const { id } = req.params;

      // Intentar convertir nombre a ID si es necesario
      const cityId = await mapCityNameToId(id);
      if (!cityId) {
        log.warn('deleteCity rechazado', { status: 404, reason: "rechazado" });
        return res.status(404).json({
          success: false,
          message: `Ciudad "${id}" no encontrada`
        });
      }

      const city = await City.findByPk(cityId);
      
      if (!city) {
        log.warn('deleteCity rechazado', { status: 404, reason: "rechazado" });
        return res.status(404).json({
          success: false,
          message: `Ciudad "${id}" no encontrada`
        });
      }

      await city.softDelete();
      const profile = await whatsappRepo.findByCityId(city.id);
      await removeProfileOnDelete({
        profile,
        graph,
        destroy: () => whatsappRepo.destroyByCityId(city.id)
      });

      log.info('deleteCity', { id: id });
      res.json({
        success: true,
        message: 'Ciudad eliminada exitosamente'
      });
    } catch (error) {
      log.error('deleteCity falló', { message: error.message });
      next(error);
    }
  }

  // Restaurar ciudad
  async restoreCity(req, res, next) {
    try {
      const { id } = req.params;

      // Intentar convertir nombre a ID si es necesario
      const cityId = await mapCityNameToId(id);
      if (!cityId) {
        log.warn('restoreCity rechazado', { status: 404, reason: "rechazado" });
        return res.status(404).json({
          success: false,
          message: `Ciudad "${id}" no encontrada`
        });
      }

      const city = await City.findByPk(cityId);
      
      if (!city) {
        log.warn('restoreCity rechazado', { status: 404, reason: "rechazado" });
        return res.status(404).json({
          success: false,
          message: `Ciudad "${id}" no encontrada`
        });
      }

      await city.restore();
      let profile = await whatsappRepo.findByCityId(city.id);
      if (!profile) {
        ({ profile } = await issueCityProfile({
          repo: whatsappRepo,
          cityId: city.id
        }));
      }

      log.info('restoreCity', { id: id });
      res.json({
        success: true,
        message: 'Ciudad restaurada exitosamente',
        data: { city: presentCity(city, profile) }
      });
    } catch (error) {
      log.error('restoreCity falló', { message: error.message });
      next(error);
    }
  }

  // Activar ciudad
  async activateCity(req, res, next) {
    try {
      const { id } = req.params;

      // Intentar convertir nombre a ID si es necesario
      const cityId = await mapCityNameToId(id);
      if (!cityId) {
        log.warn('activateCity rechazado', { status: 404, reason: "rechazado" });
        return res.status(404).json({
          success: false,
          message: `Ciudad "${id}" no encontrada`
        });
      }

      const city = await City.findByPk(cityId);
      
      if (!city) {
        log.warn('activateCity rechazado', { status: 404, reason: "rechazado" });
        return res.status(404).json({
          success: false,
          message: `Ciudad "${id}" no encontrada`
        });
      }

      await city.activate();

      log.info('activateCity', { id: id });
      res.json({
        success: true,
        message: 'Ciudad activada exitosamente',
        data: { city }
      });
    } catch (error) {
      log.error('activateCity falló', { message: error.message });
      next(error);
    }
  }

  // Desactivar ciudad
  async deactivateCity(req, res, next) {
    try {
      const { id } = req.params;

      // Intentar convertir nombre a ID si es necesario
      const cityId = await mapCityNameToId(id);
      if (!cityId) {
        log.warn('deactivateCity rechazado', { status: 404, reason: "rechazado" });
        return res.status(404).json({
          success: false,
          message: `Ciudad "${id}" no encontrada`
        });
      }

      const city = await City.findByPk(cityId);
      
      if (!city) {
        log.warn('deactivateCity rechazado', { status: 404, reason: "rechazado" });
        return res.status(404).json({
          success: false,
          message: `Ciudad "${id}" no encontrada`
        });
      }

      await city.deactivate();

      log.info('deactivateCity', { id: id });
      res.json({
        success: true,
        message: 'Ciudad desactivada exitosamente',
        data: { city }
      });
    } catch (error) {
      log.error('deactivateCity falló', { message: error.message });
      next(error);
    }
  }

  // Obtener ciudades por departamento
  async getCitiesByDepartment(req, res, next) {
    try {
      const { departamento } = req.params;

      const cities = await City.findByDepartment(departamento);

      res.json({
        success: true,
        data: {
          cities,
          total: cities.length,
          departamento
        }
      });
    } catch (error) {
      log.error('getCitiesByDepartment falló', { message: error.message });
      next(error);
    }
  }

  // Obtener ciudades por estado
  async getCitiesByStatus(req, res, next) {
    try {
      const { estado } = req.params;

      const cities = await City.findByStatus(estado);

      res.json({
        success: true,
        data: {
          cities,
          total: cities.length,
          estado
        }
      });
    } catch (error) {
      log.error('getCitiesByStatus falló', { message: error.message });
      next(error);
    }
  }

  // Ciudades que pueden recibir pedidos por WhatsApp
  async getActiveCities(req, res, next) {
    try {
      const cities = await City.findAll({
        where: {
          baja_logica: false,
          estado_inicial: { [Op.in]: ['activa', 'en_construccion', 'mantenimiento'] }
        },
        order: [['nombre', 'ASC']]
      });

      res.json({
        success: true,
        data: {
          cities,
          total: cities.length
        }
      });
    } catch (error) {
      log.error('getActiveCities falló', { message: error.message });
      next(error);
    }
  }

  // Listar todos los puntos de venta en ciudades activas
  async getAllPointsOfSale(req, res, next) {
    try {
      // Obtener solo ciudades activas y no dadas de baja lógicamente
      const activeCities = await City.findAll({
        where: {
          baja_logica: false,
          estado_inicial: 'activa'
        }
      });

      if (!activeCities || activeCities.length === 0) {
        return res.json({
          success: true,
          data: {
            pointsOfSale: [],
            total: 0
          }
        });
      }

      const allPoints = [];

      for (const city of activeCities) {
        const puntos = await CityPointOfSale.findByCity(city.id);

        if (!puntos || puntos.length === 0) {
          continue;
        }

        for (const punto of puntos) {
          const puntoData = typeof punto.toJSON === 'function' ? punto.toJSON() : punto;

          // Si existe baja_logica en el modelo, evitar incluir los puntos dados de baja
          if (puntoData.baja_logica) {
            continue;
          }

          allPoints.push({
            ciudad: city.nombre,
            ...puntoData
          });
        }
      }

      res.json({
        success: true,
        data: {
          pointsOfSale: allPoints,
          total: allPoints.length
        }
      });
    } catch (error) {
      log.error('getAllPointsOfSale falló', { message: error.message });
      next(error);
    }
  }

  // Obtener departamentos disponibles
  async getDepartments(req, res, next) {
    try {
      const departments = await City.findAll({
        attributes: ['departamento'],
        where: { baja_logica: false },
        group: ['departamento'],
        order: [['departamento', 'ASC']]
      });

      const departmentList = departments.map(dept => dept.departamento);

      res.json({
        success: true,
        data: { departments: departmentList }
      });
    } catch (error) {
      log.error('getDepartments falló', { message: error.message });
      next(error);
    }
  }

  // Obtener estados disponibles
  async getStatuses(req, res, next) {
    try {
      const statuses = ['activa', 'inactiva', 'en_construccion', 'mantenimiento', 'suspendida'];

      res.json({
        success: true,
        data: { statuses }
      });
    } catch (error) {
      log.error('getStatuses falló', { message: error.message });
      next(error);
    }
  }

  // Estadísticas de ciudades
  async getCityStats(req, res, next) {
    try {
      const totalCities = await City.count({
        where: { baja_logica: false }
      });

      const activeCities = await City.count({
        where: { 
          baja_logica: false,
          estado_inicial: 'activa'
        }
      });

      const inactiveCities = await City.count({
        where: { 
          baja_logica: false,
          estado_inicial: { [Op.ne]: 'activa' }
        }
      });

      const totalZones = await City.sum('numero_zonas_entrega', {
        where: { baja_logica: false }
      });

      const avgDeliveryTime = await City.findOne({
        attributes: [
          [City.sequelize.fn('AVG', City.sequelize.col('tiempo_promedio_entrega')), 'avg_time']
        ],
        where: { 
          baja_logica: false,
          tiempo_promedio_entrega: { [Op.ne]: null }
        }
      });

      res.json({
        success: true,
        data: {
          totalCities,
          activeCities,
          inactiveCities,
          totalZones,
          averageDeliveryTime: avgDeliveryTime ? Math.round(avgDeliveryTime.dataValues.avg_time) : 0
        }
      });
    } catch (error) {
      log.error('getCityStats falló', { message: error.message });
      next(error);
    }
  }

  // Listar puntos de venta por ciudad
  async getPointsOfSale(req, res, next) {
    try {
      const { cityId } = req.params;

      const city = await City.findByPk(cityId);
      if (!city) {
        return res.status(404).json({
          success: false,
          message: 'Ciudad no encontrada'
        });
      }

      const puntos = await CityPointOfSale.findByCity(city.id);

      res.json({
        success: true,
        data: {
          pointsOfSale: puntos,
          total: puntos.length
        }
      });
    } catch (error) {
      log.error('getPointsOfSale falló', { message: error.message });
      next(error);
    }
  }

  // Crear punto de venta para una ciudad
  async createPointOfSale(req, res, next) {
    try {
      const { cityId } = req.params;
      const { nombre, direccion, telefono, encargado } = req.body;

      const city = await City.findByPk(cityId);
      if (!city) {
        log.warn('createPointOfSale rechazado', { status: 404, reason: "Ciudad no encontrada" });
        return res.status(404).json({
          success: false,
          message: 'Ciudad no encontrada'
        });
      }

      const punto = await CityPointOfSale.create({
        city_id: city.id,
        nombre,
        direccion,
        telefono,
        encargado
      });

      log.info('createPointOfSale', { id: punto.id });
      res.status(201).json({
        success: true,
        message: 'Punto de venta creado exitosamente',
        data: { pointOfSale: punto }
      });
    } catch (error) {
      log.error('createPointOfSale falló', { message: error.message });
      next(error);
    }
  }

  // Actualizar punto de venta
  async updatePointOfSale(req, res, next) {
    try {
      const { cityId, pointId } = req.params;
      const updateData = req.body;

      const city = await City.findByPk(cityId);
      if (!city) {
        log.warn('updatePointOfSale rechazado', { status: 404, reason: "Ciudad no encontrada" });
        return res.status(404).json({
          success: false,
          message: 'Ciudad no encontrada'
        });
      }

      const punto = await CityPointOfSale.findOne({
        where: {
          id: pointId,
          city_id: city.id
        }
      });

      if (!punto) {
        log.warn('updatePointOfSale rechazado', { status: 404, reason: "Punto de venta no encontrado" });
        return res.status(404).json({
          success: false,
          message: 'Punto de venta no encontrado'
        });
      }

      await punto.update(updateData);

      log.info('updatePointOfSale', {});
      res.json({
        success: true,
        message: 'Punto de venta actualizado exitosamente',
        data: { pointOfSale: punto }
      });
    } catch (error) {
      log.error('updatePointOfSale falló', { message: error.message });
      next(error);
    }
  }

  // Eliminar (baja lógica) punto de venta
  async deletePointOfSale(req, res, next) {
    try {
      const { cityId, pointId } = req.params;

      const city = await City.findByPk(cityId);
      if (!city) {
        log.warn('deletePointOfSale rechazado', { status: 404, reason: "Ciudad no encontrada" });
        return res.status(404).json({
          success: false,
          message: 'Ciudad no encontrada'
        });
      }

      const punto = await CityPointOfSale.findOne({
        where: {
          id: pointId,
          city_id: city.id
        }
      });

      if (!punto) {
        log.warn('deletePointOfSale rechazado', { status: 404, reason: "Punto de venta no encontrado" });
        return res.status(404).json({
          success: false,
          message: 'Punto de venta no encontrado'
        });
      }

      await punto.update({ baja_logica: true });

      log.info('deletePointOfSale', {});
      res.json({
        success: true,
        message: 'Punto de venta eliminado exitosamente'
      });
    } catch (error) {
      log.error('deletePointOfSale falló', { message: error.message });
      next(error);
    }
  }
}

module.exports = new CityController();
module.exports.errorDeRuta = errorDeRuta;
module.exports.aplicarRuta = aplicarRuta;