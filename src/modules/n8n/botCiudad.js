const { Op, Sequelize } = require('sequelize');
const {
  City,
  CityWhatsappProfile,
  Cliente,
  Pedido,
  Conversacion,
  ConversacionChat,
  SiteSetting,
  sequelize,
} = require('../../models');
const { normalizePhone, phonesMatch } = require('./pedidoActivo');
const { mapCityNameToId } = require('../../utils/cityMapper');
const { sendWhatsAppMessage } = require('../../utils/whatsapp');
const { createConversationChatMessage } = require('../../services/conversacionChatService');
const { Logger } = require('../../utils/logger');

const log = new Logger('BotCiudad');

const CLAVE_MENSAJE = 'bot_mensaje_apagado';
const MENSAJE_INICIAL = 'Por ahora no estamos atendiendo por este chat. Escríbenos por WhatsApp a este número:';
const FUENTE = 'bot_apagado';
const HORAS_ENTRE_AVISOS = 2;
const CLIENTE_GENERICO = 1; // n8n lo asigna a números desconocidos
const enviando = new Set();

async function leerMensaje() {
  const setting = await SiteSetting.findOne({ where: { clave: CLAVE_MENSAJE } });
  return setting?.valor || MENSAJE_INICIAL;
}

function numeroValido(numero) {
  const digitos = numero.replace(/\D/g, '').length;
  return numero.length <= 20 && /^\+?[0-9\s\-()]+$/.test(numero) && digitos >= 10 && digitos <= 15;
}

function validarConfig({ mensaje, ciudades } = {}) {
  if (typeof mensaje !== 'string' || !mensaje.trim()) return 'Escribe el mensaje para cuando el bot está apagado';
  if (mensaje.trim().length > 1000) return 'El mensaje no puede exceder 1000 caracteres';
  if (!Array.isArray(ciudades)) return 'La lista de ciudades no es válida';
  for (const ciudad of ciudades) {
    if (!Number.isInteger(ciudad?.id) || typeof ciudad.bot_activo !== 'boolean') {
      return 'La lista de ciudades no es válida';
    }
    const numero = String(ciudad.bot_numero_contacto ?? '').trim();
    if (!numero && !ciudad.bot_activo) return 'Cada ciudad con el bot apagado necesita un WhatsApp de contacto';
    if (numero && !numeroValido(numero)) return `El WhatsApp de contacto "${numero}" no es válido`;
  }
  return null;
}

async function leerConfig() {
  const [mensaje, ciudades] = await Promise.all([
    leerMensaje(),
    City.findAll({
      where: { baja_logica: false },
      attributes: ['id', 'nombre', 'departamento', 'estado_inicial', 'bot_activo', 'bot_numero_contacto', 'numero_soporte_cliente'],
      order: [['nombre', 'ASC']],
    }),
  ]);
  return { mensaje, ciudades };
}

async function obtenerConfig(req, res, next) {
  try {
    res.json({ success: true, data: await leerConfig() });
  } catch (error) {
    next(error);
  }
}

async function guardarConfig(req, res, next) {
  try {
    const error = validarConfig(req.body);
    if (error) return res.status(400).json({ success: false, message: error });

    const valor = req.body.mensaje.trim();
    await sequelize.transaction(async (transaction) => {
      const [setting, creado] = await SiteSetting.findOrCreate({
        where: { clave: CLAVE_MENSAJE },
        defaults: { valor },
        transaction,
      });
      if (!creado) await setting.update({ valor }, { transaction });

      for (const { id, bot_activo, bot_numero_contacto } of req.body.ciudades) {
        await City.update(
          { bot_activo, bot_numero_contacto: String(bot_numero_contacto ?? '').trim() || null },
          { where: { id, baja_logica: false }, transaction }
        );
      }
    });

    log.info('configuración guardada', {
      usuario: req.user?.id,
      apagadas: req.body.ciudades.filter((c) => !c.bot_activo).map((c) => c.id),
    });
    res.json({ success: true, data: await leerConfig() });
  } catch (err) {
    next(err);
  }
}

// WhatsApp manda 521XXXXXXXXXX; clientes y pedidos pueden guardarlo como 52 o con 10 dígitos
function variantesTelefono(telefono) {
  const digitos = normalizePhone(telefono) || '';
  const local = digitos.match(/^(?:521?)?(\d{10})$/)?.[1];
  return local ? [local, `52${local}`, `521${local}`, `+52${local}`] : [digitos];
}

async function ciudadDelHistorial(telefono) {
  const variantes = { [Op.in]: variantesTelefono(telefono) };
  const clientes = await Cliente.findAll({
    where: { telefono: variantes, isActive: true, id: { [Op.ne]: CLIENTE_GENERICO } },
    attributes: ['id', 'fkid_ciudad'],
  });
  const pedido = await Pedido.findOne({
    where: {
      baja_logica: false,
      [Op.or]: [
        { telefono_referencia: variantes },
        ...(clientes.length ? [{ fkid_cliente: { [Op.in]: clientes.map((c) => c.id) } }] : []),
      ],
    },
    attributes: ['fkid_ciudad'],
    order: [['fecha_pedido', 'DESC'], ['id', 'DESC']],
  });
  return pedido?.fkid_ciudad || clientes[0]?.fkid_ciudad || null;
}

async function resolverCiudad(ciudades, { telefono, phone_number_id, ciudad_linea, ciudad_elegida }) {
  const buscar = (id) => (id ? ciudades.find((c) => c.id === Number(id)) : undefined);

  const perfil = await CityWhatsappProfile.findOne({ where: { phone_number_id }, attributes: ['city_id'] });
  const ciudad = buscar(perfil?.city_id)
    || buscar(ciudad_linea)
    || buscar(ciudad_elegida && await mapCityNameToId(String(ciudad_elegida)))
    || buscar(await ciudadDelHistorial(telefono));
  if (ciudad) return ciudad;

  const activas = ciudades.filter((c) => c.estado_inicial === 'activa');
  return activas.length === 1 ? activas[0] : null;
}

async function avisar(conversacionId, telefono, linea, ciudad) {
  if (enviando.has(conversacionId)) return false;
  enviando.add(conversacionId);
  try {
    const reciente = await ConversacionChat.findOne({
      where: {
        fkid_conversacion: conversacionId,
        from: 'bot',
        created_at: { [Op.gte]: new Date(Date.now() - HORAS_ENTRE_AVISOS * 3600 * 1000) },
        [Op.and]: [Sequelize.where(Sequelize.literal("metadata->>'$.fuente'"), FUENTE)],
      },
      attributes: ['id'],
    });
    if (reciente) return false;

    const mensaje = `${await leerMensaje()} ${ciudad.bot_numero_contacto}`.trim();
    const envio = await sendWhatsAppMessage(telefono, mensaje, linea);
    if (!envio?.success) {
      log.warn('no se pudo enviar el aviso', { conversacionId, ciudad: ciudad.id, error: envio?.error });
      return false;
    }
    try {
      await createConversationChatMessage({
        fkid_conversacion: conversacionId,
        from: 'bot',
        mensaje,
        metadata: {
          canal: 'whatsapp',
          fuente: FUENTE,
          whatsapp_message_id: envio.messageId || null,
          whatsapp_status: 'sent',
          whatsapp_status_updated_at: new Date().toISOString(),
        },
      });
    } catch (error) {
      // El aviso ya salió; un error aquí haría que n8n también respondiera
      log.warn('no se pudo guardar el aviso', { conversacionId, error: error.message });
    }
    return true;
  } finally {
    enviando.delete(conversacionId);
  }
}

async function revisarBot(req, res, next) {
  try {
    const ciudades = await City.findAll({
      where: { baja_logica: false },
      attributes: ['id', 'estado_inicial', 'bot_activo', 'bot_numero_contacto'],
    });
    if (ciudades.every((c) => c.bot_activo)) return res.json({ success: true, bot_activo: true });

    const ciudad = await resolverCiudad(ciudades, req.body);
    if (!ciudad || ciudad.bot_activo) return res.json({ success: true, bot_activo: true });

    const { telefono, fkid_conversacion, phone_number_id } = req.body;
    const conversacion = await Conversacion.findByPk(fkid_conversacion);
    const mismoTelefono = conversacion
      && (phonesMatch(conversacion.from, telefono) || variantesTelefono(telefono).includes(normalizePhone(conversacion.from)));
    if (!mismoTelefono) {
      return res.status(400).json({ success: false, message: 'El teléfono no corresponde a la conversación indicada' });
    }

    const enviado = await avisar(conversacion.id, normalizePhone(telefono), phone_number_id, ciudad);
    res.json({ success: true, bot_activo: false, enviado });
  } catch (error) {
    next(error);
  }
}

module.exports = { obtenerConfig, guardarConfig, revisarBot };
