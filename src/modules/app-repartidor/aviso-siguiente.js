const { Op } = require('sequelize');
const { Logger } = require('../../utils/logger');
const { dayKey } = require('./domain');
const { phoneOf } = require('../call-center/domain');
const { formatPhoneForWhatsApp } = require('../../services/whatsappWindowService');
const { ensureDeliveryCode } = require('./assignCode');
const { sendWhatsAppTemplate, sendWhatsAppMessage, WHATSAPP_TEMPLATE_LANGUAGE } = require('../../utils/whatsapp');

const log = new Logger('AvisoSiguiente');
const TEMPLATE = 'pedido_siguiente';
const TEMPLATE_HOY = 'entrega_hoy';
const ZONE = 'America/Mexico_City';

function abierto(parada) {
  const entrega = parada?.estado_entrega;
  const pedido = parada?.pedido;
  if (!pedido || pedido.baja_logica || pedido.estado === 'cancelado') return false;
  if (['entregado', 'no_entregado'].includes(pedido.estado)) return false;
  if (entrega === 'omitido' || entrega === 'entregado' || entrega === 'fallido') return false;
  return true;
}

function punto(value) {
  const lat = Number(value?.lat);
  const lng = Number(value?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

async function minutosEntre(origen, destino, apiKey, httpGet) {
  if (!apiKey || !origen || !destino) return null;
  const get = httpGet || require('axios').get;
  const response = await get('https://maps.googleapis.com/maps/api/distancematrix/json', {
    params: {
      origins: `${origen.lat},${origen.lng}`,
      destinations: `${destino.lat},${destino.lng}`,
      key: apiKey,
      mode: 'driving',
    },
  });
  const element = response.data?.rows?.[0]?.elements?.[0];
  if (element?.status !== 'OK') return null;
  const seconds = Number(element.duration?.value);
  if (!Number.isFinite(seconds) || seconds < 1) return null;
  return Math.max(1, Math.round(seconds / 60));
}

function componentes(nombre, numeroPedido) {
  // Meta rechaza parámetros vacíos o con saltos de línea.
  const quien = String(nombre || '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'cliente';
  return [{
    type: 'body',
    parameters: [
      { type: 'text', text: quien },
      { type: 'text', text: String(numeroPedido) },
    ],
  }];
}

// Siempre plantilla: fuera de la ventana de 24 h Meta acepta el texto libre y lo descarta después.
async function mandarAviso(deps, pedido, plantilla) {
  const telefono = formatPhoneForWhatsApp(phoneOf(pedido));
  if (!telefono) {
    log.info('aviso omitido: sin teléfono', { pedidoId: pedido?.id });
    return false;
  }
  const linea = deps.lineaWhatsApp || (await deps.lineaDelCliente?.(deps, pedido));
  const send = deps.sendWhatsAppTemplate || sendWhatsAppTemplate;
  const result = await send(telefono, linea, plantilla, {
    languageCode: WHATSAPP_TEMPLATE_LANGUAGE,
    components: componentes(pedido.cliente?.nombre_completo, pedido.numero_pedido),
  });
  if (!result?.success) log.warn('aviso no enviado', { pedidoId: pedido.id, plantilla });
  return Boolean(result?.success);
}

const CERCA_KM = 0.4;
const TEXTO_CERCA = 'El repartidor ya está cerca. Estate atento.';

function distanciaKm(a, b) {
  const R = 6371;
  const dLat = (b.lat - a.lat) * Math.PI / 180;
  const dLng = (b.lng - a.lng) * Math.PI / 180;
  const s = Math.sin(dLat / 2) ** 2
    + Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

async function avisarSiguiente(deps, origen) {
  if (process.env.NODE_ENV === 'test' && !deps.avisarSiguiente) return { enviado: false };
  const paradas = await paradasDelDia(deps);
  const siguiente = (deps.paradaId
    ? paradas.find((parada) => Number(parada.id) === Number(deps.paradaId))
    : null) || paradas.find((parada) => !parada.aviso_siguiente_en);
  if (!siguiente || siguiente.aviso_siguiente_en) return { enviado: false };
  const destino = punto(siguiente);
  const desde = punto(origen);
  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  const minutos = await minutosEntre(desde, destino, apiKey, deps.httpGet);
  if (minutos != null && typeof siguiente.update === 'function') {
    siguiente.tiempo_estimado_entrega = minutos;
    await siguiente.update({ tiempo_estimado_entrega: minutos });
  }
  const pedido = siguiente.pedido;
  if (!(await mandarAviso(deps, pedido, TEMPLATE))) {
    return { enviado: false, minutos: minutos || null };
  }
  if (typeof siguiente.update === 'function') {
    await siguiente.update({ aviso_siguiente_en: new Date() });
  }
  try {
    await ensureDeliveryCode(pedido);
    await deps.mandarCodigo(deps, pedido);
  } catch (error) {
    log.warn('código no reenviado', { pedidoId: pedido.id, message: error.message });
  }
  return { enviado: true, minutos: minutos || null };
}

// shortcut: una vez por ruta y sin reintento; para reintentar o sumar pedidos tardíos, marca cada parada
async function paradasPorAvisarHoy(deps) {
  if (process.env.NODE_ENV === 'test' && !deps.avisarSiguiente) return [];
  const paradas = [];
  try {
    for (const ruta of await rutasDelDia(deps)) {
      const abiertas = (ruta.pedidos || []).filter(abierto);
      if (ruta.fecha_inicio || !abiertas.length) continue;
      // La app llama a iniciar ruta cada vez que se abre; el update condicionado evita duplicados.
      const [tomada] = await deps.getModels(deps).Ruta.update(
        { fecha_inicio: new Date() },
        { where: { id: ruta.id, fecha_inicio: null } },
      );
      if (tomada) paradas.push(...abiertas);
    }
  } catch (error) {
    log.warn('aviso de ruta no salió', { message: error.message });
  }
  return paradas;
}

async function avisarHoy(deps, paradas) {
  for (const parada of paradas) {
    try {
      await mandarAviso(deps, parada.pedido, TEMPLATE_HOY);
    } catch (error) {
      log.warn('aviso de ruta no salió', { pedidoId: parada.pedido?.id, message: error.message });
    }
  }
}

function quiereReagendar(texto) {
  const limpio = String(texto || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  return limpio === 'reagendar' || limpio.includes('reagendar') || limpio.includes('otro dia');
}

async function rutasDelDia(deps) {
  const db = deps.getModels(deps);
  if (typeof db.Ruta?.findAll !== 'function') return [];
  return db.Ruta.findAll({
    where: {
      fkid_repartidor: deps.repartidorId,
      fecha_ruta: deps.fecha,
      baja_logica: false,
      estado: { [Op.ne]: 'cancelada' },
    },
    include: [{
      model: db.RutaPedido,
      as: 'pedidos',
      include: [{
        model: db.Pedido,
        as: 'pedido',
        required: false,
        include: [{ model: db.Cliente, as: 'cliente', attributes: ['id', 'nombre_completo', 'telefono'], required: false }],
      }],
    }],
  });
}

async function paradasDelDia(deps) {
  const rutas = await rutasDelDia(deps);
  return rutas.flatMap((ruta) => ruta.pedidos || [])
    .filter((parada) => abierto(parada) && parada.liberado_en)
    .sort((a, b) => (Number(a.orden_entrega) || 0) - (Number(b.orden_entrega) || 0));
}

async function avisarCerca(deps, origen) {
  if (process.env.NODE_ENV === 'test' && !deps.avisarCerca) return { enviado: false };
  const desde = punto(origen);
  if (!desde) return { enviado: false };
  const paradas = await paradasDelDia(deps);
  const siguiente = paradas.find((parada) => !parada.aviso_cerca_en);
  const destino = punto(siguiente);
  if (!destino || distanciaKm(desde, destino) > CERCA_KM) return { enviado: false };
  const pedido = siguiente.pedido;
  const telefono = formatPhoneForWhatsApp(phoneOf(pedido));
  if (!telefono) return { enviado: false };
  const linea = deps.lineaWhatsApp || (await deps.lineaDelCliente?.(deps, pedido));
  const send = deps.sendWhatsAppMessage || sendWhatsAppMessage;
  const mensaje = await send(telefono, TEXTO_CERCA, linea);
  if (!mensaje?.success) return { enviado: false };
  if (typeof siguiente.update === 'function') await siguiente.update({ aviso_cerca_en: new Date() });
  return { enviado: true };
}

function proximosDias(ahora = new Date()) {
  const dias = [];
  for (let salto = 1; salto <= 3; salto += 1) {
    const cursor = new Date(ahora.getTime() + salto * 24 * 60 * 60 * 1000);
    dias.push(dayKey(cursor, ZONE));
  }
  return dias;
}

module.exports = {
  TEMPLATE,
  abierto,
  minutosEntre,
  avisarSiguiente,
  paradasPorAvisarHoy,
  avisarHoy,
  avisarCerca,
  CERCA_KM,
  TEXTO_CERCA,
  quiereReagendar,
  proximosDias,
  componentes,
};
