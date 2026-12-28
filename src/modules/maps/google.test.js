const {
  decodePolyline,
  encodePolyline,
  hashParadas,
  gpsDe,
  construirTrazado,
  geocodePedido,
  pinDeClienteParaPedido,
  asegurarPolyline,
  refrescarPolylineRuta,
  tourPorTiempo,
  geometriaDeCadena,
  GPS_FRESCO_MS,
} = require('./google');

const GOOGLE_LINE = '_p~iF~ps|U_ulLnnqC_mqNvxq`@';

test('decodePolyline lee el encoded de Google', () => {
  const puntos = decodePolyline(GOOGLE_LINE);
  expect(puntos).toHaveLength(3);
  expect(puntos[0].lat).toBeCloseTo(38.5, 3);
  expect(puntos[0].lng).toBeCloseTo(-120.2, 3);
  expect(puntos[2].lat).toBeCloseTo(43.252, 3);
});

test('encodePolyline redondea el mismo trazo de Google', () => {
  const puntos = decodePolyline(GOOGLE_LINE);
  expect(decodePolyline(encodePolyline(puntos))).toEqual(puntos);
});

test('hashParadas cambia si se mueve una parada', () => {
  const a = hashParadas([{ orden: 1, lat: 24.02, lng: -104.66 }, { orden: 2, lat: 24.03, lng: -104.67 }]);
  const b = hashParadas([{ orden: 1, lat: 24.02, lng: -104.66 }, { orden: 2, lat: 24.04, lng: -104.67 }]);
  expect(a).not.toBe(b);
});

test('gpsDe marca fresco solo si la lectura es reciente', () => {
  const now = 1_700_000_000_000;
  expect(gpsDe({ lat_actual: 24, lng_actual: -104, ubicacion_at: new Date(now - 60_000) }, now).fresco).toBe(true);
  expect(gpsDe({ lat_actual: 24, lng_actual: -104, ubicacion_at: new Date(now - GPS_FRESCO_MS - 1) }, now).fresco).toBe(false);
  expect(gpsDe({ lat_actual: null, lng_actual: null })).toBe(null);
});

test('construirTrazado sirve polyline de cache y no pega HTTP', async () => {
  const httpGet = jest.fn(async () => ({ data: { status: 'OK' } }));
  const ruta = {
    id: 9,
    franja: 'manana',
    ciudad: { nombre: 'Durango' },
    fkid_repartidor: 3,
    tiempo_estimado: 12,
    distancia_estimada: 3.5,
    polyline_encoded: GOOGLE_LINE,
    polyline_hash: 'x',
    repartidor: { id: 3, lat_actual: 24.01, lng_actual: -104.65, ubicacion_at: new Date() },
    pedidos: [
      { orden_entrega: 1, estado_entrega: 'entregado', lat: 24.02, lng: -104.66, pedido: { id: 1, numero_pedido: 'P-1', direccion_entrega: 'A', cliente: { nombre_completo: 'Ana' } } },
      { orden_entrega: 2, estado_entrega: 'en_camino', lat: 24.03, lng: -104.67, pedido: { id: 2, numero_pedido: 'P-2', direccion_entrega: 'B', cliente: { nombre_completo: 'Luis' } } },
      { orden_entrega: 3, estado_entrega: 'pendiente', lat: 24.04, lng: -104.68, pedido: { id: 3, numero_pedido: 'P-3', direccion_entrega: 'C' } },
    ],
  };
  const data = await construirTrazado(ruta, { apiKey: 'k', httpGet });
  expect(httpGet).not.toHaveBeenCalled();
  expect(data.paradas).toHaveLength(3);
  expect(data.polyline).toHaveLength(3);
  expect(data.eta).toEqual({ pedido_id: 2, numero: 'P-2', minutos: 12, km: 3.5 });
  expect(data.repartidor.lat).toBe(24.01);
});

test('parada sin coords va a sin_coords sin geocode', async () => {
  const httpGet = jest.fn();
  const ruta = {
    id: 4,
    franja: 'tarde',
    pedidos: [
      { orden_entrega: 1, estado_entrega: 'pendiente', lat: null, lng: null, pedido: { id: 8, numero_pedido: 'P-8', direccion_entrega: 'Calle X' } },
    ],
  };
  const data = await construirTrazado(ruta, { apiKey: 'k', httpGet });
  expect(httpGet).not.toHaveBeenCalled();
  expect(data.paradas).toEqual([]);
  expect(data.sin_coords).toEqual([{ pedido_id: 8, direccion: 'Calle X' }]);
  expect(data.polyline).toEqual([]);
  expect(data.eta).toBe(null);
});

test('geocodePedido skipCache ignora coords pegadas al GPS', async () => {
  const resolverDireccion = jest.fn(async () => ({ lat: 24.05, lng: -104.70, formatted_address: 'Calle 1, Durango' }));
  const punto = await geocodePedido({
    direccion_entrega: 'Calle 1',
    lat: 24.0277,
    lng: -104.6532,
    cliente: { lat: 24.0277, lng: -104.6532, direccion_geo: 'calle 1', update: jest.fn() },
  }, { mapsApagada: false, skipCache: true, apiKey: 'k', resolver: { resolverDireccion } });
  expect(punto).toEqual({ lat: 24.05, lng: -104.70 });
  expect(resolverDireccion).toHaveBeenCalled();
});

test('pinDeClienteParaPedido no presta el pin si la dirección es otra', () => {
  const { pinPrestado } = require('./google');
  const cliente = {
    lat: 24.02,
    lng: -104.66,
    direccion_entrega: 'Chedraui Blvd. Domingo Arrieta',
    direccion_geo: 'calle alamos 101',
  };
  expect(pinDeClienteParaPedido({
    direccion_entrega: 'Chedraui Blvd. Domingo Arrieta',
    cliente,
  })).toEqual({ lat: 24.02, lng: -104.66 });
  const nazas = { direccion_entrega: 'Av. Nazas, Teresa de Calcuta 300', cliente };
  expect(pinDeClienteParaPedido(nazas)).toBeNull();
  expect(pinPrestado(nazas, { lat: 24.02, lng: -104.66 })).toBe(true);
  expect(pinPrestado({ direccion_entrega: 'Chedraui Blvd. Domingo Arrieta', cliente }, { lat: 24.02, lng: -104.66 })).toBe(false);
});

test('geocodePedido no pega API si el cliente ya tiene coords', async () => {
  const resolverDireccion = jest.fn();
  const punto = await geocodePedido({
    direccion_entrega: 'Calle 1',
    cliente: { lat: 24.02, lng: -104.66, direccion_geo: 'calle 1', direccion_entrega: 'Calle 1' },
  }, { mapsApagada: false, resolver: { resolverDireccion }, Pedido: { findOne: async () => null } });
  expect(punto).toEqual({ lat: 24.02, lng: -104.66 });
  expect(resolverDireccion).not.toHaveBeenCalled();
});

test('geocodePedido vuelve a pedir el pin si no trae la calle', async () => {
  const update = jest.fn(async (patch) => Object.assign(pedido, patch));
  const pedido = {
    direccion_entrega: 'Calle eucalipto #247 fraccionamiento nuevo Durango III Cp 34162',
    lat: 24.018674,
    lng: -104.702359,
    geocode_precision: 'ROOFTOP',
    coordenadas_verificadas: true,
    update,
  };
  const resolverDireccion = jest.fn(async () => ({
    lat: 24.027,
    lng: -104.655,
    place_id: 'eucalipto',
    geocode_precision: 'ROOFTOP',
  }));
  const punto = await geocodePedido(pedido, {
    mapsApagada: false,
    apiKey: 'k',
    resolver: { resolverDireccion },
    Pedido: { findOne: jest.fn() },
  });
  expect(resolverDireccion).toHaveBeenCalled();
  expect(punto).toEqual({ lat: 24.027, lng: -104.655 });
  expect(pedido.pin_calle).toMatch(/eucalipto/);
});

test('geocodePedido usa ROOFTOP del pedido y no llama API', async () => {
  const resolverDireccion = jest.fn();
  const punto = await geocodePedido({
    direccion_entrega: 'Calle 1',
    lat: 24.011,
    lng: -104.651,
    geocode_precision: 'ROOFTOP',
    coordenadas_verificadas: true,
  }, { mapsApagada: false, resolver: { resolverDireccion }, Pedido: { findOne: jest.fn() } });
  expect(punto).toEqual({ lat: 24.011, lng: -104.651 });
  expect(resolverDireccion).not.toHaveBeenCalled();
});

test('geocodePedido reusa pedido verificado de la misma dirección', async () => {
  const resolverDireccion = jest.fn();
  const Pedido = { findOne: jest.fn(async () => ({ lat: 24.01, lng: -104.65, place_id: 'x', geocode_precision: 'ROOFTOP' })) };
  const pedido = { id: 9, direccion_entrega: 'Calle 1', update: jest.fn() };
  const punto = await geocodePedido(pedido, { mapsApagada: false, resolver: { resolverDireccion }, Pedido });
  expect(punto).toEqual({ lat: 24.01, lng: -104.65 });
  expect(resolverDireccion).not.toHaveBeenCalled();
});

test('asegurarPolyline con el mismo hash no llama Directions', async () => {
  const httpGet = jest.fn();
  const paradas = [{ orden: 1, lat: 24.02, lng: -104.66 }, { orden: 2, lat: 24.03, lng: -104.67 }];
  const hash = hashParadas(paradas);
  const ruta = { polyline_hash: hash, polyline_encoded: GOOGLE_LINE, distancia_estimada: 2, tiempo_estimado: 8 };
  const geo = await asegurarPolyline(ruta, paradas, 'k', httpGet, { mapsApagada: false });
  expect(httpGet).not.toHaveBeenCalled();
  expect(geo.cached).toBe(true);
  expect(geo.puntos).toHaveLength(3);
});

test('OVER_QUERY_LIMIT borra la polyline para trazar los pines en el orden actual', async () => {
  const httpGet = jest.fn(async () => ({ data: { status: 'OVER_QUERY_LIMIT' } }));
  const update = jest.fn();
  const ruta = { polyline_encoded: 'old', polyline_hash: null, update };
  const geo = await asegurarPolyline(
    ruta,
    [{ orden: 1, lat: 24.02, lng: -104.66 }, { orden: 2, lat: 24.03, lng: -104.67 }],
    'k',
    httpGet,
    { mapsApagada: false },
  );
  expect(geo.encoded).toBe('');
  expect(update).toHaveBeenCalledWith({ polyline_encoded: '' });
});

test('hash con polyline vacía vuelve a pedir Directions', async () => {
  const httpGet = jest.fn(async () => ({
    data: {
      status: 'OK',
      routes: [{ overview_polyline: { points: GOOGLE_LINE }, legs: [{ distance: { value: 1200 }, duration: { value: 180 } }] }],
    },
  }));
  const paradas = [{ orden: 1, lat: 24.02, lng: -104.66 }, { orden: 2, lat: 24.03, lng: -104.67 }];
  const ruta = {
    polyline_hash: hashParadas(paradas),
    polyline_encoded: '',
    update: jest.fn(async (patch) => Object.assign(ruta, patch)),
  };
  const geo = await asegurarPolyline(ruta, paradas, 'k', httpGet, { mapsApagada: false });
  expect(httpGet).toHaveBeenCalled();
  expect(geo.encoded).toBe(GOOGLE_LINE);
  expect(geo.minutos).toBe(3);
});

test('geocodePedido no persiste un pin aproximado', async () => {
  const update = jest.fn();
  const punto = await geocodePedido({
    direccion_entrega: 'Durango',
    cliente: { lat: null, lng: null, update },
  }, {
    mapsApagada: false,
    skipCache: true,
    apiKey: 'k',
    resolver: {
      resolverDireccion: async () => ({
        lat: 24.0277,
        lng: -104.6532,
        formatted_address: 'Durango, México',
        aproximado: true,
      }),
    },
  });
  expect(punto).toBeNull();
  expect(update).not.toHaveBeenCalled();
});

test('refrescarPolylineRuta traza sin repartidor', async () => {
  const httpGet = jest.fn(async () => ({
    data: {
      status: 'OK',
      routes: [{ overview_polyline: { points: GOOGLE_LINE }, legs: [{ distance: { value: 1200 }, duration: { value: 180 } }] }],
    },
  }));
  const ruta = {
    id: 11,
    fkid_repartidor: null,
    pedidos: [
      { orden_entrega: 1, lat: 24.02, lng: -104.66 },
      { orden_entrega: 2, lat: 24.03, lng: -104.67 },
    ],
    update: jest.fn(async (patch) => Object.assign(ruta, patch)),
  };
  const geo = await refrescarPolylineRuta(ruta, { apiKey: 'k', httpGet });
  expect(httpGet).toHaveBeenCalled();
  expect(ruta.polyline_encoded).toBe(GOOGLE_LINE);
  expect(geo.minutos).toBe(3);
  expect(geo.km).toBe(1.2);
});

test('con regresa_bodega el destino de Directions es la bodega', async () => {
  const httpGet = jest.fn(async () => ({
    data: {
      status: 'OK',
      routes: [{ overview_polyline: { points: GOOGLE_LINE }, legs: [{ distance: { value: 1200 }, duration: { value: 180 } }] }],
    },
  }));
  const ruta = {
    id: 12,
    regresa_bodega: true,
    pedidos: [
      { orden_entrega: 1, lat: 24.02, lng: -104.66 },
      { orden_entrega: 2, lat: 24.03, lng: -104.67 },
    ],
    update: jest.fn(async (patch) => Object.assign(ruta, patch)),
  };
  await refrescarPolylineRuta(ruta, { apiKey: 'k', httpGet, bodega: { lat: 24.01, lng: -104.65 } });
  const params = httpGet.mock.calls[0][1].params;
  expect(params.origin).toBe('24.01,-104.65');
  expect(params.destination).toBe('24.01,-104.65');
  expect(params.waypoints).toBe('24.02,-104.66|24.03,-104.67');
});

test('un pin guardado a miles de km no entra a la polyline', async () => {
  const httpGet = jest.fn();
  const ruta = {
    id: 23,
    ciudad: { nombre: 'Durango' },
    polyline_encoded: GOOGLE_LINE,
    polyline_hash: 'x',
    pedidos: [
      { orden_entrega: 1, estado_entrega: 'pendiente', lat: 24.02, lng: -104.66, pedido: { id: 1, numero_pedido: 'P-1', direccion_entrega: 'A' } },
      { orden_entrega: 2, estado_entrega: 'pendiente', lat: 43.37, lng: -8.4, pedido: { id: 2, numero_pedido: 'P-2', direccion_entrega: 'Durango, España' } },
    ],
  };
  const data = await construirTrazado(ruta, {
    apiKey: 'k',
    httpGet,
    bodega: { lat: 24.0277, lng: -104.6532 },
  });
  expect(httpGet).not.toHaveBeenCalled();
  expect(data.paradas.map((parada) => parada.pedido_id)).toEqual([1]);
  expect(data.sin_coords).toEqual([{ pedido_id: 2, direccion: 'Durango, España' }]);
});

test('si la bodega no se ubica, no se inventa un pin', async () => {
  const httpGet = jest.fn(async (url) => {
    if (String(url).includes('geocode')) {
      return { data: { status: 'OK', results: [{ geometry: { location: { lat: 24.01, lng: -104.65 } } }] } };
    }
    return {
      data: {
        status: 'OK',
        routes: [{ overview_polyline: { points: GOOGLE_LINE }, legs: [{ distance: { value: 1200 }, duration: { value: 180 } }] }],
      },
    };
  });
  const ruta = {
    id: 14,
    regresa_bodega: true,
    ciudad: { nombre: 'Durango', departamento: 'Durango', direccion_operaciones: 'Calle Bodega 10' },
    pedidos: [
      { orden_entrega: 1, lat: 24.02, lng: -104.66 },
      { orden_entrega: 2, lat: 24.03, lng: -104.67 },
    ],
    update: jest.fn(async (patch) => Object.assign(ruta, patch)),
  };
  await refrescarPolylineRuta(ruta, {
    apiKey: 'k',
    httpGet,
    resolver: { resolverDireccion: async () => null },
  });
  const dir = httpGet.mock.calls.find((call) => String(call[0]).includes('directions'));
  expect(httpGet.mock.calls.some((call) => String(call[0]).includes('geocode'))).toBe(false);
  expect(dir[1].params.origin).toBe('24.02,-104.66');
  expect(dir[1].params.destination).toBe('24.03,-104.67');
  expect(dir[1].params.waypoints).toBeUndefined();
});

test('tourPorTiempo reordena con waypoint_order y suma los legs', async () => {
  const httpGet = jest.fn(async () => ({
    data: {
      status: 'OK',
      routes: [{
        overview_polyline: { points: GOOGLE_LINE },
        waypoint_order: [1, 0],
        legs: [
          { distance: { value: 1000 }, duration: { value: 120 } },
          { distance: { value: 2000 }, duration: { value: 180 } },
          { distance: { value: 500 }, duration: { value: 60 } },
        ],
      }],
    },
  }));
  const tour = await tourPorTiempo({
    origen: { lat: 24, lng: -104 },
    paradas: [
      { id: 'A', lat: 24.1, lng: -104.1 },
      { id: 'B', lat: 24.2, lng: -104.2 },
    ],
    regresaBodega: true,
  }, 'k', httpGet, { mapsApagada: false });
  expect(tour.chain).toEqual(['B', 'A']);
  expect(tour.minutos).toBe(6);
  expect(tour.km).toBe(3.5);
  expect(httpGet.mock.calls[0][1].params.waypoints).toBe('optimize:true|24.1,-104.1|24.2,-104.2');
});

test('tourPorTiempo sin regreso sigue el orden de Google y quita el leg de vuelta', async () => {
  const httpGet = jest.fn(async () => ({
    data: {
      status: 'OK',
      routes: [{
        overview_polyline: { points: GOOGLE_LINE },
        waypoint_order: [1, 0],
        legs: [
          { distance: { value: 800 }, duration: { value: 60 } },
          { distance: { value: 400 }, duration: { value: 60 } },
          { distance: { value: 200 }, duration: { value: 30 } },
        ],
      }],
    },
  }));
  const tour = await tourPorTiempo({
    origen: { lat: 24, lng: -104 },
    paradas: [
      { id: 'cerca', lat: 24.01, lng: -104.01 },
      { id: 'oeste', lat: 24.02, lng: -104.3 },
    ],
    regresaBodega: false,
  }, 'k', httpGet, { mapsApagada: false });
  expect(tour.chain).toEqual(['oeste', 'cerca']);
  expect(tour.minutos).toBe(2);
  expect(tour.km).toBe(1.2);
  expect(httpGet.mock.calls[0][1].params.destination).toBe('24,-104');
  expect(httpGet.mock.calls[0][1].params.waypoints).toBe('optimize:true|24.01,-104.01|24.02,-104.3');
});

test('geometriaDeCadena pide Directions de esa cadena y suma los legs', async () => {
  const httpGet = jest.fn(async () => ({
    data: {
      status: 'OK',
      routes: [{
        overview_polyline: { points: GOOGLE_LINE },
        legs: [
          { distance: { value: 1000 }, duration: { value: 120 } },
          { distance: { value: 2500 }, duration: { value: 240 } },
        ],
      }],
    },
  }));
  const geo = await geometriaDeCadena({
    origen: { lat: 24, lng: -104 },
    paradas: [
      { id: 'A', lat: 24.1, lng: -104.1 },
      { id: 'B', lat: 24.2, lng: -104.2 },
    ],
    chain: ['B', 'A'],
    regresaBodega: false,
  }, 'k', httpGet, { mapsApagada: false });
  expect(geo.minutos).toBe(6);
  expect(geo.km).toBe(3.5);
  expect(httpGet.mock.calls[0][1].params.origin).toBe('24,-104');
  expect(httpGet.mock.calls[0][1].params.destination).toBe('24.1,-104.1');
  expect(httpGet.mock.calls[0][1].params.waypoints).toBe('24.2,-104.2');
});

test('sin regresa_bodega el destino de Directions es la última parada', async () => {
  const httpGet = jest.fn(async () => ({
    data: {
      status: 'OK',
      routes: [{ overview_polyline: { points: GOOGLE_LINE }, legs: [{ distance: { value: 1200 }, duration: { value: 180 } }] }],
    },
  }));
  const ruta = {
    id: 13,
    pedidos: [
      { orden_entrega: 1, lat: 24.02, lng: -104.66 },
      { orden_entrega: 2, lat: 24.03, lng: -104.67 },
    ],
    update: jest.fn(async (patch) => Object.assign(ruta, patch)),
  };
  await refrescarPolylineRuta(ruta, { apiKey: 'k', httpGet, bodega: { lat: 24.01, lng: -104.65 } });
  const params = httpGet.mock.calls[0][1].params;
  expect(params.origin).toBe('24.01,-104.65');
  expect(params.destination).toBe('24.03,-104.67');
  expect(params.waypoints).toBe('24.02,-104.66');
});

test('asegurarPolyline parte Directions si hay más de 25 waypoints', async () => {
  const httpGet = jest.fn(async () => ({
    data: {
      status: 'OK',
      routes: [{ overview_polyline: { points: GOOGLE_LINE }, legs: [{ distance: { value: 1200 }, duration: { value: 180 } }] }],
    },
  }));
  const paradas = Array.from({ length: 28 }, (_, i) => ({
    orden: i + 1,
    lat: 24.02 + i * 0.001,
    lng: -104.66 - i * 0.001,
  }));
  const ruta = { polyline_encoded: '', polyline_hash: null, update: jest.fn(async (patch) => Object.assign(ruta, patch)) };
  const geo = await asegurarPolyline(ruta, paradas, 'k', httpGet, { mapsApagada: false });
  expect(httpGet.mock.calls.length).toBeGreaterThan(1);
  expect(geo.encoded).toBeTruthy();
  expect(geo.puntos.length).toBeGreaterThan(2);
  expect(ruta.polyline_encoded).toBe(geo.encoded);
});

test('geocodePedido y asegurarPolyline no llaman HTTP si Maps está apagado', async () => {
  const resolverDireccion = jest.fn();
  const httpGet = jest.fn();
  await expect(geocodePedido({
    direccion_entrega: 'Calle nueva 9',
    cliente: { lat: null, lng: null, update: jest.fn() },
  }, { mapsApagada: true, resolver: { resolverDireccion }, apiKey: 'k' })).resolves.toBeNull();
  expect(resolverDireccion).not.toHaveBeenCalled();

  const ruta = { polyline_encoded: null, polyline_hash: null, update: jest.fn() };
  await asegurarPolyline(ruta, [{ orden: 1, lat: 24.02, lng: -104.66 }, { orden: 2, lat: 24.03, lng: -104.67 }], 'k', httpGet, { mapsApagada: true });
  expect(httpGet).not.toHaveBeenCalled();
});
