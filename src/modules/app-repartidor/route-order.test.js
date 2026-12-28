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
  expect(orden[orden.length - 1]).not.toBe(21);
  expect(metrosB(bodega, paradas.find((p) => p.id === orden[orden.length - 1])))
    .toBeLessThan(metrosB(bodega, paradas.find((p) => p.id === 21)));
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
  expect(orden.indexOf('SanAntonio')).toBeLessThan(orden.indexOf('Alika'));
  expect(orden[orden.length - 1]).not.toBe('SanAntonio');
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
  expect(orden.indexOf('SanAntonio')).toBeLessThan(orden.indexOf('Alika'));
  expect(orden[orden.length - 1]).toBe('Alika');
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

test('9 dic: el pin del centro entra en la ida, antes del extremo noreste', () => {
  const { ordenRuta, matrizLinea } = require('./route-order');
  const bodega = { lat: 24.018, lng: -104.696 };
  const paradas = [
    { id: 'w1', lat: 24.016, lng: -104.692 },
    { id: 'w2', lat: 24.012, lng: -104.678 },
    { id: 'c1', lat: 24.030, lng: -104.672 },
    { id: 'n1', lat: 24.046, lng: -104.655 },
    { id: 'ne9', lat: 24.048, lng: -104.625 },
    { id: 'ne11', lat: 24.046, lng: -104.608 },
    { id: 'neLejos', lat: 24.054, lng: -104.598 },
    { id: 'sur', lat: 23.996, lng: -104.672 },
    { id: 'centro', lat: 24.042, lng: -104.630 },
  ];
  const matrix = matrizLinea([bodega, ...paradas]);
  const circular = ordenRuta(paradas, matrix, 'circular', bodega);
  const distancia = ordenRuta(paradas, matrix, 'distancia', bodega);
  expect(circular).toEqual(distancia);
  expect(circular.indexOf('centro')).toBeLessThan(circular.indexOf('neLejos'));
  expect(circular.indexOf('ne9')).toBeLessThan(circular.indexOf('ne11'));
  expect(circular.indexOf('ne11')).toBeLessThan(circular.indexOf('neLejos'));
  expect(circular.indexOf('neLejos')).toBeLessThan(circular.indexOf('n1'));
});

test('14 dic: el pin del oeste va antes que el noreste', () => {
  const { ordenRuta, matrizLinea } = require('./route-order');
  const bodega = { lat: 24.018, lng: -104.696 };
  const paradas = [
    { id: 'w1', lat: 24.019, lng: -104.692 },
    { id: 'w2', lat: 24.014, lng: -104.676 },
    { id: 'sur', lat: 23.998, lng: -104.684 },
    { id: 'centro', lat: 24.026, lng: -104.655 },
    { id: 'ne1', lat: 24.048, lng: -104.625 },
    { id: 'neLejos', lat: 24.056, lng: -104.598 },
    { id: 'oeste', lat: 24.012, lng: -104.675 },
  ];
  const matrix = matrizLinea([bodega, ...paradas]);
  const circular = ordenRuta(paradas, matrix, 'circular', bodega);
  const distancia = ordenRuta(paradas, matrix, 'distancia', bodega);
  expect(circular).toEqual(distancia);
  const ne = Math.min(circular.indexOf('ne1'), circular.indexOf('neLejos'));
  expect(circular.indexOf('oeste')).toBeLessThan(ne);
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

function metrosB(a, b) {
  const kmLat = (Number(b.lat) - Number(a.lat)) * 111;
  const kmLng = (Number(b.lng) - Number(a.lng)) * 111 * Math.cos(((Number(a.lat) + Number(b.lat)) / 2) * Math.PI / 180);
  return Math.hypot(kmLat, kmLng) * 1000;
}

const HOY_25 = [
  { id: 1, lat: 24.01726, lng: -104.6987041 },
  { id: 2, lat: 24.0313344, lng: -104.6903361 },
  { id: 3, lat: 24.0350841, lng: -104.6988701 },
  { id: 4, lat: 24.036916, lng: -104.682383 },
  { id: 5, lat: 24.0369241, lng: -104.6823723 },
  { id: 6, lat: 24.0382298, lng: -104.6743383 },
  { id: 7, lat: 24.0113596, lng: -104.6633671 },
  { id: 8, lat: 24.0136181, lng: -104.6632545 },
  { id: 9, lat: 24.0250846, lng: -104.6539143 },
  { id: 10, lat: 24.0301096, lng: -104.6530882 },
  { id: 11, lat: 23.9849962, lng: -104.6689854 },
  { id: 12, lat: 23.9876923, lng: -104.6633979 },
  { id: 13, lat: 23.9864952, lng: -104.6589994 },
  { id: 14, lat: 23.995591, lng: -104.6628761 },
  { id: 15, lat: 23.9962318, lng: -104.6524338 },
  { id: 16, lat: 24.0304837, lng: -104.6262276 },
  { id: 17, lat: 24.0460821, lng: -104.6294001 },
  { id: 18, lat: 24.0568985, lng: -104.630254 },
  { id: 19, lat: 24.0547267, lng: -104.6407688 },
  { id: 20, lat: 24.0463631, lng: -104.6454427 },
  { id: 21, lat: 24.0643593, lng: -104.6191497 },
  { id: 22, lat: 24.0655812, lng: -104.6192873 },
  { id: 23, lat: 24.0519935, lng: -104.598985 },
  { id: 24, lat: 24.0634094, lng: -104.5897695 },
  { id: 25, lat: 24.0591927, lng: -104.5846215 },
];

test('hoy 25 pines: NE antes que el sur y cierra cerca de la bodega', () => {
  const { ordenRuta, matrizLinea } = require('./route-order');
  const bodega = { lat: 24.018, lng: -104.696 };
  const matrix = matrizLinea([bodega, ...HOY_25]);
  const circular = ordenRuta(HOY_25, matrix, 'circular', bodega);
  const distancia = ordenRuta(HOY_25, matrix, 'distancia', bodega);
  expect(circular).toEqual(distancia);
  expect(circular[0]).toBe(1);
  const neIdx = Math.min(circular.indexOf(24), circular.indexOf(25));
  const surIdx = Math.min(circular.indexOf(11), circular.indexOf(12), circular.indexOf(13));
  expect(neIdx).toBeLessThan(surIdx);
  const last = HOY_25.find((p) => p.id === circular[circular.length - 1]);
  const far = HOY_25.reduce((mejor, p) => (metrosB(bodega, p) > metrosB(bodega, mejor) ? p : mejor));
  expect(metrosB(bodega, last)).toBeLessThan(metrosB(bodega, far));
});

test('el cono junta pines a caballo N/NE en una sola ventana', () => {
  const { ventanasLejanas } = require('./route-order');
  const bodega = { lat: 24.02, lng: -104.68 };
  const puntos = [
    { id: 'N', lat: 24.09, lng: -104.68 },
    { id: 'NE', lat: 24.08, lng: -104.62 },
    { id: 'S', lat: 23.94, lng: -104.68 },
  ];
  const { best } = ventanasLejanas(puntos, bodega);
  const ids = best.miembros.map((p) => p.id).sort();
  expect(ids).toEqual(['N', 'NE']);
  expect(ids).not.toContain('S');
});

test('un tour que termina lejos pierde el torneo frente a uno que cierra cerca', () => {
  const { ordenRuta } = require('./route-order');
  const bodega = { lat: 24, lng: -104 };
  const paradas = [
    { id: 'cerca', lat: 24.005, lng: -104.002 },
    { id: 'ne', lat: 24.12, lng: -103.82 },
    { id: 'ne2', lat: 24.11, lng: -103.84 },
    { id: 'sur', lat: 23.97, lng: -104.01 },
  ];
  const orden = ordenRuta(paradas, [], 'circular', bodega);
  expect(orden[0]).toBe('cerca');
  expect(orden[orden.length - 1]).not.toBe('ne');
  const last = paradas.find((p) => p.id === orden[orden.length - 1]);
  const far = paradas.find((p) => p.id === 'ne');
  expect(metrosB(bodega, last)).toBeLessThan(metrosB(bodega, far));
});

test('el costo híbrido prefiere el arco rápido aunque mida más metros', () => {
  const { costoHibrido, ordenDesdeBodega } = require('./route-order');
  expect(costoHibrido(1000)).toBe(1000);
  const matrix = [
    [0, costoHibrido(800, 400), costoHibrido(1500, 20)],
    [costoHibrido(800, 400), 0, costoHibrido(2000, 80)],
    [costoHibrido(1500, 20), costoHibrido(2000, 80), 0],
  ];
  expect(ordenDesdeBodega(['camellon', 'bulevar'], matrix)).toEqual(['bulevar', 'camellon']);
});

test('distanceMatrix mezcla metros y segundos', async () => {
  const { distanceMatrix, costoHibrido } = require('./route-order');
  const httpGet = async () => ({
    data: {
      status: 'OK',
      rows: [
        { elements: [
          { status: 'OK', distance: { value: 0 }, duration: { value: 0 } },
          { status: 'OK', distance: { value: 1500 }, duration: { value: 20 } },
        ] },
        { elements: [
          { status: 'OK', distance: { value: 1600 }, duration: { value: 80 } },
          { status: 'OK', distance: { value: 0 }, duration: { value: 0 } },
        ] },
      ],
    },
  });
  const matrix = await distanceMatrix(
    [{ lat: 24, lng: -104 }, { lat: 24.01, lng: -104 }],
    'k',
    httpGet,
  );
  expect(matrix[0][1]).toBe(costoHibrido(1500, 20));
  expect(matrix[1][0]).toBe(costoHibrido(1600, 80));
  expect(matrix[0][1]).not.toBe(matrix[1][0]);
});

test('paradas sin pin no cambian el orden de las que sí tienen pin', () => {
  const { ordenRuta, matrizLinea } = require('./route-order');
  const bodega = { lat: 24.0148033, lng: -104.6931638 };
  const conPin = [
    { id: 1, lat: 24.0178264, lng: -104.6738668 },
    { id: 2, lat: 24.0037898, lng: -104.6706345 },
    { id: 3, lat: 24.0241486, lng: -104.6660473 },
    { id: 4, lat: 24.0756950, lng: -104.5817427 },
    { id: 5, lat: 23.9909015, lng: -104.6963128 },
  ];
  const mezcladas = [
    conPin[0],
    { id: 9, lat: null, lng: null },
    conPin[1],
    { id: 8, lat: 0, lng: 0 },
    ...conPin.slice(2),
  ];
  const ordenPines = ordenRuta(conPin, matrizLinea([bodega, ...conPin]), 'circular', bodega);
  const ordenMixto = ordenRuta(mezcladas, matrizLinea([bodega, ...mezcladas]), 'circular', bodega);
  expect(ordenMixto.filter((id) => id !== 9 && id !== 8)).toEqual(ordenPines);
  expect(ordenMixto.slice(-2).sort()).toEqual([8, 9]);
  expect(ordenRuta(mezcladas, matrizLinea([bodega, ...mezcladas]), 'distancia', bodega)).toEqual(ordenMixto);
});

test('23 dic Durango: el sur va antes del centro, el este antes del NE y el oeste al volver', () => {
  const { ordenRuta, matrizLinea } = require('./route-order');
  const bodega = { lat: 24.0148033, lng: -104.6931638 };
  const paradas = [
    { id: 'garcia', lat: 24.0178264, lng: -104.6738668 },
    { id: 'escobedo', lat: 24.0037898, lng: -104.6706345 },
    { id: 'abasolo', lat: 24.0044031, lng: -104.6719915 },
    { id: 'molino', lat: 24.0039553, lng: -104.6633184 },
    { id: 'marquez', lat: 24.0115356, lng: -104.6568884 },
    { id: 'febrero', lat: 24.0241486, lng: -104.6660473 },
    { id: 'cuauhtemoc', lat: 24.0213990, lng: -104.6548925 },
    { id: 'lago', lat: 24.0301741, lng: -104.6508803 },
    { id: 'tepehuanes', lat: 24.0240613, lng: -104.6436979 },
    { id: 'zapata', lat: 24.0197227, lng: -104.6337756 },
    { id: 'girasol', lat: 24.0064772, lng: -104.6340876 },
    { id: 'nombre', lat: 24.0756950, lng: -104.5817427 },
    { id: 'constelaciones', lat: 24.0604562, lng: -104.5847507 },
    { id: 'palmas', lat: 24.0605310, lng: -104.5888373 },
    { id: 'naranjo', lat: 24.0634094, lng: -104.5897695 },
    { id: 'mercurio', lat: 24.0531884, lng: -104.6017195 },
    { id: 'tule', lat: 24.0429695, lng: -104.6531978 },
    { id: 'vizcarra', lat: 24.0424792, lng: -104.6562122 },
    { id: 'instituto', lat: 24.0440092, lng: -104.6656718 },
    { id: 'manzanera', lat: 24.0489888, lng: -104.6889607 },
    { id: 'murallas', lat: 24.0415269, lng: -104.6841388 },
    { id: 'villa', lat: 24.0407200, lng: -104.6874000 },
    { id: 'hacienda', lat: 23.9909015, lng: -104.6963128 },
  ];
  const matrix = matrizLinea([bodega, ...paradas]);
  const circular = ordenRuta(paradas, matrix, 'circular', bodega);
  const distancia = ordenRuta(paradas, matrix, 'distancia', bodega);
  expect(circular).toEqual(distancia);
  expect(circular[0]).toBe('garcia');
  expect(circular.indexOf('molino')).toBeLessThan(circular.indexOf('febrero'));
  expect(circular.indexOf('marquez')).toBeLessThan(circular.indexOf('febrero'));
  expect(circular.indexOf('girasol')).toBeLessThan(circular.indexOf('nombre'));
  expect(circular.indexOf('nombre')).toBeLessThan(circular.indexOf('murallas'));
  expect(circular.indexOf('villa')).toBeLessThan(circular.indexOf('hacienda'));
  expect(circular[circular.length - 1]).toBe('hacienda');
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
