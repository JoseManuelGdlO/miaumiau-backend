const TOPE_KMH = 130;
const MIN_DELTA_SEG = 0.5;
const DEADBAND_M = 5;
const DEADBAND_KMH = 3.5;
const PISO_MANEJO_KMH = 12;
const HUECO_MAX_SEG = 60;

function distanciaMetros(lat1, lon1, lat2, lon2) {
  const R = 6371e3;
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function lecturaAceptable(previo, lat, lng, timestamp, velocidadGpsMs) {
  const deltaTiempoSeg = (timestamp - previo.timestamp) / 1000;
  if (deltaTiempoSeg <= MIN_DELTA_SEG) return { ok: false, alertaGps: false };
  const distancia = distanciaMetros(previo.lat, previo.lng, lat, lng);
  const calculadaKmh = (distancia / deltaTiempoSeg) * 3.6;
  if (calculadaKmh > TOPE_KMH) return { ok: false, alertaGps: true };
  let realKmh = calculadaKmh;
  const speed = Number(velocidadGpsMs);
  if (Number.isFinite(speed) && speed >= 0) {
    const gpsKmh = speed * 3.6;
    if (gpsKmh > TOPE_KMH) return { ok: false, alertaGps: true };
    realKmh = gpsKmh * 0.7 + calculadaKmh * 0.3;
  }
  if (realKmh > TOPE_KMH) return { ok: false, alertaGps: true };
  const detenido = distancia < DEADBAND_M || realKmh < DEADBAND_KMH;
  return { ok: true, alertaGps: false, distancia, deltaTiempoSeg, realKmh, detenido };
}

function inicial(lat, lng, timestamp) {
  return {
    lat,
    lng,
    timestamp,
    velocidadActualKmh: 0,
    velocidadPromedioKmh: 0,
    distanciaTotalMetros: 0,
    tiempoEnMovimientoSeg: 0,
    historialVelocidades: [],
    estadoMovimiento: 'detenido',
    alertaGps: false,
    aceptado: true,
  };
}

function crearFiltro() {
  const estados = new Map();

  function procesar(data) {
    const lat = Number(data.lat);
    const lng = Number(data.lng);
    const timestamp = Number(data.timestamp);
    const id = Number(data.repartidorId);
    if (!Number.isFinite(id) || !Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(timestamp)) {
      return null;
    }
    const previo = estados.get(id);
    if (!previo) {
      const primero = inicial(lat, lng, timestamp);
      estados.set(id, primero);
      return primero;
    }
    const paso = lecturaAceptable(previo, lat, lng, timestamp, data.velocidadGpsMs);
    if (!paso.ok) {
      return { ...previo, alertaGps: paso.alertaGps, aceptado: false };
    }
    const { distancia, deltaTiempoSeg, realKmh, detenido } = paso;
    if (detenido) {
      const parado = {
        ...previo,
        lat,
        lng,
        timestamp,
        velocidadActualKmh: 0,
        estadoMovimiento: 'detenido',
        alertaGps: false,
        aceptado: true,
      };
      estados.set(id, parado);
      return parado;
    }
    const historial = [...previo.historialVelocidades, realKmh].slice(-5);
    const actual = historial.reduce((acc, val) => acc + val, 0) / historial.length;
    const distanciaTotal = previo.distanciaTotalMetros + distancia;
    const tiempoMovimiento = previo.tiempoEnMovimientoSeg + deltaTiempoSeg;
    const enRuta = {
      lat,
      lng,
      timestamp,
      velocidadActualKmh: Math.round(actual),
      velocidadPromedioKmh: Math.round((distanciaTotal / tiempoMovimiento) * 3.6),
      distanciaTotalMetros: Math.round(distanciaTotal),
      tiempoEnMovimientoSeg: Math.round(tiempoMovimiento),
      historialVelocidades: historial,
      estadoMovimiento: 'en_movimiento',
      alertaGps: false,
      aceptado: true,
    };
    estados.set(id, enRuta);
    return enRuta;
  }

  return { procesar, estados };
}

function muestraDeManejo(row, last) {
  const reportada = Number(row.velocidad_kmh);
  const chip = Number.isFinite(reportada) && reportada >= PISO_MANEJO_KMH && reportada <= TOPE_KMH
    ? reportada
    : null;
  if (!last) return chip;
  const delta = (last.at && row.at ? (row.at - last.at) / 1000 : 0);
  if (delta <= MIN_DELTA_SEG || delta > HUECO_MAX_SEG) return chip;
  const metros = distanciaMetros(last.lat, last.lng, row.lat, row.lng);
  const calculada = (metros / delta) * 3.6;
  const avance = calculada >= PISO_MANEJO_KMH && calculada <= TOPE_KMH ? calculada : null;
  if (chip == null) return avance;
  if (avance == null) return chip;
  return Math.max(chip, avance);
}

function promedioDeLecturas(rows) {
  const ordenadas = [...rows].sort((a, b) => {
    const ta = new Date(a.created_at || a.fecha || 0).getTime();
    const tb = new Date(b.created_at || b.fecha || 0).getTime();
    return ta - tb;
  });
  const muestras = [];
  let last = null;
  for (const row of ordenadas) {
    const lat = Number(row.lat);
    const lng = Number(row.lng);
    const at = new Date(row.created_at || 0).getTime();
    const punto = Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng, at } : null;
    const muestra = muestraDeManejo(
      { ...row, lat, lng, at: Number.isFinite(at) ? at : 0 },
      punto && last ? last : null,
    );
    if (muestra != null) muestras.push(muestra);
    if (punto && Number.isFinite(at) && at > 0) last = punto;
  }
  if (!muestras.length) return { promedio: null, lecturas: rows.length };
  const prom = muestras.reduce((suma, valor) => suma + valor, 0) / muestras.length;
  return { promedio: Math.round(prom * 10) / 10, lecturas: rows.length };
}

module.exports = { crearFiltro, promedioDeLecturas, distanciaMetros, TOPE_KMH, lecturaAceptable };
