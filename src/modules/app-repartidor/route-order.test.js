const { nearestNeighbor, ordenDesdeBodega } = require('./route-order');

test('nearestNeighbor recorre la parada más cercana', () => {
  const matrix = [
    [0, 10, 2],
    [10, 0, 3],
    [2, 3, 0],
  ];
  expect(nearestNeighbor([11, 22, 33], matrix)).toEqual([11, 33, 22]);
});

test('nearestNeighbor deja una sola parada como está', () => {
  expect(nearestNeighbor([8], [[0]])).toEqual([8]);
});

test('ordenDesdeBodega no empieza en el punto más lejano', () => {
  const matrix = [
    [0, 100, 5],
    [100, 0, 90],
    [5, 90, 0],
  ];
  expect(ordenDesdeBodega([11, 22], matrix)).toEqual([22, 11]);
});

test('ordenSinPisarManual conserva la parada manual y acomoda el resto', () => {
  const { ordenSinPisarManual } = require('./route-order');
  const rows = [
    { id: 1, orden_entrega: 1, orden_manual: true },
    { id: 2, orden_entrega: 2, orden_manual: false },
    { id: 3, orden_entrega: 3, orden_manual: false },
  ];
  expect(ordenSinPisarManual(rows, [3, 1, 2])).toEqual([
    { id: 3, orden_entrega: 2 },
    { id: 2, orden_entrega: 3 },
  ]);
});

test('prioridad distancia pone primero al más cercano aunque sea de las 13:00', () => {
  const { ordenRuta } = require('./route-order');
  const matrix = [
    [0, 100, 5],
    [100, 0, 90],
    [5, 90, 0],
  ];
  const paradas = [
    { id: 11, horario: '10:00' },
    { id: 22, horario: '13:00' },
  ];
  expect(ordenRuta(paradas, matrix, 'distancia')).toEqual([22, 11]);
});

test('prioridad hora no pone un pedido de las 13:00 antes que uno de las 10:00', () => {
  const { ordenRuta, asignacionesDeOrden } = require('./route-order');
  const matrix = [
    [0, 100, 5],
    [100, 0, 90],
    [5, 90, 0],
  ];
  const paradas = [
    { id: 11, horario: '10:00' },
    { id: 22, horario: '13:00' },
  ];
  expect(ordenRuta(paradas, matrix, 'hora')).toEqual([11, 22]);
  expect(asignacionesDeOrden(paradas, [11, 22]).map((row) => row.franja)).toEqual(['manana', 'tarde']);
});

test('prioridad hora mete el pedido sin hora en el hueco corto', () => {
  const { ordenRuta } = require('./route-order');
  const matrix = [
    [0, 5, 50, 80],
    [5, 0, 8, 40],
    [50, 8, 0, 9],
    [80, 40, 9, 0],
  ];
  const paradas = [
    { id: 'A', horario: '10:00' },
    { id: 'B', horario: null },
    { id: 'C', horario: '13:00' },
  ];
  expect(ordenRuta(paradas, matrix, 'hora')).toEqual(['A', 'B', 'C']);
});

test('por horario barre cada franja como en círculo y la mañana va primero', () => {
  const { ordenRuta, matrizLinea } = require('./route-order');
  const bodega = { lat: 24.02, lng: -104.68 };
  const manana = [
    { id: 'oeste', lat: 24.019, lng: -104.678, horario: '10:00' },
    { id: 'sur', lat: 24.002, lng: -104.658, horario: '10:00' },
    { id: 'centro', lat: 24.028, lng: -104.655, horario: '10:00' },
  ];
  const tarde = [
    { id: 'este', lat: 24.020, lng: -104.638, horario: '13:00' },
    { id: 'ne', lat: 24.048, lng: -104.618, horario: '13:00' },
    { id: 'noroeste', lat: 24.042, lng: -104.685, horario: '13:00' },
  ];
  const paradas = [...manana, ...tarde];
  const matrix = matrizLinea([bodega, ...paradas]);
  const orden = ordenRuta(paradas, matrix, 'hora', bodega);
  const spokeManana = ordenRuta(manana, matrizLinea([bodega, ...manana]), 'circular', bodega);
  const spokeTarde = ordenRuta(tarde, matrizLinea([bodega, ...tarde]), 'circular', bodega);
  expect(orden).toEqual([...spokeManana, ...spokeTarde]);
  expect(orden.indexOf('oeste')).toBeLessThan(orden.indexOf('este'));
  expect(orden.indexOf('sur')).toBeLessThan(orden.indexOf('ne'));
});

test('en círculo el más cercano a la bodega va primero y no cierra en el más lejano', () => {
  const { ordenRuta } = require('./route-order');
  const bodega = { lat: 24, lng: -104 };
  const paradas = [
    { id: 21, lat: 24.2, lng: -103.7 },
    { id: 1, lat: 24.01, lng: -104 },
    { id: 10, lat: 23.95, lng: -104.08 },
    { id: 18, lat: 24.08, lng: -103.85 },
  ];
  const orden = ordenRuta(paradas, [], 'circular', bodega);
  expect(orden[0]).toBe(1);
  expect(orden.indexOf(10)).toBeLessThan(orden.indexOf(21));
  expect(new Set(orden)).toEqual(new Set([21, 1, 10, 18]));
});

test('en círculo sube al norte y cierra del lado de la bodega, no en el noreste', () => {
  const { ordenRuta } = require('./route-order');
  const bodega = { lat: 24.018, lng: -104.696 };
  const paradas = [
    { id: 'Aconcagua', lat: 24.0152685, lng: -104.698968 },
    { id: 'Mimbres', lat: 24.0115074, lng: -104.7132669 },
    { id: 'Aguacate', lat: 24.0258598, lng: -104.6977669 },
    { id: 'Doroteo', lat: 24.0325685, lng: -104.6919024 },
    { id: 'SanAntonio', lat: 24.0644147, lng: -104.5854209 },
    { id: 'Alika', lat: 23.9972472, lng: -104.6923096 },
    { id: 'Coyuquilla', lat: 24.0016559, lng: -104.6050223 },
  ];
  const orden = ordenRuta(paradas, [], 'circular', bodega);
  expect(orden[0]).toBe('Aconcagua');
  expect(orden.indexOf('Mimbres')).toBe(1);
  expect(orden.indexOf('Alika')).toBeLessThan(orden.indexOf('SanAntonio'));
  expect(orden.indexOf('Coyuquilla')).toBeLessThan(orden.indexOf('SanAntonio'));
});

test('más rápida hace el oeste al salir, sigue al norte y termina en el sur', () => {
  const { ordenRuta } = require('./route-order');
  const bodega = { lat: 24.018, lng: -104.696 };
  const paradas = [
    { id: 'Aconcagua', lat: 24.0152685, lng: -104.698968 },
    { id: 'Mimbres', lat: 24.0115074, lng: -104.7132669 },
    { id: 'Aguacate', lat: 24.0258598, lng: -104.6977669 },
    { id: 'Doroteo', lat: 24.0325685, lng: -104.6919024 },
    { id: 'SanAntonio', lat: 24.0644147, lng: -104.5854209 },
    { id: 'Alika', lat: 23.9972472, lng: -104.6923096 },
    { id: 'Coyuquilla', lat: 24.0016559, lng: -104.6050223 },
  ];
  const orden = ordenRuta(paradas, [], 'distancia', bodega);
  expect(orden[0]).toBe('Aconcagua');
  expect(orden.indexOf('Mimbres')).toBeLessThan(orden.indexOf('Doroteo'));
  expect(orden.indexOf('Alika')).toBeLessThan(orden.indexOf('SanAntonio'));
});

test('más rápida no sale de la zona mientras quede un pedido al lado', () => {
  const { ordenRuta } = require('./route-order');
  const bodega = { lat: 24, lng: -104 };
  const paradas = [
    { id: 'lejos', lat: 24.15, lng: -103.8 },
    { id: 'junto', lat: 24.006, lng: -104.004 },
    { id: 'primero', lat: 24.002, lng: -104.001 },
  ];
  const orden = ordenRuta(paradas, [], 'distancia', bodega);
  expect(orden.slice(0, 2).sort()).toEqual(['junto', 'primero']);
  expect(orden[2]).toBe('lejos');
});

test('si hay más paradas al norte cerca, sale al norte', () => {
  const { ordenRuta } = require('./route-order');
  const bodega = { lat: 24.02, lng: -104.68 };
  const paradas = [
    { id: 'oeste', lat: 24.019, lng: -104.678 },
    { id: 'norte1', lat: 24.040, lng: -104.630 },
    { id: 'norte2', lat: 24.044, lng: -104.625 },
    { id: 'sur', lat: 24.000, lng: -104.675 },
    { id: 'ne-lejos', lat: 24.070, lng: -104.560 },
  ];
  const orden = ordenRuta(paradas, [], 'distancia', bodega);
  expect(orden[0]).toBe('oeste');
  expect(orden.indexOf('norte1')).toBeLessThan(orden.indexOf('sur'));
});

test('si sale al norte el centro va antes del este', () => {
  const { ordenRuta } = require('./route-order');
  const bodega = { lat: 24.02, lng: -104.68 };
  const paradas = [
    { id: 'oeste', lat: 24.019, lng: -104.678 },
    { id: 'norte1', lat: 24.040, lng: -104.630 },
    { id: 'norte2', lat: 24.044, lng: -104.625 },
    { id: 'centro', lat: 24.028, lng: -104.655 },
    { id: 'este', lat: 24.020, lng: -104.638 },
    { id: 'sur', lat: 24.000, lng: -104.675 },
    { id: 'ne-lejos', lat: 24.070, lng: -104.560 },
  ];
  const orden = ordenRuta(paradas, [], 'distancia', bodega);
  expect(orden[0]).toBe('oeste');
  expect(orden.indexOf('norte1')).toBeLessThan(orden.indexOf('este'));
  expect(orden.indexOf('centro')).toBeLessThan(orden.indexOf('este'));
});

test('el rincón sureste va primero y su satélite se queda en la ida', () => {
  const { ordenRuta, matrizLinea } = require('./route-order');
  const bodega = { lat: 24.018, lng: -104.696 };
  const paradas = [
    { id: 'Alamos', lat: 24.0023849, lng: -104.7042016 },
    { id: 'Hacienda', lat: 23.992695, lng: -104.6965543 },
    { id: 'Volga', lat: 23.9958562, lng: -104.652093 },
    { id: 'Tucan', lat: 23.9956147, lng: -104.6487793 },
    { id: 'Bosques', lat: 23.9935705, lng: -104.6480914 },
    { id: 'Jazmin', lat: 24.0071431, lng: -104.6728586 },
    { id: 'Bahia', lat: 24.0032629, lng: -104.6578098 },
    { id: 'Gonzalez', lat: 24.0090251, lng: -104.6667883 },
    { id: 'Villas', lat: 24.004154, lng: -104.6089764 },
    { id: 'Isabel', lat: 24.010414, lng: -104.6250836 },
    { id: 'Madero', lat: 24.0249416, lng: -104.6325066 },
    { id: 'Venus', lat: 24.037862, lng: -104.601684 },
    { id: 'Apalaches', lat: 24.0386204, lng: -104.6127703 },
    { id: 'Lago', lat: 24.0301741, lng: -104.6508803 },
    { id: 'Pino', lat: 24.0216232, lng: -104.6722188 },
    { id: 'Dolores', lat: 24.0242612, lng: -104.673474 },
    { id: 'VillaBlvd', lat: 24.0437547, lng: -104.6269253 },
    { id: 'Olmo', lat: 24.0525489, lng: -104.605281 },
    { id: 'Palmas', lat: 24.060531, lng: -104.5888373 },
    { id: 'Ninos', lat: 24.0492255, lng: -104.6479502 },
    { id: 'Colosio', lat: 24.0421389, lng: -104.6577727 },
  ];
  const matrix = matrizLinea([bodega, ...paradas]);
  const porCirculo = ordenRuta(paradas, matrix, 'circular', bodega);
  const porDistancia = ordenRuta(paradas, matrix, 'distancia', bodega);
  expect(porCirculo).toEqual(porDistancia);
  for (const orden of [porCirculo, porDistancia]) {
    expect(orden[0]).toBe('Alamos');
    expect(orden.indexOf('Hacienda')).toBeLessThan(orden.indexOf('Villas'));
    expect(orden.indexOf('Villas')).toBeLessThan(orden.indexOf('Isabel'));
    expect(orden.indexOf('Isabel')).toBeLessThan(orden.indexOf('Madero'));
    expect(orden.indexOf('Madero')).toBeLessThan(orden.indexOf('Palmas'));
    expect(orden.indexOf('Palmas')).toBeLessThan(orden.indexOf('Pino'));
  }
});

test('al volver del este el centro va después del NE y antes del noroeste', () => {
  const { ordenRuta } = require('./route-order');
  const bodega = { lat: 24.02, lng: -104.68 };
  const paradas = [
    { id: 'oeste', lat: 24.019, lng: -104.678 },
    { id: 'sur', lat: 24.002, lng: -104.658 },
    { id: 'este', lat: 24.020, lng: -104.638 },
    { id: 'inward', lat: 24.033, lng: -104.645 },
    { id: 'ne', lat: 24.048, lng: -104.618 },
    { id: 'centro', lat: 24.028, lng: -104.655 },
    { id: 'noroeste', lat: 24.042, lng: -104.685 },
  ];
  const orden = ordenRuta(paradas, [], 'distancia', bodega);
  expect(orden[0]).toBe('oeste');
  expect(orden.indexOf('sur')).toBeLessThan(orden.indexOf('este'));
  expect(orden.indexOf('este')).toBeLessThan(orden.indexOf('ne'));
  expect(orden.indexOf('ne')).toBeLessThan(orden.indexOf('inward'));
  expect(orden.indexOf('ne')).toBeLessThan(orden.indexOf('centro'));
  expect(orden.indexOf('inward')).toBeLessThan(orden.indexOf('noroeste'));
  expect(orden.indexOf('centro')).toBeLessThan(orden.indexOf('noroeste'));
});

test('el tour de Google no se pisa con 2-opt polar', () => {
  const { refinarTourGoogle, matrizLinea } = require('./route-order');
  const bodega = { lat: 24.020, lng: -104.680 };
  const paradas = [
    { id: 1, lat: 24.019, lng: -104.677 },
    { id: 2, lat: 24.016, lng: -104.672 },
    { id: 3, lat: 24.002, lng: -104.658 },
    { id: 4, lat: 24.008, lng: -104.650 },
    { id: 5, lat: 24.020, lng: -104.638 },
    { id: 6, lat: 24.032, lng: -104.630 },
    { id: 7, lat: 24.048, lng: -104.618 },
    { id: 8, lat: 24.052, lng: -104.612 },
    { id: 9, lat: 24.040, lng: -104.624 },
    { id: 10, lat: 24.040, lng: -104.678 },
    { id: 11, lat: 24.042, lng: -104.685 },
    { id: 12, lat: 24.024, lng: -104.665 },
    { id: 13, lat: 24.028, lng: -104.655 },
  ];
  const google = [1, 2, 3, 4, 5, 6, 7, 8, 9, 13, 12, 10, 11];
  const matrix = matrizLinea([bodega, ...paradas]);
  const orden = refinarTourGoogle(google, paradas, matrix, bodega);
  expect(orden[0]).toBe(1);
  expect(orden[orden.length - 1]).toBe(11);
  expect(orden.indexOf(6)).toBeLessThan(orden.indexOf(8));
  expect(new Set(orden)).toEqual(new Set(google));
});

test('de paso solo entra si acorta el tour de Google', () => {
  const { refinarTourGoogle, matrizLinea } = require('./route-order');
  const bodega = { lat: 24, lng: -104 };
  const paradas = [
    { id: 'A', lat: 24.00, lng: -103.990 },
    { id: 'B', lat: 24.00, lng: -103.980 },
    { id: 'C', lat: 24.00, lng: -103.970 },
  ];
  const matrix = matrizLinea([bodega, ...paradas]);
  expect(refinarTourGoogle(['A', 'C', 'B'], paradas, matrix, bodega)).toEqual(['A', 'B', 'C']);
  expect(refinarTourGoogle(['A', 'B', 'C'], paradas, matrix, bodega)).toEqual(['A', 'B', 'C']);
});

test('sin modo o con distancia ignora el corte de las 12:00', () => {
  const { ordenRuta } = require('./route-order');
  const matrix = [
    [0, 100, 5],
    [100, 0, 90],
    [5, 90, 0],
  ];
  const paradas = [
    { id: 11, horario: '10:00' },
    { id: 22, horario: '13:00' },
  ];
  expect(ordenRuta(paradas, matrix)).toEqual([22, 11]);
  expect(ordenRuta(paradas, matrix, 'distancia')).toEqual([22, 11]);
  expect(ordenRuta(paradas, matrix, 'circular')).toEqual([22, 11]);
  expect(ordenRuta(paradas, matrix, 'hora')).toEqual([11, 22]);
});
