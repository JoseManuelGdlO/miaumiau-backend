const axios = require('axios');
const { Logger } = require('../../utils/logger');
const { mapsApagada } = require('./apagada');

const log = new Logger('Maps');

const BLOQUEADOS = new Set(['OVER_QUERY_LIMIT', 'REQUEST_DENIED']);
const AVISO_SIN_UBICAR = 'Esa dirección no se encontró en el mapa de esa ciudad. Comunícate a soporte para confirmarla.';

const RADIO_KM = 25;
const PRECISO = new Set(['ROOFTOP', 'RANGE_INTERPOLATED']);
const RANK_TIPO = {
  street_address: 0,
  premise: 1,
  subpremise: 2,
  intersection: 3,
  establishment: 4,
  point_of_interest: 5,
  route: 8,
  neighborhood: 9,
  sublocality: 10,
  postal_code: 11,
};

async function callGoogle(url, params, httpGet) {
  if (!httpGet && await mapsApagada()) return { status: 'REQUEST_DENIED', results: [] };
  const get = httpGet || axios.get;
  let response;
  try {
    response = await get(url, { params });
  } catch (error) {
    log.warn('Google Maps HTTP falló', { message: error.message, url });
    return { status: 'ERROR', results: [] };
  }
  const status = response.data?.status;
  if (BLOQUEADOS.has(status)) {
    log.warn('Google Maps bloqueado', { status });
    return { status, results: [] };
  }
  return response.data || { status: 'ERROR', results: [] };
}

function paramsGeocode(address, apiKey, extra = {}) {
  const params = {
    address,
    key: apiKey,
    region: 'mx',
    language: 'es',
    components: extra.codigo_postal
      ? `country:MX|postal_code:${extra.codigo_postal}`
      : 'country:MX',
  };
  if (extra.bounds) params.bounds = extra.bounds;
  return params;
}

async function callGeocodeApi(address, apiKey, extra = {}, httpGet) {
  return callGoogle(
    'https://maps.googleapis.com/maps/api/geocode/json',
    paramsGeocode(address, apiKey, extra),
    httpGet,
  );
}

async function callPlacesTextSearch(query, apiKey, bodega, httpGet) {
  const params = {
    query,
    key: apiKey,
    region: 'mx',
    language: 'es',
  };
  if (bodega) {
    params.location = `${bodega.lat},${bodega.lng}`;
    params.radius = RADIO_KM * 1000;
  }
  return callGoogle('https://maps.googleapis.com/maps/api/place/textsearch/json', params, httpGet);
}

// Helper: detectar si la API encontró la calle (vs dirección genérica tipo "Ciudad, Mexico")
function direccionDeRespaldo(ciudad) {
  const lugar = String(ciudad || '').trim();
  if (lugar.length < 2) return '';
  return `${lugar}, México`;
}

function fold(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const RUIDO_CALLE = new Set([
  'calle', 'avenida', 'blvd', 'boulevard', 'privada', 'priv', 'andador', 'cerrada',
  'calzada', 'prolongacion', 'prol', 'fraccionamiento', 'fracc', 'frac', 'colonia',
  'nuevo', 'nueva', 'norte', 'sur', 'este', 'oeste', 'mexico', 'numero',
  'esquina', 'entre',
]);

function piezasDeDireccion(address, ciudad) {
  const limpio = fold(normalizarDireccionMx(address)).replace(/#/g, ' ').replace(/\bcp\b/g, ' ').replace(/\b\d{5}\b/g, ' ');
  const numero = (limpio.match(/\b(\d{1,4})\b/) || [])[1] || '';
  const ruidoCiudad = new Set(fold(ciudad).split(/[^a-z]+/).filter((palabra) => palabra.length >= 4));
  const calles = [...new Set(
    limpio.replace(/\b\d+\b/g, ' ').split(/[^a-z]+/).filter((palabra) => (
      palabra.length >= 4 && !RUIDO_CALLE.has(palabra) && !ruidoCiudad.has(palabra)
    )),
  )];
  return { numero, calles };
}

function claveCalle(address, ciudad) {
  const { numero, calles } = piezasDeDireccion(address, ciudad);
  if (!numero || !calles.length) return '';
  return `${[...calles].sort().join('+')}|${numero}`;
}

function cercaDe(punto, centro) {
  if (!punto || !centro) return false;
  return Math.abs(Number(punto.lat) - Number(centro.lat)) < 0.0003
    && Math.abs(Number(punto.lng) - Number(centro.lng)) < 0.0003;
}

function resultadoTraeCalle(formatted, piezas) {
  const numero = piezas?.numero || '';
  const calles = piezas?.calles || [];
  if (!numero || !calles.length) return true;
  const hay = fold(formatted);
  if (!new RegExp(`\\b${numero}\\b`).test(hay)) return false;
  return calles.some((calle) => hay.includes(calle));
}

function enElEstado(formatted, estado) {
  const needle = fold(estado).trim();
  if (!needle) return true;
  const hay = fold(formatted);
  if (hay.includes(needle)) return true;
  const par = ESTADOS_MX.find(([nombre, abrev]) => nombre === needle || abrev === needle);
  if (!par) return false;
  const [nombre, abrev] = par;
  if (hay.includes(nombre)) return true;
  return Boolean(abrev) && new RegExp(`\\b${abrev}\\.?\\b`).test(hay);
}

function esMexico(formatted) {
  const hay = fold(formatted);
  if (!hay) return false;
  if (/\b(espana|spain|france|francia|italia|italy|portugal|canada|alemania|germany)\b/.test(hay)) return false;
  if (/\b(united states|usa|eeuu)\b/.test(hay)) return false;
  return /\bmexico\b/.test(hay) || /\b(dgo|jal|sin|chih|coah)\b/.test(hay);
}

function traeCodigoPostal(formatted, codigoPostal) {
  const cp = String(codigoPostal || '').match(/\d{5}/)?.[0];
  if (!cp) return true;
  return String(formatted || '').includes(cp);
}

const ESTADOS_MX = [
  ['baja california sur', 'bcs'],
  ['baja california', 'baja california'],
  ['aguascalientes', 'ags'],
  ['campeche', 'camp'],
  ['chiapas', 'chis'],
  ['chihuahua', 'chih'],
  ['coahuila', 'coah'],
  ['colima', 'colima'],
  ['durango', 'dgo'],
  ['guanajuato', 'gto'],
  ['guerrero', 'gro'],
  ['hidalgo', 'hgo'],
  ['jalisco', 'jal'],
  ['michoacan', 'mich'],
  ['morelos', 'morelos'],
  ['nayarit', 'nayarit'],
  ['nuevo leon', 'nuevo leon'],
  ['oaxaca', 'oax'],
  ['puebla', 'pue'],
  ['queretaro', 'qro'],
  ['quintana roo', 'quintana roo'],
  ['san luis potosi', 'slp'],
  ['sinaloa', 'sin'],
  ['sonora', 'sonora'],
  ['tabasco', 'tabasco'],
  ['tamaulipas', 'tamps'],
  ['tlaxcala', 'tlax'],
  ['veracruz', 'veracruz'],
  ['yucatan', 'yuc'],
  ['zacatecas', 'zac'],
];

function estadoAjeno(formatted, esperado) {
  // shortcut: el estado va al final; un nombre de calle como Zacatecas no cuenta
  const parts = String(formatted || '').split(',').map((s) => fold(s).trim()).filter(Boolean);
  const ultimo = parts[parts.length - 1] || '';
  const hay = /^(mexico|espana|spain)$/.test(ultimo) ? (parts[parts.length - 2] || '') : ultimo;
  const needle = fold(esperado);
  return ESTADOS_MX.some(([nombre, abrev]) => {
    if (nombre === needle || abrev === needle) return false;
    return new RegExp(`\\b${nombre}\\b`).test(hay) || new RegExp(`\\b${abrev}\\b`).test(hay);
  });
}

function cabeEnCiudad(formatted, ciudad, estado) {
  if (!esMexico(formatted)) return false;
  const real = estadoDeCiudad(ciudad, estado);
  if (real && estadoAjeno(formatted, real)) return false;
  if (real) return enElEstado(formatted, real);
  if (fold(ciudad).trim()) return enElEstado(formatted, ciudad);
  return true;
}

function dentroDeBodega(punto, bodega) {
  if (!punto || punto.lat == null || punto.lng == null) return false;
  if (bodega) return kmHaversine(punto, bodega) <= RADIO_KM;
  const lat = Number(punto.lat);
  const lng = Number(punto.lng);
  return lat >= 14.5 && lat <= 32.8 && lng >= -118.5 && lng <= -86.5;
}

function esSoloCiudad(formatted) {
  const parts = String(formatted || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length <= 2) return true;
  const first = parts[0];
  if (/^\d{5}(\s|$)/.test(first)) return true;
  if (parts.length === 3 && !/\d/.test(first)) {
    const head = first.toLowerCase();
    const streetPrefixes = ['c.', 'av.', 'calle', 'blvd', 'boulevard', 'privada', 'priv.', 'prolongación', 'prol.', 'andador', 'cerrada', 'calzada'];
    if (streetPrefixes.some((prefix) => head.startsWith(prefix))) return false;
    return true;
  }
  return false;
}

const TIPOS_PIN = new Set([
  'street_address', 'premise', 'subpremise', 'route', 'intersection',
  'point_of_interest', 'establishment', 'store', 'restaurant', 'food',
  'neighborhood', 'sublocality', 'sublocality_level_1', 'postal_code',
]);
const TIPOS_CIUDAD = new Set([
  'locality', 'administrative_area_level_1', 'administrative_area_level_2', 'country', 'political',
]);

function esPinUtil(punto) {
  if (!punto || punto.lat == null || punto.lng == null || punto.aproximado) return false;
  const types = punto.types || [];
  if (types.some((t) => TIPOS_PIN.has(t))) return true;
  if (types.length && types.every((t) => TIPOS_CIUDAD.has(t))) return false;
  return !esSoloCiudad(punto.formatted_address);
}

function kmHaversine(a, b) {
  if (!a || !b) return Infinity;
  const R = 6371;
  const dLat = (Number(b.lat) - Number(a.lat)) * Math.PI / 180;
  const dLng = (Number(b.lng) - Number(a.lng)) * Math.PI / 180;
  const s = Math.sin(dLat / 2) ** 2
    + Math.cos(Number(a.lat) * Math.PI / 180) * Math.cos(Number(b.lat) * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

const POR_NOMBRE = {
  durango: 'Durango',
  chihuahua: 'Chihuahua',
  'ciudad juarez': 'Chihuahua',
  culiacan: 'Sinaloa',
  guadalajara: 'Jalisco',
  mazatlan: 'Sinaloa',
  saltillo: 'Coahuila',
};

function estadoDeCiudad(nombre, departamento) {
  const porNombre = POR_NOMBRE[fold(nombre)];
  if (porNombre) return porNombre;
  const dep = fold(departamento);
  const estados = new Set([
    'aguascalientes', 'baja california', 'baja california sur', 'campeche', 'chiapas', 'chihuahua',
    'coahuila', 'colima', 'ciudad de mexico', 'durango', 'guanajuato', 'guerrero', 'hidalgo',
    'jalisco', 'mexico', 'michoacan', 'morelos', 'nayarit', 'nuevo leon', 'oaxaca', 'puebla',
    'queretaro', 'quintana roo', 'san luis potosi', 'sinaloa', 'sonora', 'tabasco', 'tamaulipas',
    'tlaxcala', 'veracruz', 'yucatan', 'zacatecas',
  ]);
  return estados.has(dep) ? String(departamento).trim() : '';
}

function bodegaDe(bodega) {
  if (bodega && Number.isFinite(Number(bodega.lat)) && Number.isFinite(Number(bodega.lng))) {
    return { lat: Number(bodega.lat), lng: Number(bodega.lng) };
  }
  return null;
}

function boundsDe(bodega) {
  if (!bodega) return undefined;
  const d = 0.25;
  return `${bodega.lat - d},${bodega.lng - d}|${bodega.lat + d},${bodega.lng + d}`;
}

function normalizarDireccionMx(address) {
  return String(address || '')
    .replace(/([a-záéíóúñ])([A-ZÁÉÍÓÚÑ])/g, '$1 $2')
    .replace(/#?\s*(\d+)(pte|ote|nte)\b/gi, '$1')
    .replace(/\bcolonia\b/gi, ' ')
    .replace(/\b(esquina|esq\.?)\b/gi, ' ')
    .replace(/\bs\/n\b/gi, ' ')
    .replace(/\bentre\b[\s\S]{0,80}?\by\b[\s\S]{0,40}?(?=,|$)/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+,/g, ',')
    .trim();
}

function sinLugarAjeno(address, codigo_postal) {
  const propio = String(codigo_postal || '').match(/\d{5}/)?.[0] || '';
  if (!propio) return String(address || '');
  return String(address || '')
    .replace(/\b(\d{5})\b(?:\s*,\s*[A-Za-zÁÉÍÓÚÜÑáéíóúüñ][^,]*)?/g, (todo, cp) => (
      cp.slice(0, 2) === propio.slice(0, 2) ? todo : ''
    ))
    .replace(/\s+,/g, ',')
    .replace(/,\s*,/g, ',')
    .replace(/\s+/g, ' ')
    .replace(/^[,\s]+|[,\s]+$/g, '')
    .trim();
}

function cpDeDireccion(address, codigo_postal) {
  const texto = String(address || '');
  const pedido = String(codigo_postal || '').match(/\d{5}/)?.[0] || '';
  const inicio = texto.match(/^\s*(\d{5})\b/)?.[1] || '';
  const resto = inicio ? texto.replace(/^\s*\d{5}\b/, '') : texto;
  const interno = resto.match(/\b(\d{5})\b/)?.[1] || '';
  if (interno && inicio && interno !== inicio) return interno;
  if (interno) return interno;
  return pedido || inicio || '';
}

function consultasDeDireccion(address, { colonia, ciudad, estado, codigo_postal } = {}) {
  const cp = cpDeDireccion(address, codigo_postal);
  const limpio = normalizarDireccionMx(sinLugarAjeno(address, cp));
  const real = estadoDeCiudad(ciudad, estado);
  const coloniaLimpia = colonia && !(fold(address).includes(fold(colonia)) && !fold(limpio).includes(fold(colonia))) ? colonia : '';
  const coloniaEnTexto = coloniaLimpia && fold(limpio).includes(fold(coloniaLimpia)) ? '' : coloniaLimpia;
  const piezas = [cp, coloniaEnTexto, limpio, ciudad, real, 'México']
    .map((parte) => String(parte || '').trim())
    .filter(Boolean);
  const query = [...new Set(piezas)].join(', ');
  return query ? [query] : [];
}

function partesDeComponentes(components) {
  const de = (tipo) => components?.find((c) => (c.types || []).includes(tipo))?.long_name || '';
  return {
    calle: de('route'),
    numero: de('street_number'),
    colonia: de('neighborhood') || de('sublocality_level_1') || de('sublocality') || de('administrative_area_level_3'),
    codigo_postal: de('postal_code'),
  };
}

const TIPOS_CALLE = new Set(['route', 'street_address', 'premise']);
const TIPOS_COLONIA = new Set(['neighborhood', 'sublocality', 'sublocality_level_1']);

function sugerenciasDeResultados(results, { ciudad, estado, tipo } = {}) {
  const vistas = new Set();
  const out = [];
  for (const result of results || []) {
    if (ciudad && !fold(result.formatted_address).includes(fold(ciudad))) continue;
    if (!cabeEnCiudad(result.formatted_address, ciudad, estado)) continue;
    if (esSoloCiudad(result.formatted_address)) continue;
    const types = result.types || [];
    if (tipo === 'colonia' && !types.some((t) => TIPOS_COLONIA.has(t))) continue;
    if (tipo === 'calle' && !types.some((t) => TIPOS_CALLE.has(t))) continue;
    const partes = partesDeComponentes(result.address_components);
    const texto = tipo === 'colonia'
      ? (partes.colonia || result.formatted_address)
      : tipo === 'calle'
        ? ([partes.calle, partes.numero].filter(Boolean).join(' ') || result.formatted_address)
        : result.formatted_address;
    const clave = fold(texto);
    if (!clave || vistas.has(clave)) continue;
    vistas.add(clave);
    const lat = Number(result.geometry?.location?.lat);
    const lng = Number(result.geometry?.location?.lng);
    out.push({
      texto,
      formatted_address: result.formatted_address,
      ...partes,
      lat: Number.isFinite(lat) ? lat : null,
      lng: Number.isFinite(lng) ? lng : null,
      place_id: result.place_id || null,
      geocode_precision: result.geometry?.location_type || null,
    });
    if (out.length >= 5) break;
  }
  return out;
}

function pinDeResultado(result) {
  const lat = Number(result?.geometry?.location?.lat);
  const lng = Number(result?.geometry?.location?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const geocode_precision = result.geometry?.location_type || null;
  return {
    lat,
    lng,
    formatted_address: result.formatted_address,
    types: result.types || [],
    place_id: result.place_id || null,
    geocode_precision,
    aproximado: !PRECISO.has(geocode_precision),
  };
}

function rankPin(punto) {
  const types = punto.types || [];
  let tipo = 20;
  for (const t of types) {
    if (RANK_TIPO[t] != null) tipo = Math.min(tipo, RANK_TIPO[t]);
  }
  const prec = { ROOFTOP: 0, RANGE_INTERPOLATED: 1, GEOMETRIC_CENTER: 2, APPROXIMATE: 3 }[punto.geocode_precision] ?? 4;
  return tipo * 10 + prec;
}

function elegirMejor(results) {
  const pins = (results || []).map(pinDeResultado).filter(Boolean);
  pins.sort((a, b) => rankPin(a) - rankPin(b));
  return pins[0] || null;
}

function pinAceptable(punto, bodega) {
  if (!punto || !esPinUtil({ ...punto, aproximado: false })) return false;
  if (!PRECISO.has(punto.geocode_precision)) return false;
  if (bodega && kmHaversine(punto, bodega) > RADIO_KM) return false;
  return true;
}

function pinDeCalle(punto, bodega) {
  if (!punto || !esPinUtil({ ...punto, aproximado: false })) return false;
  if (punto.geocode_precision !== 'GEOMETRIC_CENTER') return false;
  const types = punto.types || [];
  if (!types.some((tipo) => tipo === 'route' || tipo === 'street_address' || tipo === 'premise' || tipo === 'establishment')) return false;
  if (bodega && kmHaversine(punto, bodega) > RADIO_KM) return false;
  return true;
}

function pinDeColonia(punto, bodega, colonia) {
  if (!punto || punto.lat == null || punto.lng == null) return false;
  if (esSoloCiudad(punto.formatted_address)) return false;
  if (cercaDe(punto, bodega)) return false;
  const types = punto.types || [];
  if (!types.some((tipo) => tipo === 'neighborhood' || tipo === 'sublocality' || tipo === 'sublocality_level_1')) return false;
  if (bodega && kmHaversine(punto, bodega) > RADIO_KM) return false;
  const nombre = fold(colonia).trim();
  if (nombre && !fold(punto.formatted_address).includes(nombre)) return false;
  return true;
}

function calleSinNumero(formatted, piezas) {
  const calles = piezas?.calles || [];
  if (!calles.length) return false;
  const hay = fold(formatted);
  return calles.some((calle) => hay.includes(calle));
}

function coordsDe(data) {
  return elegirMejor(data?.status === 'OK' ? data.results : []);
}

function primeroQueSirve(results, sirve) {
  const pins = (results || []).map(pinDeResultado).filter(Boolean);
  pins.sort((a, b) => rankPin(a) - rankPin(b));
  return pins.find((punto) => sirve(punto)) || null;
}

async function resolverDireccion({ address, ciudad, colonia, codigo_postal, estado, bodega } = {}, apiKey, httpGet) {
  const ancla = bodegaDe(bodega);
  const bounds = boundsDe(ancla);
  const real = estadoDeCiudad(ciudad, estado);
  const cp = cpDeDireccion(address, codigo_postal);
  const addressLimpia = sinLugarAjeno(address, cp);
  const extra = { codigo_postal: cp, bounds };
  const piezas = piezasDeDireccion(addressLimpia, ciudad);
  const sirve = (punto, exigirCp) => Boolean(
    punto
    && cabeEnCiudad(punto.formatted_address, ciudad, real)
    && (!exigirCp || traeCodigoPostal(punto.formatted_address, cp))
    && pinAceptable(punto, ancla)
    && resultadoTraeCalle(punto.formatted_address, piezas),
  );
  const sirveCalle = (punto) => Boolean(
    punto
    && cabeEnCiudad(punto.formatted_address, ciudad, real)
    && pinDeCalle(punto, ancla)
    && (resultadoTraeCalle(punto.formatted_address, piezas) || calleSinNumero(punto.formatted_address, piezas)),
  );
  const coloniaLimpia = colonia && !(fold(address).includes(fold(colonia)) && !fold(addressLimpia).includes(fold(colonia))) ? colonia : '';
  const queries = consultasDeDireccion(addressLimpia, { colonia: coloniaLimpia, ciudad, estado: real, codigo_postal: cp });
  const sirveColonia = (punto) => Boolean(
    punto
    && cabeEnCiudad(punto.formatted_address, ciudad, real)
    && pinDeColonia(punto, ancla, coloniaLimpia || colonia),
  );
  for (const query of queries) {
    const best = primeroQueSirve((await callGeocodeApi(query, apiKey, extra, httpGet)).results, (punto) => sirve(punto, true));
    if (best) return { ...best, aproximado: false };
  }
  // shortcut: el filtro postal a veces devuelve el centro de la calle; sin él vuelve el pin de azotea
  if (cp) {
    const sinPostal = { bounds };
    for (const query of queries) {
      const best = primeroQueSirve(
        (await callGeocodeApi(query, apiKey, sinPostal, httpGet)).results,
        (punto) => sirve(punto, false),
      );
      if (best) return { ...best, aproximado: false };
    }
  }
  // shortcut: sin número de azotea, el centro de la calle dentro de la ciudad sí se dibuja
  for (const query of queries) {
    const best = primeroQueSirve(
      (await callGeocodeApi(query, apiKey, { bounds }, httpGet)).results,
      sirveCalle,
    );
    if (best) return { ...best, aproximado: false };
  }
  // shortcut: sin calle, el centro de la colonia en la ciudad sí entra al mapa y al ruteo
  const consultasColonia = coloniaLimpia
    ? [...queries, [coloniaLimpia, ciudad, real, 'México'].filter(Boolean).join(', ')]
    : queries;
  for (const query of consultasColonia) {
    const best = primeroQueSirve(
      (await callGeocodeApi(query, apiKey, { bounds }, httpGet)).results,
      sirveColonia,
    );
    if (best) {
      return {
        ...best,
        geocode_precision: 'GEOMETRIC_CENTER',
        aproximado: false,
      };
    }
  }
  const busqueda = queries[0] || '';
  const places = await callPlacesTextSearch(busqueda, apiKey, ancla, httpGet);
  const placePin = elegirMejor(places?.results);
  if (
    placePin
    && cabeEnCiudad(placePin.formatted_address, ciudad, real)
    && esPinUtil({ ...placePin, aproximado: false })
    && (!ancla || kmHaversine(placePin, ancla) <= RADIO_KM)
    && resultadoTraeCalle(placePin.formatted_address, piezas)
  ) {
    return {
      ...placePin,
      geocode_precision: PRECISO.has(placePin.geocode_precision) ? placePin.geocode_precision : 'RANGE_INTERPOLATED',
      aproximado: false,
    };
  }
  return null;
}

function isStreetFound(formattedAddress, searchedAddress) {
  const parts = String(formattedAddress || '').split(',').map(s => s.trim()).filter(Boolean);
  if (parts.length <= 2) return false;
  const first = parts[0];
  if (/^\d{5}(\s|$)/.test(first)) return false;
  if (parts.length <= 3 && !/\d/.test(first)) return false;
  const head = first.toLowerCase();
  const streetPrefixes = ['c.', 'av.', 'calle', 'blvd', 'boulevard', 'privada', 'priv.', 'prolongación', 'prol.', 'andador', 'cerrada', 'calzada'];
  if (streetPrefixes.some((prefix) => head.startsWith(prefix))) return true;
  if (/\d/.test(first) && /[a-záéíóúñ]/i.test(first)) return true;
  if (searchedAddress && formattedAddress.toLowerCase().includes(String(searchedAddress).toLowerCase())) return true;
  // Colonia + CP + ciudad + estado: Google sí ubicó, no es el centro de la ciudad.
  if (parts.length >= 4) return true;
  return false;
}

function esDomicilio(punto, estado, ciudad) {
  if (!esPinUtil(punto)) return false;
  return cabeEnCiudad(punto.formatted_address, ciudad, estado);
}

async function anclaDeCiudad({ fkid_ciudad, ciudad } = {}, apiKey) {
  const { City } = require('../../models');
  const attrs = ['id', 'nombre', 'departamento', 'direccion_operaciones', 'codigo_postal_operaciones'];
  let row = null;
  if (fkid_ciudad) row = await City.findByPk(fkid_ciudad, { attributes: attrs });
  if (!row && ciudad) {
    row = await City.findOne({
      where: { nombre: ciudad, baja_logica: false },
      attributes: attrs,
    });
  }
  if (!row) return { nombre: ciudad || null, bodega: null, faltaBodega: false };
  if (!row.direccion_operaciones) return { nombre: row.nombre, bodega: null, faltaBodega: true };
  const { coordsBodegaRuta } = require('./google');
  const bodega = await coordsBodegaRuta({ ciudad: row, fkid_ciudad: row.id }, { apiKey });
  return { nombre: row.nombre, bodega, faltaBodega: !bodega };
}

class MapsController {
  // Geocodificar una dirección
  async geocodeAddress(req, res, next) {
    try {
      const { address, ciudad, codigo_postal, colonia, estado, fkid_ciudad } = req.body;

      if (!address) {
        return res.status(400).json({
          success: false,
          message: 'La dirección es requerida'
        });
      }

      if (await mapsApagada()) {
        return res.status(503).json({
          success: false,
          message: 'Google Maps está apagado',
        });
      }

      const apiKey = process.env.GOOGLE_MAPS_API_KEY;
      if (!apiKey) {
        return res.status(500).json({
          success: false,
          message: 'Google Maps API Key no configurada en el servidor'
        });
      }

      const ancla = (fkid_ciudad || ciudad)
        ? await anclaDeCiudad({ fkid_ciudad, ciudad }, apiKey)
        : { nombre: ciudad, bodega: null, faltaBodega: false };
      if (ancla.faltaBodega) {
        return res.status(422).json({ success: false, message: AVISO_SIN_UBICAR });
      }
      const ciudadNombre = ancla.nombre || ciudad;
      const bodega = ancla.bodega;

      const punto = await resolverDireccion({ address, ciudad: ciudadNombre, colonia, codigo_postal, estado, bodega }, apiKey);
      if (punto && !cabeEnCiudad(punto.formatted_address, ciudadNombre, estado)) {
        return res.status(422).json({
          success: false,
          message: estado ? `Esa dirección no está en ${estado}. Comunícate a soporte para confirmarla.` : AVISO_SIN_UBICAR,
        });
      }
      if (punto) {
        return res.json({
          success: true,
          data: punto
        });
      }

      return res.status(422).json({
        success: false,
        message: AVISO_SIN_UBICAR,
      });
    } catch (error) {
      log.error('Error geocodificando dirección', { message: error.message, stack: error.stack });
      next(error);
    }
  }

  async sugerirDireccion(req, res, next) {
    try {
      const q = String(req.body.q || '').trim();
      const { ciudad, estado, tipo } = req.body;
      if (q.length < 3) {
        return res.status(400).json({ success: false, message: 'Escribe al menos 3 letras' });
      }
      if (await mapsApagada()) {
        return res.status(503).json({ success: false, message: 'Google Maps está apagado' });
      }
      const apiKey = process.env.GOOGLE_MAPS_API_KEY;
      if (!apiKey) {
        return res.status(500).json({ success: false, message: 'Google Maps API Key no configurada en el servidor' });
      }
      const query = [q, ciudad, estado, 'México'].filter(Boolean).join(', ');
      let data = await callGeocodeApi(query, apiKey);
      let rows = sugerenciasDeResultados(data?.status === 'OK' ? data.results : [], { ciudad, estado, tipo });
      if (tipo === 'colonia' && !rows.length) {
        data = await callGeocodeApi(['Colonia', q, ciudad, estado, 'México'].filter(Boolean).join(', '), apiKey);
        rows = sugerenciasDeResultados(data?.status === 'OK' ? data.results : [], { ciudad, estado, tipo });
      }
      return res.json({ success: true, data: rows });
    } catch (error) {
      log.error('Error sugiriendo dirección', { message: error.message, stack: error.stack });
      next(error);
    }
  }

  // Calcular matriz de distancias
  async calculateDistanceMatrix(req, res, next) {
    try {
      const { origins, destinations } = req.body;

      if (!origins || !destinations) {
        return res.status(400).json({
          success: false,
          message: 'Los orígenes y destinos son requeridos'
        });
      }

      if (!Array.isArray(origins) || !Array.isArray(destinations)) {
        return res.status(400).json({
          success: false,
          message: 'Los orígenes y destinos deben ser arrays'
        });
      }

      if (await mapsApagada()) {
        return res.status(503).json({
          success: false,
          message: 'Google Maps está apagado',
        });
      }

      const apiKey = process.env.GOOGLE_MAPS_API_KEY;
      if (!apiKey) {
        return res.status(500).json({
          success: false,
          message: 'Google Maps API Key no configurada en el servidor'
        });
      }

      const totalOrigins = origins.length;
      const totalDestinations = destinations.length;

      if (totalOrigins === 0 || totalDestinations === 0) {
        return res.status(400).json({
          success: false,
          message: 'Los orígenes y destinos no pueden estar vacíos'
        });
      }

      // Google impone un límite de elementos (origins * destinations) por petición.
      // Usamos un límite conservador de 100 elementos y troceamos origins en chunks.
      const MAX_ELEMENTS_PER_REQUEST = 100;
      const maxOriginsPerChunk = Math.max(
        1,
        Math.floor(MAX_ELEMENTS_PER_REQUEST / totalDestinations)
      );

      const allOriginAddresses = [];
      let destinationAddresses = null;
      const fullMatrix = [];

      for (let start = 0; start < totalOrigins; start += maxOriginsPerChunk) {
        const end = Math.min(start + maxOriginsPerChunk, totalOrigins);
        const originsChunk = origins.slice(start, end);

        const originsStr = originsChunk.map(c => `${c.lat},${c.lng}`).join('|');
        const destinationsStr = destinations.map(c => `${c.lat},${c.lng}`).join('|');

        const response = await axios.get(
          `https://maps.googleapis.com/maps/api/distancematrix/json`,
          {
            params: {
              origins: originsStr,
              destinations: destinationsStr,
              key: apiKey,
              units: 'metric'
            }
          }
        );

        if (response.data.status !== 'OK') {
          return res.status(400).json({
            success: false,
            message: `Error de Google Maps: ${response.data.status}`,
            error: response.data.error_message
          });
        }

        if (!destinationAddresses) {
          destinationAddresses = response.data.destination_addresses;
        }

        allOriginAddresses.push(...response.data.origin_addresses);

        const chunkMatrix = response.data.rows.map(row =>
          row.elements.map(element => ({
            distance: element.status === 'OK' ? element.distance.value / 1000 : null, // en km
            duration: element.status === 'OK' ? element.duration.value / 60 : null, // en minutos
            status: element.status
          }))
        );

        fullMatrix.push(...chunkMatrix);
      }

      return res.json({
        success: true,
        data: {
          matrix: fullMatrix,
          origin_addresses: allOriginAddresses,
          destination_addresses: destinationAddresses
        }
      });
    } catch (error) {
      log.error('Error calculando matriz de distancias', { message: error.message, stack: error.stack });
      next(error);
    }
  }

  // Geocodificar múltiples direcciones
  async geocodeMultipleAddresses(req, res, next) {
    try {
      if (await mapsApagada()) {
        return res.status(503).json({
          success: false,
          message: 'Google Maps está apagado',
        });
      }
      const { addresses } = req.body;

      if (!addresses || !Array.isArray(addresses)) {
        return res.status(400).json({
          success: false,
          message: 'Las direcciones deben ser un array'
        });
      }

      const apiKey = process.env.GOOGLE_MAPS_API_KEY;
      if (!apiKey) {
        return res.status(500).json({
          success: false,
          message: 'Google Maps API Key no configurada en el servidor'
        });
      }

      // Geocodificar todas las direcciones en paralelo
      const geocodePromises = addresses.map(async (addressData) => {
        const addressKey = typeof addressData === 'string' ? addressData : addressData.address;
        try {
          const address = typeof addressData === 'string' ? addressData : addressData.address;
          const ciudad = typeof addressData === 'object' ? addressData.ciudad : undefined;
          const fkid_ciudad = typeof addressData === 'object' ? addressData.fkid_ciudad : undefined;
          const codigo_postal = typeof addressData === 'object' ? addressData.codigo_postal : undefined;
          const colonia = typeof addressData === 'object' ? addressData.colonia : undefined;
          const estado = typeof addressData === 'object' ? addressData.estado : undefined;
          const ancla = (fkid_ciudad || ciudad)
            ? await anclaDeCiudad({ fkid_ciudad, ciudad }, apiKey)
            : { nombre: ciudad, bodega: null, faltaBodega: false };
          if (ancla.faltaBodega) {
            return { address: addressKey, success: false, error: AVISO_SIN_UBICAR };
          }

          const punto = await resolverDireccion({
            address,
            ciudad: ancla.nombre || ciudad,
            colonia,
            codigo_postal,
            estado,
            bodega: ancla.bodega,
          }, apiKey);
          if (!punto) {
            return { address: addressKey, success: false, error: AVISO_SIN_UBICAR };
          }
          return {
            address: addressKey,
            success: true,
            lat: punto.lat,
            lng: punto.lng,
            formatted_address: punto.formatted_address,
            aproximado: punto.aproximado,
          };
        } catch (error) {
          return {
            address: addressKey,
            success: false,
            error: error.message
          };
        }
      });

      const results = await Promise.all(geocodePromises);

      return res.json({
        success: true,
        data: results
      });
    } catch (error) {
      log.error('Error geocodificando direcciones múltiples', { message: error.message, stack: error.stack });
      next(error);
    }
  }
}

module.exports = new MapsController();
module.exports.direccionDeRespaldo = direccionDeRespaldo;
module.exports.resolverDireccion = resolverDireccion;
module.exports.enElEstado = enElEstado;
module.exports.cabeEnCiudad = cabeEnCiudad;
module.exports.estadoDeCiudad = estadoDeCiudad;
module.exports.dentroDeBodega = dentroDeBodega;
module.exports.traeCodigoPostal = traeCodigoPostal;
module.exports.isStreetFound = isStreetFound;
module.exports.esDomicilio = esDomicilio;
module.exports.esPinUtil = esPinUtil;
module.exports.normalizarDireccionMx = normalizarDireccionMx;
module.exports.consultasDeDireccion = consultasDeDireccion;
module.exports.elegirMejor = elegirMejor;
module.exports.pinAceptable = pinAceptable;
module.exports.pinDeColonia = pinDeColonia;
module.exports.kmHaversine = kmHaversine;
module.exports.piezasDeDireccion = piezasDeDireccion;
module.exports.claveCalle = claveCalle;
module.exports.cercaDe = cercaDe;
module.exports.resultadoTraeCalle = resultadoTraeCalle;
module.exports.sugerenciasDeResultados = sugerenciasDeResultados;
module.exports.partesDeComponentes = partesDeComponentes;
module.exports.AVISO_SIN_UBICAR = AVISO_SIN_UBICAR;

