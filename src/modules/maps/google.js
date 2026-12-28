const crypto = require('crypto');
const axios = require('axios');
const { Logger } = require('../../utils/logger');
const { mapsApagada } = require('./apagada');

const log = new Logger('Maps');

const GPS_FRESCO_MS = 5 * 60 * 1000;
const ETA_CACHE_MS = 30 * 1000;
const etaCache = new Map();
const navCache = new Map();
const bodegaPuntoCache = new Map();
const BLOQUEADOS = new Set(['OVER_QUERY_LIMIT', 'REQUEST_DENIED']);

function decodePolyline(encoded) {
  const points = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  const text = String(encoded || '');
  while (index < text.length) {
    let shift = 0;
    let result = 0;
    let byte;
    do {
      byte = text.charCodeAt(index++) - 63;
      result |= (byte & 31) << shift;
      shift += 5;
    } while (byte >= 32);
    lat += (result & 1) ? ~(result >> 1) : (result >> 1);
    shift = 0;
    result = 0;
    do {
      byte = text.charCodeAt(index++) - 63;
      result |= (byte & 31) << shift;
      shift += 5;
    } while (byte >= 32);
    lng += (result & 1) ? ~(result >> 1) : (result >> 1);
    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return points;
}

function encodeSigned(num) {
  let value = num < 0 ? ~(num << 1) : (num << 1);
  let out = '';
  while (value >= 0x20) {
    out += String.fromCharCode((0x20 | (value & 0x1f)) + 63);
    value >>= 5;
  }
  return out + String.fromCharCode(value + 63);
}

function encodePolyline(puntos) {
  let lastLat = 0;
  let lastLng = 0;
  let encoded = '';
  for (const punto of puntos || []) {
    const lat = Math.round(Number(punto.lat) * 1e5);
    const lng = Math.round(Number(punto.lng) * 1e5);
    encoded += encodeSigned(lat - lastLat);
    encoded += encodeSigned(lng - lastLng);
    lastLat = lat;
    lastLng = lng;
  }
  return encoded;
}

function hashParadas(paradas) {
  const raw = (paradas || [])
    .map((parada) => `${parada.orden}:${Number(parada.lat).toFixed(6)},${Number(parada.lng).toFixed(6)}`)
    .join('|');
  return crypto.createHash('sha1').update(raw).digest('hex');
}

function puntoDe(value) {
  if (value?.lat == null || value?.lng == null || value.lat === '' || value.lng === '') return null;
  const lat = Number(value.lat);
  const lng = Number(value.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat === 0 && lng === 0) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

function gpsDe(repartidor, now = Date.now()) {
  const punto = puntoDe({ lat: repartidor?.lat_actual, lng: repartidor?.lng_actual });
  if (!punto) return null;
  const at = repartidor.ubicacion_at ? new Date(repartidor.ubicacion_at).getTime() : 0;
  return {
    ...punto,
    at: repartidor.ubicacion_at || null,
    fresco: Boolean(at) && (now - at) <= GPS_FRESCO_MS,
  };
}

function normalizarDir(texto) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

async function mapsRequest(url, params, httpGet, deps = {}) {
  if (await mapsApagada(deps)) return null;
  const get = httpGet || axios.get;
  let response;
  try {
    response = await get(url, { params });
  } catch (error) {
    log.warn('Google Maps HTTP falló', { url, message: error.message });
    return null;
  }
  const status = response?.data?.status;
  if (BLOQUEADOS.has(status)) {
    log.warn('Google Maps bloqueado', { status, url });
    return null;
  }
  return response;
}

async function obtenerGeometriaRuta({ origen, destino, waypoints, optimize }, apiKey, httpGet, deps = {}) {
  const from = puntoDe(origen);
  const to = puntoDe(destino);
  if (!from || !to || !apiKey) return null;
  const params = {
    origin: `${from.lat},${from.lng}`,
    destination: `${to.lat},${to.lng}`,
    mode: 'driving',
    key: apiKey,
  };
  const vias = (waypoints || []).map(puntoDe).filter(Boolean);
  if (!optimize && vias.length > 25) {
    return geometriaPorTramos([from, ...vias, to], apiKey, httpGet, deps);
  }
  if (vias.length) {
    const parts = vias.map((punto) => `${punto.lat},${punto.lng}`);
    if (optimize) parts.unshift('optimize:true');
    params.waypoints = parts.join('|');
  }
  const response = await mapsRequest('https://maps.googleapis.com/maps/api/directions/json', params, httpGet, deps);
  const route = response?.data?.status === 'OK' ? response.data.routes?.[0] : null;
  if (!route) return null;
  const encoded = route.overview_polyline?.points || '';
  const legs = (route.legs || []).map((leg) => ({
    km: Math.round((Number(leg.distance?.value) || 0) / 10) / 100,
    minutos: Math.round((Number(leg.duration?.value) || 0) / 60),
  }));
  const km = Math.round(legs.reduce((suma, leg) => suma + leg.km, 0) * 100) / 100;
  const minutos = legs.reduce((suma, leg) => suma + leg.minutos, 0);
  const waypoint_order = Array.isArray(route.waypoint_order) ? route.waypoint_order : [];
  return { encoded, puntos: decodePolyline(encoded), km, minutos, legs, waypoint_order };
}

async function geometriaPorTramos(paradas, apiKey, httpGet, deps = {}) {
  const puntos = [];
  const legs = [];
  let km = 0;
  let minutos = 0;
  for (let i = 0; i < paradas.length - 1;) {
    const slice = paradas.slice(i, Math.min(i + 27, paradas.length));
    const geo = await obtenerGeometriaRuta({
      origen: slice[0],
      destino: slice[slice.length - 1],
      waypoints: slice.slice(1, -1),
      optimize: false,
    }, apiKey, httpGet, deps);
    if (!geo) return null;
    km += geo.km;
    minutos += geo.minutos;
    legs.push(...(geo.legs || []));
    if (puntos.length) puntos.push(...geo.puntos.slice(1));
    else puntos.push(...geo.puntos);
    i += 26;
  }
  if (puntos.length < 2) return null;
  return {
    encoded: encodePolyline(puntos),
    puntos,
    km: Math.round(km * 100) / 100,
    minutos,
    legs,
    waypoint_order: [],
  };
}

async function tourPorTiempo({ origen, paradas, regresaBodega }, apiKey, httpGet, deps = {}) {
  const from = puntoDe(origen);
  const stops = (paradas || []).filter((parada) => parada && parada.id != null && puntoDe(parada));
  if (!from || !stops.length || stops.length > 25) return null;
  const geo = await obtenerGeometriaRuta({
    origen: from,
    destino: from,
    waypoints: stops,
    optimize: true,
  }, apiKey, httpGet, deps);
  if (!geo) return null;
  const order = geo.waypoint_order.length === stops.length ? geo.waypoint_order : stops.map((_, i) => i);
  const chain = order.map((index) => stops[index]).filter(Boolean);
  if (chain.length !== stops.length) return null;
  const cierra = Boolean(regresaBodega);
  const last = !cierra && geo.legs?.length ? geo.legs[geo.legs.length - 1] : null;
  return {
    chain: chain.map((parada) => parada.id),
    encoded: cierra ? geo.encoded : '',
    km: last ? Math.round((geo.km - last.km) * 100) / 100 : geo.km,
    minutos: last ? geo.minutos - last.minutos : geo.minutos,
    puntos: geo.puntos,
  };
}

async function geometriaDeCadena({ origen, paradas, chain, regresaBodega }, apiKey, httpGet, deps = {}) {
  const from = puntoDe(origen);
  const byId = new Map((paradas || []).map((parada) => [parada.id, parada]));
  const ordered = (chain || []).map((id) => byId.get(id)).filter((parada) => parada && puntoDe(parada));
  if (!from || !ordered.length) return null;
  const cierra = Boolean(regresaBodega);
  return obtenerGeometriaRuta({
    origen: from,
    destino: cierra ? from : ordered[ordered.length - 1],
    waypoints: cierra ? ordered : ordered.slice(0, -1),
    optimize: false,
  }, apiKey, httpGet, deps);
}

async function calcularETA({ origen, destinos }, apiKey, httpGet, deps = {}) {
  const from = puntoDe(origen);
  const tos = (destinos || []).map(puntoDe).filter(Boolean);
  if (!from || !tos.length || !apiKey) return [];
  const response = await mapsRequest('https://maps.googleapis.com/maps/api/distancematrix/json', {
    origins: `${from.lat},${from.lng}`,
    destinations: tos.map((punto) => `${punto.lat},${punto.lng}`).join('|'),
    key: apiKey,
    units: 'metric',
    departure_time: 'now',
  }, httpGet, deps);
  if (response?.data?.status !== 'OK') return [];
  const elements = response.data.rows?.[0]?.elements || [];
  return elements.map((element, index) => {
    const duration = element.duration_in_traffic || element.duration;
    return {
      index,
      km: element.status === 'OK' ? Math.round((Number(element.distance?.value) || 0) / 10) / 100 : null,
      minutos: element.status === 'OK' ? Math.round((Number(duration?.value) || 0) / 60) : null,
    };
  });
}

async function geometriaCached(origen, destino, apiKey, httpGet, now = Date.now(), deps = {}) {
  const from = puntoDe(origen);
  const to = puntoDe(destino);
  if (!from || !to) return null;
  const key = `${from.lat.toFixed(4)},${from.lng.toFixed(4)}>${to.lat.toFixed(4)},${to.lng.toFixed(4)}`;
  const hit = navCache.get(key);
  if (hit && now - hit.at < ETA_CACHE_MS) return hit.geo;
  const geo = await obtenerGeometriaRuta({ origen: from, destino: to, waypoints: [] }, apiKey, httpGet, deps);
  if (geo) navCache.set(key, { at: now, geo });
  return geo;
}

async function asegurarPolyline(ruta, paradas, apiKey, httpGet, deps = {}) {
  const hash = hashParadas(paradas);
  if (ruta.polyline_hash === hash && ruta.polyline_encoded) {
    const puntos = decodePolyline(ruta.polyline_encoded);
    return {
      encoded: ruta.polyline_encoded,
      puntos,
      km: Number(ruta.distancia_estimada) || 0,
      minutos: Number(ruta.tiempo_estimado) || 0,
      cached: true,
    };
  }
  if (paradas.length < 2) {
    const puntos = paradas.map((parada) => ({ lat: Number(parada.lat), lng: Number(parada.lng) }));
    if (typeof ruta.update === 'function') {
      await ruta.update({ polyline_encoded: '', polyline_hash: hash, distancia_estimada: 0, tiempo_estimado: 0 });
    }
    return { encoded: '', puntos, km: 0, minutos: 0, cached: false };
  }
  const geo = await obtenerGeometriaRuta({
    origen: paradas[0],
    destino: paradas[paradas.length - 1],
    waypoints: paradas.slice(1, -1),
  }, apiKey, httpGet, deps);
  if (!geo) {
    if (typeof ruta.update === 'function') {
      await ruta.update({ polyline_encoded: '' });
    }
    return {
      encoded: '',
      puntos: paradas.map((parada) => ({ lat: Number(parada.lat), lng: Number(parada.lng) })),
      km: Number(ruta.distancia_estimada) || 0,
      minutos: Number(ruta.tiempo_estimado) || 0,
      cached: false,
    };
  }
  if (typeof ruta.update === 'function') {
    await ruta.update({
      polyline_encoded: geo.encoded,
      polyline_hash: hash,
      distancia_estimada: geo.km,
      tiempo_estimado: geo.minutos,
    });
  }
  return { ...geo, cached: false };
}

async function coordsBodegaRuta(ruta, deps = {}) {
  const inyectada = puntoDe(deps.bodega);
  if (inyectada) return inyectada;
  let ciudad = ruta?.ciudad;
  if (!ciudad && ruta?.fkid_ciudad) {
    const City = deps.City || require('../../models').City;
    ciudad = await City.findByPk(ruta.fkid_ciudad, {
      attributes: ['id', 'nombre', 'departamento', 'direccion_operaciones', 'codigo_postal_operaciones'],
    });
  }
  const dir = String(ciudad?.direccion_operaciones || '').trim();
  if (!dir) return null;
  const codigo_postal = dir.match(/\b(\d{5})\b/)?.[1]
    || String(ciudad?.codigo_postal_operaciones || '').match(/\d{5}/)?.[0];
  const cacheKey = `${ruta?.fkid_ciudad || ciudad?.id || dir}:${dir}:${codigo_postal || ''}`;
  if (bodegaPuntoCache.has(cacheKey)) return bodegaPuntoCache.get(cacheKey);
  const apiKey = deps.apiKey || process.env.GOOGLE_MAPS_API_KEY;
  if (!apiKey) return null;
  const maps = deps.resolver || require('./controller');
  const estado = typeof maps.estadoDeCiudad === 'function'
    ? maps.estadoDeCiudad(ciudad.nombre, ciudad.departamento)
    : '';
  const punto = await maps.resolverDireccion({
    address: dir,
    ciudad: ciudad.nombre,
    estado,
    codigo_postal,
  }, apiKey, deps.httpGet);
  const preciso = punto && ['ROOFTOP', 'RANGE_INTERPOLATED'].includes(punto.geocode_precision);
  const resuelto = preciso ? puntoDe(punto) : null;
  if (resuelto) bodegaPuntoCache.set(cacheKey, resuelto);
  return resuelto;
}

function pinDeRuta(punto, bodega) {
  const { dentroDeBodega } = require('./controller');
  return Boolean(punto) && dentroDeBodega(punto, bodega);
}

async function refrescarPolylineRuta(ruta, deps = {}) {
  if (!ruta) return null;
  const rows = [...(ruta.pedidos || [])].sort((a, b) => (Number(a.orden_entrega) || 0) - (Number(b.orden_entrega) || 0));
  const bodega = puntoDe(deps.bodega) || await coordsBodegaRuta(ruta, deps);
  const paradas = [];
  for (const rp of rows) {
    const punto = puntoDe(rp) || puntoDe(rp.pedido?.cliente);
    if (!pinDeRuta(punto, bodega)) continue;
    paradas.push({ orden: Number(rp.orden_entrega) || paradas.length + 1, lat: punto.lat, lng: punto.lng });
  }
  if (paradas.length && bodega) {
    paradas.unshift({ orden: 0, lat: bodega.lat, lng: bodega.lng });
    if (ruta.regresa_bodega) paradas.push({ orden: 999, lat: bodega.lat, lng: bodega.lng });
  }
  return asegurarPolyline(ruta, paradas, deps.apiKey || process.env.GOOGLE_MAPS_API_KEY, deps.httpGet, deps);
}

function polylineDesdeCache(ruta, paradas) {
  if (ruta?.polyline_encoded) return decodePolyline(ruta.polyline_encoded);
  return paradas.map((parada) => ({ lat: Number(parada.lat), lng: Number(parada.lng) }));
}

async function etaProxima(rutaId, origen, siguiente, apiKey, httpGet, now = Date.now(), cache = etaCache, deps = {}) {
  if (!siguiente || !puntoDe(origen)) return null;
  const key = String(rutaId);
  const hit = cache.get(key);
  if (hit && now - hit.at < ETA_CACHE_MS && hit.pedido_id === siguiente.pedido_id) return hit.eta;
  const rows = await calcularETA({ origen, destinos: [siguiente] }, apiKey, httpGet, deps);
  const first = rows[0];
  if (first?.minutos == null) return null;
  const eta = { pedido_id: siguiente.pedido_id, numero: siguiente.numero, minutos: first.minutos, km: first.km };
  cache.set(key, { at: now, pedido_id: siguiente.pedido_id, eta });
  return eta;
}

function dtoParada(rp) {
  const pedido = rp.pedido || {};
  return {
    orden: Number(rp.orden_entrega) || 0,
    pedido_id: pedido.id || rp.fkid_pedido,
    numero: pedido.numero_pedido || null,
    cliente: pedido.cliente?.nombre_completo || null,
    lat: Number(rp.lat),
    lng: Number(rp.lng),
    direccion: pedido.direccion_entrega || null,
    estado_entrega: rp.estado_entrega || 'pendiente',
  };
}

function cacheClienteVale(cliente, geo) {
  const punto = puntoDe(cliente);
  if (!punto) return null;
  if (!geo) return punto;
  if (cliente.direccion_geo) return cliente.direccion_geo === geo ? punto : null;
  return normalizarDir(cliente.direccion_entrega) === geo ? punto : null;
}

function pinDeClienteParaPedido(pedido) {
  const cliente = pedido?.cliente;
  const punto = puntoDe(cliente);
  if (!punto || !pedido?.direccion_entrega) return null;
  const geo = normalizarDir(pedido.direccion_entrega);
  if (normalizarDir(cliente.direccion_entrega) === geo) return punto;
  if (cliente.direccion_geo && cliente.direccion_geo === geo) return punto;
  return null;
}

function pinPrestado(pedido, punto) {
  const actual = puntoDe(punto);
  const cliente = puntoDe(pedido?.cliente);
  if (!actual || !cliente) return false;
  if (pinDeClienteParaPedido(pedido)) return false;
  return Math.abs(actual.lat - cliente.lat) < 0.00001 && Math.abs(actual.lng - cliente.lng) < 0.00001;
}

async function cargarCliente(pedido, deps = {}) {
  if (pedido?.cliente && (pedido.cliente.lat != null || typeof pedido.cliente.update === 'function')) {
    return pedido.cliente;
  }
  const id = pedido?.fkid_cliente || pedido?.cliente?.id;
  if (!id) return pedido?.cliente || null;
  const Cliente = deps.Cliente || require('../../models').Cliente;
  return Cliente.findByPk(id);
}

const PRECISO_PEDIDO = new Set(['ROOFTOP', 'RANGE_INTERPOLATED']);

async function persistirCliente(cliente, punto, geo) {
  if (!cliente || typeof cliente.update !== 'function' || !punto) return;
  await cliente.update({ lat: punto.lat, lng: punto.lng, direccion_geo: geo });
  cliente.lat = punto.lat;
  cliente.lng = punto.lng;
  cliente.direccion_geo = geo;
}

async function persistirPedido(pedido, punto, clave) {
  if (!pedido || typeof pedido.update !== 'function' || !punto) return;
  const patch = { lat: punto.lat, lng: punto.lng };
  if (punto.place_id) patch.place_id = punto.place_id;
  if (punto.geocode_precision) patch.geocode_precision = punto.geocode_precision;
  if (clave) {
    patch.pin_calle = clave;
    patch.coordenadas_verificadas = true;
  }
  await pedido.update(patch);
  pedido.lat = punto.lat;
  pedido.lng = punto.lng;
  if (punto.place_id) pedido.place_id = punto.place_id;
  if (punto.geocode_precision) pedido.geocode_precision = punto.geocode_precision;
  if (clave) {
    pedido.pin_calle = clave;
    pedido.coordenadas_verificadas = true;
  }
}

function pinPedidoFino(pedido, clave) {
  const punto = puntoDe(pedido);
  if (!punto) return null;
  if (clave && pedido.pin_calle !== clave) return null;
  if (pedido.coordenadas_verificadas) return { ...punto, place_id: pedido.place_id || null, geocode_precision: pedido.geocode_precision || 'ROOFTOP' };
  if (PRECISO_PEDIDO.has(pedido.geocode_precision) || pedido.geocode_precision === 'GEOMETRIC_CENTER') {
    return { ...punto, place_id: pedido.place_id || null, geocode_precision: pedido.geocode_precision };
  }
  return null;
}

async function pinVerificadoMismaDir(pedido, deps = {}, clave = '') {
  const dir = String(pedido?.direccion_entrega || '').trim();
  if (!dir) return null;
  try {
    const Pedido = deps.Pedido || require('../../models').Pedido;
    const { Op } = require('sequelize');
    const where = {
      direccion_entrega: dir,
      coordenadas_verificadas: true,
      baja_logica: false,
      lat: { [Op.ne]: null },
      lng: { [Op.ne]: null },
    };
    if (pedido.id) where.id = { [Op.ne]: pedido.id };
    const row = await Pedido.findOne({ where, order: [['updated_at', 'DESC']] });
    const punto = puntoDe(row);
    if (!punto) return null;
    if (clave && row.pin_calle !== clave) return null;
    return {
      ...punto,
      place_id: row.place_id || null,
      geocode_precision: row.geocode_precision || 'ROOFTOP',
    };
  } catch {
    return null;
  }
}

async function geocodePedido(pedido, deps = {}) {
  if (!pedido?.direccion_entrega) return null;
  const geo = normalizarDir(pedido.direccion_entrega);
  const cliente = await cargarCliente(pedido, deps);
  const { claveCalle } = require('./controller');
  let ciudad = pedido.ciudad;
  if (!ciudad && pedido.fkid_ciudad) {
    const City = deps.City || require('../../models').City;
    ciudad = await City.findByPk(pedido.fkid_ciudad, {
      attributes: ['id', 'nombre', 'departamento', 'direccion_operaciones', 'codigo_postal_operaciones'],
    });
  }
  const clave = claveCalle(pedido.direccion_entrega, ciudad?.nombre);
  const fino = pinPedidoFino(pedido, clave);
  if (fino) {
    await persistirCliente(cliente, fino, geo);
    return { lat: fino.lat, lng: fino.lng };
  }
  const pinSinCalle = Boolean(clave && pedido.pin_calle !== clave);
  if (!deps.skipCache && !pinSinCalle) {
    const cacheVerificado = await pinVerificadoMismaDir(pedido, deps, clave);
    if (cacheVerificado) {
      await persistirPedido(pedido, cacheVerificado, clave);
      await persistirCliente(cliente, cacheVerificado, geo);
      return { lat: cacheVerificado.lat, lng: cacheVerificado.lng };
    }
    const cachedCliente = cacheClienteVale(cliente, geo);
    const precisionChueca = pedido.geocode_precision === 'APPROXIMATE' || pedido.geocode_precision === 'GEOMETRIC_CENTER';
    if (cachedCliente && !precisionChueca) return cachedCliente;
    const cachedPedido = puntoDe(pedido);
    if (cachedPedido && !pedido.geocode_precision) {
      await persistirCliente(cliente, cachedPedido, geo);
      return cachedPedido;
    }
  }
  if (await mapsApagada(deps)) return null;
  const apiKey = deps.apiKey || process.env.GOOGLE_MAPS_API_KEY;
  if (!apiKey) return null;
  const maps = deps.resolver || require('./controller');
  const estado = typeof maps.estadoDeCiudad === 'function'
    ? maps.estadoDeCiudad(ciudad?.nombre, ciudad?.departamento)
    : (ciudad?.departamento || null);
  const partes = pedido.direccion_partes || {};
  const codigo_postal = String(partes.codigo_postal || pedido.direccion_entrega || '').match(/\b(\d{5})\b/)?.[1];
  let bodega = puntoDe(deps.bodega);
  if (!bodega && (ciudad || pedido.fkid_ciudad)) {
    bodega = await coordsBodegaRuta({ fkid_ciudad: pedido.fkid_ciudad, ciudad }, { ...deps, resolver: maps });
    if (!bodega) return null;
  }
  const punto = await maps.resolverDireccion({
    address: pedido.direccion_entrega,
    ciudad: ciudad?.nombre,
    colonia: partes.colonia,
    codigo_postal,
    estado,
    bodega,
  }, apiKey, deps.httpGet);
  if (!punto || (punto.aproximado && punto.geocode_precision !== 'GEOMETRIC_CENTER')) return null;
  if (maps.esDomicilio && !maps.esDomicilio(punto, estado, ciudad?.nombre)) return null;
  const coords = { lat: punto.lat, lng: punto.lng, place_id: punto.place_id, geocode_precision: punto.geocode_precision };
  await persistirPedido(pedido, coords, clave);
  await persistirCliente(cliente, coords, geo);
  return { lat: coords.lat, lng: coords.lng };
}

async function construirTrazado(ruta, deps = {}) {
  const now = deps.now || Date.now();
  const rows = [...(ruta.pedidos || [])].sort((a, b) => (Number(a.orden_entrega) || 0) - (Number(b.orden_entrega) || 0));
  const bodega = puntoDe(deps.bodega) || await coordsBodegaRuta(ruta, deps);
  const sin_coords = [];
  const paradas = [];
  for (const rp of rows) {
    const punto = puntoDe(rp) || puntoDe(rp.pedido?.cliente);
    if (!pinDeRuta(punto, bodega)) {
      sin_coords.push({
        pedido_id: rp.pedido?.id || rp.fkid_pedido,
        direccion: rp.pedido?.direccion_entrega || null,
      });
      continue;
    }
    rp.lat = punto.lat;
    rp.lng = punto.lng;
    paradas.push(dtoParada(rp));
  }
  const polyline = polylineDesdeCache(ruta, paradas);
  const gps = gpsDe(ruta.repartidor, now);
  const siguiente = paradas.find((parada) => parada.estado_entrega === 'en_camino')
    || paradas.find((parada) => parada.estado_entrega === 'pendiente');
  const minutos = Number(ruta.tiempo_estimado);
  const km = Number(ruta.distancia_estimada);
  const eta = siguiente && Number.isFinite(minutos) && minutos > 0
    ? { pedido_id: siguiente.pedido_id, numero: siguiente.numero, minutos, km: Number.isFinite(km) ? km : null }
    : null;
  return {
    ruta_id: ruta.id,
    franja: ruta.franja === 'tarde' ? 'tarde' : 'manana',
    ciudad: ruta.ciudad?.nombre || ruta.ciudad?.departamento || null,
    repartidor: {
      id: ruta.repartidor?.id || ruta.fkid_repartidor || null,
      lat: gps?.lat ?? null,
      lng: gps?.lng ?? null,
      ubicacion_at: gps?.at ?? null,
    },
    paradas,
    polyline,
    eta,
    sin_coords,
  };
}

module.exports = {
  decodePolyline,
  encodePolyline,
  hashParadas,
  gpsDe,
  puntoDe,
  normalizarDir,
  mapsRequest,
  obtenerGeometriaRuta,
  tourPorTiempo,
  geometriaDeCadena,
  calcularETA,
  geometriaCached,
  asegurarPolyline,
  refrescarPolylineRuta,
  coordsBodegaRuta,
  etaProxima,
  construirTrazado,
  geocodePedido,
  pinDeClienteParaPedido,
  pinPrestado,
  GPS_FRESCO_MS,
  ETA_CACHE_MS,
};
