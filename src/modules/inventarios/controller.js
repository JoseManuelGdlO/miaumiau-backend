const { Inventario, Peso, CategoriaProducto, City, Proveedor } = require('../../models');
const { Op, col } = require('sequelize');
const { applyCityFilter } = require('../../utils/cityFilter');
const { mapCityNameToId } = require('../../utils/cityMapper');

const { Logger } = require('../../utils/logger');

const log = new Logger('Inventarios');

class InventarioController {
  // Obtener todos los inventarios
  async getAllInventarios(req, res, next) {
    try {
      const { 
        categoria,
        ciudad,
        proveedor,
        peso,
        activos,
        low_stock = 'false',
        search,
        min_price,
        max_price,
        departamento,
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
      
      // Filtrar por categoría
      if (categoria) {
        whereClause.fkid_categoria = categoria;
      }
      
      // Filtrar por ciudad (si viene en query params)
      if (ciudad) {
        // Convertir nombre de ciudad a ID si es necesario
        const ciudadIdFinal = await mapCityNameToId(ciudad);
        if (!ciudadIdFinal) {
          // Obtener lista de ciudades disponibles para el mensaje de error
          const todasLasCiudades = await City.findAll({
            where: { baja_logica: false },
            attributes: ['id', 'nombre']
          });
          const ciudadesDisponibles = todasLasCiudades.map(c => `${c.nombre} (ID: ${c.id})`).join(', ');
          
          log.warn('getAllInventarios rechazado', { status: 400, reason: "rechazado" });
          return res.status(400).json({
            success: false,
            message: `La ciudad especificada "${ciudad}" no existe o está inactiva. Ciudades disponibles: ${ciudadesDisponibles}`
          });
        }
        
        // Validar que la ciudad existe y está activa
        const ciudadExiste = await City.findByPk(ciudadIdFinal);
        if (!ciudadExiste || ciudadExiste.baja_logica) {
          const todasLasCiudades = await City.findAll({
            where: { baja_logica: false },
            attributes: ['id', 'nombre']
          });
          const ciudadesDisponibles = todasLasCiudades.map(c => `${c.nombre} (ID: ${c.id})`).join(', ');
          
          log.warn('getAllInventarios rechazado', { status: 400, reason: "rechazado" });
          return res.status(400).json({
            success: false,
            message: `La ciudad especificada "${ciudad}" no existe o está inactiva. Ciudades disponibles: ${ciudadesDisponibles}`
          });
        }
        
        whereClause.fkid_ciudad = ciudadIdFinal;
      }

      // Aplicar filtro de ciudad según el usuario autenticado
      // Si el usuario tiene ciudad asignada, solo puede ver inventario de su ciudad
      // Si no tiene ciudad asignada, puede ver todo el inventario
      applyCityFilter(req, whereClause, 'fkid_ciudad');
      
      // Filtrar por proveedor
      if (proveedor) {
        whereClause.fkid_proveedor = proveedor;
      }
      
      // Filtrar por peso
      if (peso) {
        whereClause.fkid_peso = peso;
      }

      // Filtrar por stock bajo
      if (low_stock === 'true') {
        whereClause[Op.and] = [
          { stock_inicial: { [Op.lte]: col('stock_minimo') } }
        ];
      }

      // Filtrar por rango de precios
      if (min_price && max_price) {
        whereClause.precio_venta = {
          [Op.between]: [parseFloat(min_price), parseFloat(max_price)]
        };
      }

      // Búsqueda por nombre, SKU o descripción
      if (search) {
        whereClause[Op.or] = [
          { nombre: { [Op.like]: `%${search}%` } },
          { sku: { [Op.like]: `%${search}%` } },
          { descripcion: { [Op.like]: `%${search}%` } }
        ];
      }

      const pageNum = Math.max(1, parseInt(page, 10) || 1);
      const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 10));
      const offset = (pageNum - 1) * limitNum;

      const { count, rows: inventarios } = await Inventario.findAndCountAll({
        where: whereClause,
        distinct: true,
        include: [
          {
            model: Peso,
            as: 'peso',
            attributes: ['id', 'cantidad', 'unidad_medida']
          },
          {
            model: CategoriaProducto,
            as: 'categoria',
            attributes: ['id', 'nombre', 'descripcion']
          },
          {
            model: City,
            as: 'ciudad',
            attributes: ['id', 'nombre', 'departamento'],
            ...(departamento ? { where: { departamento: String(departamento).trim() }, required: true } : {}),
          },
          {
            model: Proveedor,
            as: 'proveedor',
            attributes: ['id', 'nombre', 'correo', 'telefono']
          }
        ],
        order: [['created_at', 'DESC'], ['updated_at', 'DESC']],
        limit: limitNum,
        offset,
      });

      const totalItems = typeof count === 'number' ? count : count.length;
      res.json({
        success: true,
        data: {
          inventarios,
          pagination: {
            total: totalItems,
            totalItems,
            page: pageNum,
            currentPage: pageNum,
            limit: limitNum,
            itemsPerPage: limitNum,
            totalPages: Math.max(1, Math.ceil(totalItems / limitNum)),
          }
        }
      });
    } catch (error) {
      log.error('getAllInventarios falló', { message: error.message });
      next(error);
    }
  }

  // Obtener un inventario por ID
  async getInventarioById(req, res, next) {
    try {
      const { id } = req.params;
      
      const inventario = await Inventario.findByPk(id, {
        include: [
          {
            model: Peso,
            as: 'peso',
            attributes: ['id', 'cantidad', 'unidad_medida']
          },
          {
            model: CategoriaProducto,
            as: 'categoria',
            attributes: ['id', 'nombre', 'descripcion']
          },
          {
            model: City,
            as: 'ciudad',
            attributes: ['id', 'nombre', 'departamento']
          },
          {
            model: Proveedor,
            as: 'proveedor',
            attributes: ['id', 'nombre', 'correo', 'telefono']
          }
        ]
      });
      
      if (!inventario) {
        return res.status(404).json({
          success: false,
          message: 'Inventario no encontrado'
        });
      }

      // Verificar que el usuario tenga acceso a este inventario
      const userCityId = req.user?.ciudad_id || req.user?.ciudad?.id;
      if (userCityId !== null && inventario.fkid_ciudad !== userCityId) {
        // El usuario no debe ver inventarios de otras ciudades: se responde como no encontrado
        return res.status(404).json({
          success: false,
          message: 'No tienes permiso para ver este inventario'
        });
      }

      res.json({
        success: true,
        data: { inventario }
      });
    } catch (error) {
      log.error('getInventarioById falló', { message: error.message });
      next(error);
    }
  }

  // Crear nuevo inventario
  async createInventario(req, res, next) {
    try {
      const {
        nombre,
        sku,
        fkid_peso,
        fkid_categoria,
        fkid_ciudad,
        descripcion,
        stock_inicial = 0,
        stock_minimo = 0,
        stock_maximo = 1000,
        costo_unitario,
        precio_venta,
        precio_distribuidor,
        umbral_mayoreo,
        descuento_proveedor_pct,
        fkid_proveedor,
        compra_minima,
        envio_bajo_minimo
      } = req.body;

      // Verificar si el SKU ya existe
      const existingInventario = await Inventario.findBySKU(sku);

      if (existingInventario) {
        log.warn('createInventario rechazado', { status: 400, reason: "Ya existe un inventario con ese SKU" });
        return res.status(400).json({
          success: false,
          message: 'Ya existe un inventario con ese SKU'
        });
      }

      // Verificar que las relaciones existan
      const peso = await Peso.findByPk(fkid_peso);
      if (!peso) {
        log.warn('createInventario rechazado', { status: 400, reason: "El peso especificado no existe" });
        return res.status(400).json({
          success: false,
          message: 'El peso especificado no existe'
        });
      }

      const categoria = await CategoriaProducto.findByPk(fkid_categoria);
      if (!categoria) {
        log.warn('createInventario rechazado', { status: 400, reason: "La categoría especificada no existe" });
        return res.status(400).json({
          success: false,
          message: 'La categoría especificada no existe'
        });
      }

      const ciudad = await City.findByPk(fkid_ciudad);
      if (!ciudad) {
        log.warn('createInventario rechazado', { status: 400, reason: "La ciudad especificada no existe" });
        return res.status(400).json({
          success: false,
          message: 'La ciudad especificada no existe'
        });
      }

      const proveedor = await Proveedor.findByPk(fkid_proveedor);
      if (!proveedor) {
        log.warn('createInventario rechazado', { status: 400, reason: "El proveedor especificado no existe" });
        return res.status(400).json({
          success: false,
          message: 'El proveedor especificado no existe'
        });
      }

      const createData = {
        nombre,
        sku,
        fkid_peso,
        fkid_categoria,
        fkid_ciudad,
        descripcion,
        stock_inicial,
        stock_minimo,
        stock_maximo,
        costo_unitario,
        precio_venta,
        precio_distribuidor: precio_distribuidor === undefined || precio_distribuidor === '' ? null : precio_distribuidor,
        umbral_mayoreo: umbral_mayoreo === undefined || umbral_mayoreo === '' ? null : umbral_mayoreo,
        descuento_proveedor_pct: descuento_proveedor_pct === undefined || descuento_proveedor_pct === '' ? null : descuento_proveedor_pct,
        fkid_proveedor
      };

      if (compra_minima !== undefined && compra_minima !== null && compra_minima !== '') {
        createData.compra_minima = parseInt(compra_minima, 10);
        createData.envio_bajo_minimo = envio_bajo_minimo === undefined || envio_bajo_minimo === null || envio_bajo_minimo === ''
          ? null
          : Number(envio_bajo_minimo);
      } else {
        createData.compra_minima = null;
        createData.envio_bajo_minimo = null;
      }

      const inventario = await Inventario.create(createData);

      // Obtener el inventario creado con sus relaciones
      const inventarioCompleto = await Inventario.findByPk(inventario.id, {
        include: [
          {
            model: Peso,
            as: 'peso',
            attributes: ['id', 'cantidad', 'unidad_medida']
          },
          {
            model: CategoriaProducto,
            as: 'categoria',
            attributes: ['id', 'nombre', 'descripcion']
          },
          {
            model: City,
            as: 'ciudad',
            attributes: ['id', 'nombre', 'departamento']
          },
          {
            model: Proveedor,
            as: 'proveedor',
            attributes: ['id', 'nombre', 'correo', 'telefono']
          }
        ]
      });

      log.info('createInventario', { id: inventario.id });
      res.status(201).json({
        success: true,
        message: 'Inventario creado exitosamente',
        data: { inventario: inventarioCompleto }
      });
    } catch (error) {
      log.error('createInventario falló', { message: error.message });
      next(error);
    }
  }

  // Actualizar inventario
  async updateInventario(req, res, next) {
    try {
      const { id } = req.params;
      const updateData = req.body;

      const inventario = await Inventario.findByPk(id);
      
      if (!inventario) {
        log.warn('updateInventario rechazado', { status: 404, reason: "Inventario no encontrado" });
        return res.status(404).json({
          success: false,
          message: 'Inventario no encontrado'
        });
      }

      // Verificar si el nuevo SKU ya existe (si se está cambiando)
      if (updateData.sku && updateData.sku !== inventario.sku) {
        const existingInventario = await Inventario.findOne({
          where: { 
            sku: updateData.sku,
            id: { [Op.ne]: id }
          }
        });
        
        if (existingInventario) {
          log.warn('updateInventario rechazado', { status: 400, reason: "Ya existe un inventario con ese SKU" });
          return res.status(400).json({
            success: false,
            message: 'Ya existe un inventario con ese SKU'
          });
        }
      }

      // Verificar que las relaciones existan si se están actualizando
      if (updateData.fkid_peso) {
        const peso = await Peso.findByPk(updateData.fkid_peso);
        if (!peso) {
          log.warn('updateInventario rechazado', { status: 400, reason: "El peso especificado no existe" });
          return res.status(400).json({
            success: false,
            message: 'El peso especificado no existe'
          });
        }
      }

      if (updateData.fkid_categoria) {
        const categoria = await CategoriaProducto.findByPk(updateData.fkid_categoria);
        if (!categoria) {
          log.warn('updateInventario rechazado', { status: 400, reason: "La categoría especificada no existe" });
          return res.status(400).json({
            success: false,
            message: 'La categoría especificada no existe'
          });
        }
      }

      if (updateData.fkid_ciudad) {
        const ciudad = await City.findByPk(updateData.fkid_ciudad);
        if (!ciudad) {
          log.warn('updateInventario rechazado', { status: 400, reason: "La ciudad especificada no existe" });
          return res.status(400).json({
            success: false,
            message: 'La ciudad especificada no existe'
          });
        }
      }

      if (updateData.fkid_proveedor) {
        const proveedor = await Proveedor.findByPk(updateData.fkid_proveedor);
        if (!proveedor) {
          log.warn('updateInventario rechazado', { status: 400, reason: "El proveedor especificado no existe" });
          return res.status(400).json({
            success: false,
            message: 'El proveedor especificado no existe'
          });
        }
      }

      ['precio_distribuidor', 'umbral_mayoreo', 'descuento_proveedor_pct', 'compra_minima', 'envio_bajo_minimo'].forEach((key) => {
        if (Object.prototype.hasOwnProperty.call(updateData, key) && updateData[key] === '') {
          updateData[key] = null;
        }
      });
      if (Object.prototype.hasOwnProperty.call(updateData, 'compra_minima') && updateData.compra_minima == null) {
        updateData.envio_bajo_minimo = null;
      }

      await inventario.update(updateData);

      // Obtener el inventario actualizado con sus relaciones
      const inventarioActualizado = await Inventario.findByPk(id, {
        include: [
          {
            model: Peso,
            as: 'peso',
            attributes: ['id', 'cantidad', 'unidad_medida']
          },
          {
            model: CategoriaProducto,
            as: 'categoria',
            attributes: ['id', 'nombre', 'descripcion']
          },
          {
            model: City,
            as: 'ciudad',
            attributes: ['id', 'nombre', 'departamento']
          },
          {
            model: Proveedor,
            as: 'proveedor',
            attributes: ['id', 'nombre', 'correo', 'telefono']
          }
        ]
      });

      log.info('updateInventario', { id: id });
      res.json({
        success: true,
        message: 'Inventario actualizado exitosamente',
        data: { inventario: inventarioActualizado }
      });
    } catch (error) {
      log.error('updateInventario falló', { message: error.message });
      next(error);
    }
  }

  // Eliminar inventario (baja lógica)
  async deleteInventario(req, res, next) {
    try {
      const { id } = req.params;

      const inventario = await Inventario.findByPk(id);
      
      if (!inventario) {
        log.warn('deleteInventario rechazado', { status: 404, reason: "Inventario no encontrado" });
        return res.status(404).json({
          success: false,
          message: 'Inventario no encontrado'
        });
      }

      await inventario.softDelete();

      log.info('deleteInventario', { id: id });
      res.json({
        success: true,
        message: 'Inventario eliminado exitosamente'
      });
    } catch (error) {
      log.error('deleteInventario falló', { message: error.message });
      next(error);
    }
  }

  // Restaurar inventario
  async restoreInventario(req, res, next) {
    try {
      const { id } = req.params;

      const inventario = await Inventario.findByPk(id);
      
      if (!inventario) {
        log.warn('restoreInventario rechazado', { status: 404, reason: "Inventario no encontrado" });
        return res.status(404).json({
          success: false,
          message: 'Inventario no encontrado'
        });
      }

      await inventario.restore();

      log.info('restoreInventario', { id: id });
      res.json({
        success: true,
        message: 'Inventario restaurado exitosamente',
        data: { inventario }
      });
    } catch (error) {
      log.error('restoreInventario falló', { message: error.message });
      next(error);
    }
  }

  // Actualizar stock
  async updateStock(req, res, next) {
    try {
      const { id } = req.params;
      const { stock_inicial } = req.body;

      const inventario = await Inventario.findByPk(id);
      
      if (!inventario) {
        log.warn('updateStock rechazado', { status: 404, reason: "Inventario no encontrado" });
        return res.status(404).json({
          success: false,
          message: 'Inventario no encontrado'
        });
      }

      await inventario.updateStock(stock_inicial);

      log.info('updateStock', { id: id });
      res.json({
        success: true,
        message: 'Stock actualizado exitosamente',
        data: { inventario }
      });
    } catch (error) {
      log.error('updateStock falló', { message: error.message });
      next(error);
    }
  }

  // Subir imagen de producto
  async uploadInventarioImage(req, res, next) {
    try {
      const { id } = req.params;
      if (!req.file || !req.file.filename) {
        log.warn('uploadInventarioImage rechazado', { status: 400, reason: "No se recibió ninguna imagen. Envía el archivo en el campo " });
        return res.status(400).json({
          success: false,
          message: 'No se recibió ninguna imagen. Envía el archivo en el campo "imagen".'
        });
      }

      const inventario = await Inventario.findByPk(id);
      if (!inventario) {
        log.warn('uploadInventarioImage rechazado', { status: 404, reason: "Inventario no encontrado" });
        return res.status(404).json({
          success: false,
          message: 'Inventario no encontrado'
        });
      }

      const baseUrl = (process.env.IMAGE_BASE_URL || process.env.BASE_URL || process.env.PUBLIC_URL || '').replace(/\/$/, '');
      const imagenUrl = baseUrl ? `${baseUrl}/uploads/productos/${req.file.filename}` : `/uploads/productos/${req.file.filename}`;

      await inventario.update(
        { imagen_url: imagenUrl },
        { fields: ['imagen_url'], validate: false }
      );

      const inventarioActualizado = await Inventario.findByPk(id, {
        include: [
          { model: Peso, as: 'peso', attributes: ['id', 'cantidad', 'unidad_medida'] },
          { model: CategoriaProducto, as: 'categoria', attributes: ['id', 'nombre', 'descripcion'] },
          { model: City, as: 'ciudad', attributes: ['id', 'nombre', 'departamento'] },
          { model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre', 'correo', 'telefono'] }
        ]
      });

      log.info('uploadInventarioImage', { id: id });
      res.json({
        success: true,
        message: 'Imagen subida correctamente',
        data: { inventario: inventarioActualizado }
      });
    } catch (error) {
      log.error('uploadInventarioImage falló', { message: error.message });
      next(error);
    }
  }

  // Obtener inventarios por categoría
  async getInventariosByCategory(req, res, next) {
    try {
      const { categoriaId } = req.params;

      const whereClause = {
        fkid_categoria: categoriaId,
        baja_logica: false
      };

      // Aplicar filtro de ciudad según el usuario autenticado
      applyCityFilter(req, whereClause, 'fkid_ciudad');

      const inventarios = await Inventario.findAll({
        where: whereClause,
        include: [
          {
            model: City,
            as: 'ciudad',
            attributes: ['id', 'nombre', 'departamento']
          }
        ],
        order: [['nombre', 'ASC']]
      });

      res.json({
        success: true,
        data: {
          inventarios,
          total: inventarios.length,
          categoriaId
        }
      });
    } catch (error) {
      log.error('getInventariosByCategory falló', { message: error.message });
      next(error);
    }
  }

  // Obtener inventarios por ciudad
  async getInventariosByCity(req, res, next) {
    try {
      const { ciudadId } = req.params;

      // Convertir nombre de ciudad a ID si es necesario
      const ciudadIdFinal = await mapCityNameToId(ciudadId);
      if (!ciudadIdFinal) {
        return res.status(404).json({
          success: false,
          message: `Ciudad "${ciudadId}" no encontrada`
        });
      }
      
      // Validar que la ciudad existe
      const ciudadExiste = await City.findByPk(ciudadIdFinal);
      if (!ciudadExiste) {
        return res.status(404).json({
          success: false,
          message: `Ciudad "${ciudadId}" no encontrada`
        });
      }

      // Verificar que el usuario tenga acceso a esta ciudad
      const userCityId = req.user?.ciudad_id || req.user?.ciudad?.id;
      if (userCityId !== null && ciudadIdFinal !== userCityId) {
        // Si la ciudad no está dentro del alcance del usuario, se trata como no encontrada
        return res.status(404).json({
          success: false,
          message: 'No tienes permiso para ver inventario de esta ciudad'
        });
      }

      const inventarios = await Inventario.findByCity(ciudadIdFinal);

      res.json({
        success: true,
        data: {
          inventarios,
          total: inventarios.length,
          ciudadId: ciudadIdFinal,
          ciudadNombre: ciudadExiste.nombre,
          inputOriginal: ciudadId
        }
      });
    } catch (error) {
      log.error('getInventariosByCity falló', { message: error.message });
      next(error);
    }
  }

  // Obtener inventarios por proveedor
  async getInventariosByProvider(req, res, next) {
    try {
      const { proveedorId } = req.params;

      const whereClause = {
        fkid_proveedor: proveedorId,
        baja_logica: false
      };

      // Aplicar filtro de ciudad según el usuario autenticado
      applyCityFilter(req, whereClause, 'fkid_ciudad');

      const inventarios = await Inventario.findAll({
        where: whereClause,
        include: [
          {
            model: City,
            as: 'ciudad',
            attributes: ['id', 'nombre', 'departamento']
          }
        ],
        order: [['nombre', 'ASC']]
      });

      res.json({
        success: true,
        data: {
          inventarios,
          total: inventarios.length,
          proveedorId
        }
      });
    } catch (error) {
      log.error('getInventariosByProvider falló', { message: error.message });
      next(error);
    }
  }

  // Obtener inventarios con stock bajo
  async getLowStockInventarios(req, res, next) {
    try {
      const whereClause = {
        baja_logica: false,
        stock_inicial: {
          [Op.lte]: Op.col('stock_minimo')
        }
      };

      // Aplicar filtro de ciudad según el usuario autenticado
      applyCityFilter(req, whereClause, 'fkid_ciudad');

      const inventarios = await Inventario.findAll({
        where: whereClause,
        include: [
          {
            model: City,
            as: 'ciudad',
            attributes: ['id', 'nombre', 'departamento']
          }
        ],
        order: [['stock_inicial', 'ASC']]
      });

      res.json({
        success: true,
        data: {
          inventarios,
          total: inventarios.length
        }
      });
    } catch (error) {
      log.error('getLowStockInventarios falló', { message: error.message });
      next(error);
    }
  }

  // Buscar inventarios
  async searchInventarios(req, res, next) {
    try {
      const { search } = req.query;

      if (!search) {
        log.warn('searchInventarios rechazado', { status: 400, reason: "Se requiere el parámetro de búsqueda" });
        return res.status(400).json({
          success: false,
          message: 'Se requiere el parámetro de búsqueda'
        });
      }

      const whereClause = {
        baja_logica: false,
        [Op.or]: [
          { nombre: { [Op.like]: `%${search}%` } },
          { sku: { [Op.like]: `%${search}%` } },
          { descripcion: { [Op.like]: `%${search}%` } }
        ]
      };

      // Aplicar filtro de ciudad según el usuario autenticado
      applyCityFilter(req, whereClause, 'fkid_ciudad');

      const inventarios = await Inventario.findAll({
        where: whereClause,
        include: [
          {
            model: City,
            as: 'ciudad',
            attributes: ['id', 'nombre', 'departamento']
          }
        ],
        order: [['nombre', 'ASC']]
      });

      res.json({
        success: true,
        data: {
          inventarios,
          total: inventarios.length,
          searchTerm: search
        }
      });
    } catch (error) {
      log.error('searchInventarios falló', { message: error.message });
      next(error);
    }
  }

  // Estadísticas de inventario
  async getInventarioStats(req, res, next) {
    try {
      const baseWhere = { baja_logica: false };
      
      // Aplicar filtro de ciudad según el usuario autenticado
      applyCityFilter(req, baseWhere, 'fkid_ciudad');

      const totalInventarios = await Inventario.count({
        where: baseWhere
      });

      const inventariosActivos = await Inventario.count({
        where: baseWhere
      });

      const inventariosInactivos = await Inventario.count({
        where: { ...baseWhere, baja_logica: true }
      });

      const inventariosStockBajo = await Inventario.count({
        where: { 
          ...baseWhere,
          stock_inicial: {
            [Op.lte]: col('stock_minimo')
          }
        }
      });

      const totalStock = await Inventario.sum('stock_inicial', {
        where: baseWhere
      });

      const valorTotalInventario = await Inventario.findAll({
        attributes: [
          [Inventario.sequelize.fn('SUM', Inventario.sequelize.literal('stock_inicial * costo_unitario')), 'total_value']
        ],
        where: baseWhere
      });

      const precioPromedio = await Inventario.findOne({
        attributes: [
          [Inventario.sequelize.fn('AVG', Inventario.sequelize.col('precio_venta')), 'avg_price']
        ],
        where: baseWhere
      });

      res.json({
        success: true,
        data: {
          totalInventarios,
          inventariosActivos,
          inventariosInactivos,
          inventariosStockBajo,
          totalStock,
          valorTotalInventario: valorTotalInventario[0]?.dataValues?.total_value || 0,
          precioPromedio: precioPromedio ? Math.round(precioPromedio.dataValues.avg_price * 100) / 100 : 0
        }
      });
    } catch (error) {
      log.error('getInventarioStats falló', { message: error.message });
      next(error);
    }
  }
}

module.exports = new InventarioController();
