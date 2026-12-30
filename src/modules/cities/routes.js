const express = require('express');
const router = express.Router();
const cityController = require('./controller');
const whatsappController = require('./whatsappController');
const botCiudad = require('../n8n/botCiudad');
const { authenticateToken } = require('../../middleware/auth');
const { requireSuperAdminOrPermission } = require('../../middleware/permissions');
const { body, param, query } = require('express-validator');
const { handleValidationErrors } = require('../../utils/validation');

// Validaciones
const validateCity = [
  body('nombre')
    .isLength({ min: 2, max: 100 })
    .withMessage('El nombre debe tener entre 2 y 100 caracteres')
    .matches(/^[a-zA-ZáéíóúÁÉÍÓÚñÑ\s]+$/)
    .withMessage('El nombre solo puede contener letras y espacios'),
  
  body('departamento')
    .isLength({ min: 2, max: 100 })
    .withMessage('El departamento debe tener entre 2 y 100 caracteres')
    .matches(/^[a-zA-ZáéíóúÁÉÍÓÚñÑ\s]+$/)
    .withMessage('El departamento solo puede contener letras y espacios'),
  
  body('direccion_operaciones')
    .isLength({ min: 10, max: 500 })
    .withMessage('La dirección debe tener entre 10 y 500 caracteres'),

  body('codigo_postal_operaciones')
    .matches(/^\d{5}$/)
    .withMessage('El código postal de operaciones debe tener 5 dígitos'),
  
  body('estado_inicial')
    .optional()
    .isIn(['activa', 'inactiva', 'en_construccion', 'mantenimiento', 'suspendida'])
    .withMessage('El estado debe ser uno de: activa, inactiva, en_construccion, mantenimiento, suspendida'),
  
  body('numero_zonas_entrega')
    .optional()
    .isInt({ min: 1, max: 50 })
    .withMessage('El número de zonas debe ser entre 1 y 50'),
  
  body('area_cobertura')
    .optional()
    .isFloat({ min: 0 })
    .withMessage('El área de cobertura debe ser un número positivo'),
  
  body('tiempo_promedio_entrega')
    .optional()
    .isInt({ min: 1, max: 1440 })
    .withMessage('El tiempo promedio debe ser entre 1 y 1440 minutos'),
  
  body('horario_atencion')
    .optional()
    .isLength({ max: 100 })
    .withMessage('El horario no puede exceder 100 caracteres'),
  
  body('manager')
    .optional()
    .isLength({ max: 100 })
    .withMessage('El nombre del manager no puede exceder 100 caracteres'),
  
  body('telefono')
    .optional()
    .matches(/^[\+]?[0-9\s\-\(\)]+$/)
    .withMessage('El teléfono debe tener un formato válido'),
  
  body('email_contacto')
    .optional()
    .isEmail()
    .withMessage('Debe ser un email válido')
    .normalizeEmail(),
  
  body('numero_soporte_cliente')
    .optional({ nullable: true })
    .isLength({ min: 10, max: 20 })
    .withMessage('El número de soporte debe tener un formato válido'),
  
  body('notas_adicionales')
    .optional()
    .isLength({ max: 1000 })
    .withMessage('Las notas no pueden exceder 1000 caracteres'),

  body('entregas_por_horario')
    .optional({ nullable: true })
    .custom((value) => value === true || value === false || value === 0 || value === 1)
    .withMessage('entregas_por_horario debe ser verdadero o falso'),

  body('prioridad_ruta')
    .optional()
    .isIn(['hora', 'distancia'])
    .withMessage('La prioridad de la ruta debe ser hora o distancia'),
  
  handleValidationErrors
];

const validateId = [
  param('id')
    .custom((value) => {
      // Aceptar números enteros positivos o strings (nombres de ciudad)
      if (typeof value === 'string') {
        // Si es string, intentar parsear como número primero
        const numValue = parseInt(value, 10);
        if (!isNaN(numValue) && numValue >= 1) {
          return true; // Es un número válido como string
        }
        // Si no es número, debe ser un nombre de ciudad (no vacío)
        return value.trim().length > 0;
      }
      // Si es número, debe ser entero positivo
      return Number.isInteger(value) && value >= 1;
    })
    .withMessage('El ID debe ser un número entero positivo o el nombre de una ciudad'),
  
  handleValidationErrors
];

const validateDepartment = [
  param('departamento')
    .isLength({ min: 2, max: 100 })
    .withMessage('El departamento debe tener entre 2 y 100 caracteres'),
  
  handleValidationErrors
];

const validateStatus = [
  param('estado')
    .isIn(['activa', 'inactiva', 'en_construccion', 'mantenimiento', 'suspendida'])
    .withMessage('El estado debe ser uno de: activa, inactiva, en_construccion, mantenimiento, suspendida'),
  
  handleValidationErrors
];

const validatePointOfSale = [
  body('nombre')
    .isLength({ min: 2, max: 150 })
    .withMessage('El nombre del punto de venta debe tener entre 2 y 150 caracteres'),

  body('direccion')
    .isLength({ min: 5, max: 1000 })
    .withMessage('La dirección debe tener entre 5 y 1000 caracteres'),

  body('telefono')
    .optional()
    .matches(/^[\+]?[0-9\s\-\(\)]+$/)
    .withMessage('El teléfono debe tener un formato válido'),

  body('encargado')
    .optional()
    .isLength({ max: 100 })
    .withMessage('El nombre del encargado no puede exceder 100 caracteres'),

  handleValidationErrors
];

const validateCityIdParam = [
  param('cityId')
    .isInt({ min: 1 })
    .withMessage('cityId debe ser un número entero positivo'),
  handleValidationErrors
];

const validatePointIdParam = [
  param('pointId')
    .isInt({ min: 1 })
    .withMessage('pointId debe ser un número entero positivo'),
  handleValidationErrors
];

const validateQuery = [
  query('departamento')
    .optional()
    .isLength({ min: 2, max: 100 })
    .withMessage('El departamento debe tener entre 2 y 100 caracteres'),
  
  query('estado_inicial')
    .optional()
    .isIn(['activa', 'inactiva', 'en_construccion', 'mantenimiento', 'suspendida'])
    .withMessage('El estado debe ser uno de: activa, inactiva, en_construccion, mantenimiento, suspendida'),
  
  query('activos')
    .optional()
    .isIn(['true', 'false'])
    .withMessage('El parámetro activos debe ser true o false'),
  
  query('search')
    .optional()
    .isLength({ min: 2, max: 100 })
    .withMessage('La búsqueda debe tener entre 2 y 100 caracteres'),
  
  query('page')
    .optional()
    .isInt({ min: 1 })
    .withMessage('La página debe ser un número entero positivo'),
  
  query('limit')
    .optional()
    .isInt({ min: 1, max: 100 })
    .withMessage('El límite debe ser entre 1 y 100'),
  
  handleValidationErrors
];

// Rutas públicas (solo para obtener información)
router.get('/departments', cityController.getDepartments);
router.get('/statuses', cityController.getStatuses);
router.get('/stats', cityController.getCityStats);
router.get('/active', cityController.getActiveCities); // activa, en construcción y mantenimiento

// Rutas protegidas - Solo administradores y moderadores pueden gestionar ciudades
router.get('/', 
  authenticateToken, 
  requireSuperAdminOrPermission('ver_ciudades'), 
  validateQuery, 
  cityController.getAllCities
);

router.get('/bot',
  authenticateToken,
  requireSuperAdminOrPermission('ver_ciudades'),
  botCiudad.obtenerConfig
);

router.put('/bot',
  authenticateToken,
  requireSuperAdminOrPermission('editar_ciudades'),
  botCiudad.guardarConfig
);

router.get('/points-of-sale',
  authenticateToken,
  requireSuperAdminOrPermission('ver_ciudades'),
  cityController.getAllPointsOfSale
);

router.get('/telefono/:telefono/numero-soporte-cliente',
  authenticateToken,
  requireSuperAdminOrPermission('ver_ciudades'),
  cityController.getNumeroSoporteCliente
);

router.get('/:cityId/numero-soporte-cliente',
  authenticateToken,
  requireSuperAdminOrPermission('ver_ciudades'),
  validateCityIdParam,
  cityController.getNumeroSoporteCliente
);

router.get('/:id/whatsapp',
  authenticateToken,
  requireSuperAdminOrPermission('editar_ciudades'),
  whatsappController.show
);

router.post('/:id/whatsapp/invite',
  authenticateToken,
  requireSuperAdminOrPermission('editar_ciudades'),
  whatsappController.regenerate
);

router.post('/:id/whatsapp/disconnect',
  authenticateToken,
  requireSuperAdminOrPermission('editar_ciudades'),
  whatsappController.disconnect
);

router.get('/:id', 
  authenticateToken, 
  requireSuperAdminOrPermission('ver_ciudades'), 
  validateId, 
  cityController.getCityById
);

router.post('/', 
  authenticateToken, 
  requireSuperAdminOrPermission('ver_ciudades'), 
  validateCity, 
  cityController.createCity
);

router.put('/:id', 
  authenticateToken, 
  requireSuperAdminOrPermission('ver_ciudades'), 
  validateId, 
  validateCity, 
  cityController.updateCity
);

router.delete('/:id', 
  authenticateToken, 
  requireSuperAdminOrPermission('ver_ciudades'), 
  validateId, 
  cityController.deleteCity
);

router.patch('/:id/restore', 
  authenticateToken, 
  requireSuperAdminOrPermission('ver_ciudades'), 
  validateId, 
  cityController.restoreCity
);

router.patch('/:id/activate', 
  authenticateToken, 
  requireSuperAdminOrPermission('ver_ciudades'), 
  validateId, 
  cityController.activateCity
);

router.patch('/:id/deactivate', 
  authenticateToken, 
  requireSuperAdminOrPermission('ver_ciudades'), 
  validateId, 
  cityController.deactivateCity
);

// Rutas para consultas específicas
router.get('/department/:departamento', 
  authenticateToken, 
  requireSuperAdminOrPermission('ver_ciudades'), 
  validateDepartment, 
  cityController.getCitiesByDepartment
);

router.get('/status/:estado', 
  authenticateToken, 
  requireSuperAdminOrPermission('ver_ciudades'), 
  validateStatus, 
  cityController.getCitiesByStatus
);

// Rutas de puntos de venta por ciudad
router.get('/:cityId/points-of-sale',
  authenticateToken,
  requireSuperAdminOrPermission('ver_ciudades'),
  validateCityIdParam,
  cityController.getPointsOfSale
);

router.post('/:cityId/points-of-sale',
  authenticateToken,
  requireSuperAdminOrPermission('ver_ciudades'),
  validateCityIdParam,
  validatePointOfSale,
  cityController.createPointOfSale
);

router.put('/:cityId/points-of-sale/:pointId',
  authenticateToken,
  requireSuperAdminOrPermission('ver_ciudades'),
  validateCityIdParam,
  validatePointIdParam,
  validatePointOfSale,
  cityController.updatePointOfSale
);

router.delete('/:cityId/points-of-sale/:pointId',
  authenticateToken,
  requireSuperAdminOrPermission('ver_ciudades'),
  validateCityIdParam,
  validatePointIdParam,
  cityController.deletePointOfSale
);

module.exports = router;
