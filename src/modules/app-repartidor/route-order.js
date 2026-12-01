const BODEGA_ID = '__bodega__';
const { franjaDeHorario } = require('../pedidos/horario');

function nearestNeighbor(ids, matrix) {
  if (!Array.isArray(ids) || ids.length < 2) return ids || [];
  const remaining = new Set(ids.map((_, index) => index));
  const order = [0];
  remaining.delete(0);
  while (remaining.size) {
    const from = order[order.length - 1];
    let best = null;
    let bestDist = Infinity;
    for (const index of remaining) {
      const dist = Number(matrix?.[from]?.[index]);
      const value = Number.isFinite(dist) ? dist : Infinity;
      if (value < bestDist) {
        bestDist = value;
        best = index;
      }
    }
    if (best == null) break;
    order.push(best);
    remaining.delete(best);
  }
  return order.map((index) => ids[index]);
}

async function distanceMatrix(stops, apiKey, httpGet) {
  const get = httpGet || require('axios').get;
  const points = stops.map((stop) => `${stop.lat},${stop.lng}`).join('|');
  const response = await get('https://maps.googleapis.com/maps/api/distancematrix/json', {
    params: {
      origins: points,
      destinations: points,
      key: apiKey,
      units: 'metric',
    },
  });
  if (response.data?.status !== 'OK') return null;
  return (response.data.rows || []).map((row) => (
    (row.elements || []).map((element) => (
      element.status === 'OK' ? Number(element.distance?.value) : Infinity
    ))
  ));
}

function ordenDesdeBodega(paradaIds, matrix) {
  if (!Array.isArray(paradaIds) || paradaIds.length === 0) return paradaIds || [];
  if (paradaIds.length === 1) return paradaIds;
  return nearestNeighbor([BODEGA_ID, ...paradaIds], matrix).filter((id) => id !== BODEGA_ID);
}

function angulo(centro, punto) {
  return Math.atan2(Number(punto.lat) - Number(centro.lat), Number(punto.lng) - Number(centro.lng));
}

function costoVuelta(centro, lista) {
  let total = metrosLinea(centro, lista[0]);
  for (let i = 1; i < lista.length; i += 1) total += metrosLinea(lista[i - 1], lista[i]);
  return total + metrosLinea(lista[lista.length - 1], centro);
}

function ordenCircular(paradas, bodega) {
  return ordenPorZonas(paradas, bodega, true);
}

function ordenSinPisarManual(rows, orderedIds) {
  const manual = (rows || []).filter((row) => row.orden_manual);
  const manualIds = new Set(manual.map((row) => row.id));
  const autoOrdered = (orderedIds || []).filter((id) => !manualIds.has(id));
  const occupied = new Set(
    manual.map((row) => Number(row.orden_entrega)).filter((value) => value >= 1),
  );
  const slots = [];
  let pos = 1;
  while (slots.length < autoOrdered.length && pos < 10000) {
    if (!occupied.has(pos)) slots.push(pos);
    pos += 1;
  }
  return autoOrdered.map((id, index) => ({ id, orden_entrega: slots[index] }));
}

function metrosLinea(a, b) {
  const lat1 = Number(a?.lat);
  const lng1 = Number(a?.lng);
  const lat2 = Number(b?.lat);
  const lng2 = Number(b?.lng);
  if (![lat1, lng1, lat2, lng2].every(Number.isFinite)) return Infinity;
  const kmLat = (lat2 - lat1) * 111;
  const kmLng = (lng2 - lng1) * 111 * Math.cos(((lat1 + lat2) / 2) * Math.PI / 180);
  return Math.hypot(kmLat, kmLng) * 1000;
}

const PASO_ZONA = 0.009; // shortcut: celdas de ~1 km; bajar el paso si una colonia queda partida

function nnDesde(puntos, desde) {
  const pending = puntos.slice();
  const orden = [];
  let cursor = desde;
  while (pending.length) {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < pending.length; i += 1) {
      const dist = metrosLinea(cursor, pending[i]);
      if (dist < bestD) {
        bestD = dist;
        best = i;
      }
    }
    const next = pending.splice(best, 1)[0];
    orden.push(next);
    cursor = next;
  }
  return orden;
}

function zonasDe(puntos) {
  const grupos = new Map();
  for (const punto of puntos) {
    const key = `${Math.round(Number(punto.lat) / PASO_ZONA)}:${Math.round(Number(punto.lng) / PASO_ZONA)}`;
    const grupo = grupos.get(key) || [];
    grupo.push(punto);
    grupos.set(key, grupo);
  }
  return [...grupos.values()].map((puntosZona) => ({
    puntos: puntosZona,
    lat: puntosZona.reduce((suma, punto) => suma + Number(punto.lat), 0) / puntosZona.length,
    lng: puntosZona.reduce((suma, punto) => suma + Number(punto.lng), 0) / puntosZona.length,
  }));
}

function aplanarZonas(zonas, desde) {
  const orden = [];
  let cursor = desde;
  for (const zona of zonas) {
    const tramo = nnDesde(zona.puntos, cursor);
    orden.push(...tramo);
    cursor = tramo[tramo.length - 1];
  }
  return orden;
}

function ordenPorZonas(paradas, bodega, circular) {
  const conPunto = [];
  const sinPunto = [];
  for (const parada of paradas || []) {
    if (Number.isFinite(Number(parada.lat)) && Number.isFinite(Number(parada.lng))) conPunto.push(parada);
    else sinPunto.push(parada);
  }
  if (!conPunto.length) return null;
  const centro = Number.isFinite(Number(bodega?.lat)) && Number.isFinite(Number(bodega?.lng))
    ? bodega
    : conPunto[0];
  if (conPunto.length === 1) return [conPunto[0].id, ...sinPunto.map((parada) => parada.id)];
  const zonas = zonasDe(conPunto);
  const cercano = conPunto.reduce((mejor, punto) => (
    metrosLinea(centro, punto) < metrosLinea(centro, mejor) ? punto : mejor
  ));
  const primera = zonas.find((zona) => zona.puntos.some((punto) => punto.id === cercano.id)) || zonas[0];
  let elegido;
  if (circular) {
    const resto = zonas.filter((zona) => zona !== primera)
      .sort((a, b) => angulo(centro, a) - angulo(centro, b));
    const horario = aplanarZonas([primera, ...resto], centro);
    const antihorario = aplanarZonas([primera, ...resto.slice().reverse()], centro);
    elegido = costoVuelta(centro, horario) <= costoVuelta(centro, antihorario) ? horario : antihorario;
  } else {
    const pending = zonas.slice();
    const ordenZonas = [];
    let cursor = centro;
    while (pending.length) {
      let best = 0;
      let bestD = Infinity;
      pending.forEach((zona, index) => {
        const dist = Math.min(...zona.puntos.map((punto) => metrosLinea(cursor, punto)));
        if (dist < bestD) {
          bestD = dist;
          best = index;
        }
      });
      const next = pending.splice(best, 1)[0];
      ordenZonas.push(next);
      cursor = next;
    }
    elegido = aplanarZonas(ordenZonas, centro);
  }
  return [...elegido.map((punto) => punto.id), ...sinPunto.map((parada) => parada.id)];
}

function matrizLinea(stops) {
  return (stops || []).map((from, i) => (
    (stops || []).map((to, j) => (i === j ? 0 : metrosLinea(from, to)))
  ));
}

function costo(matrix, from, to) {
  const value = Number(matrix?.[from]?.[to]);
  return Number.isFinite(value) ? value : Infinity;
}

function indexOfIds(ids) {
  const map = new Map();
  (ids || []).forEach((id, index) => map.set(id, index + 1));
  return map;
}

function nearestFrom(ids, matrix, indexOf, startIdx) {
  if (!ids.length) return [];
  const remaining = new Set(ids);
  const order = [];
  let current = startIdx;
  while (remaining.size) {
    let best = null;
    let bestDist = Infinity;
    for (const id of remaining) {
      const dist = costo(matrix, current, indexOf.get(id));
      if (dist < bestDist) {
        bestDist = dist;
        best = id;
      }
    }
    if (best == null || bestDist === Infinity) break;
    order.push(best);
    remaining.delete(best);
    current = indexOf.get(best);
  }
  for (const id of ids) {
    if (remaining.has(id)) order.push(id);
  }
  return order;
}

function cadenaMezclada(rows, byId) {
  const ordered = (rows || []).slice().sort((a, b) => (Number(a.orden_entrega) || 0) - (Number(b.orden_entrega) || 0));
  let seenTarde = false;
  for (const row of ordered) {
    const franja = franjaDeHorario(byId.get(row.id)?.horario);
    if (franja === 'tarde') seenTarde = true;
    if (franja === 'manana' && seenTarde) return true;
  }
  return false;
}

function huecosLegales(chain, byId, nuevo, mezclada) {
  const positions = [];
  for (let i = 0; i <= chain.length; i += 1) positions.push(i);
  const franja = franjaDeHorario(nuevo.horario);
  if (mezclada || !franja) return positions;
  return positions.filter((i) => {
    if (franja === 'manana') {
      return !chain.slice(0, i).some((id) => franjaDeHorario(byId.get(id)?.horario) === 'tarde');
    }
    return !chain.slice(i).some((id) => franjaDeHorario(byId.get(id)?.horario) === 'manana');
  });
}

function insertarEnHueco(chain, nuevo, matrix, indexOf, byId, mezclada) {
  const huecos = huecosLegales(chain, byId, nuevo, mezclada);
  const candidatos = huecos.length ? huecos : [chain.length];
  let bestPos = candidatos[0];
  let bestCost = Infinity;
  for (const i of candidatos) {
    const prev = i === 0 ? 0 : indexOf.get(chain[i - 1]);
    const next = i === chain.length ? null : chain[i];
    const toNew = costo(matrix, prev, indexOf.get(nuevo.id));
    const extra = next == null
      ? toNew
      : toNew + costo(matrix, indexOf.get(nuevo.id), indexOf.get(next)) - costo(matrix, prev, indexOf.get(next));
    if (extra < bestCost) {
      bestCost = extra;
      bestPos = i;
    }
  }
  const out = chain.slice();
  out.splice(bestPos, 0, nuevo.id);
  return out;
}

function ordenRuta(paradas, matrix, modo, bodega) {
  const ids = (paradas || []).map((parada) => parada.id);
  if (ids.length <= 1) return ids;
  const indexOf = indexOfIds(ids);
  const byId = new Map((paradas || []).map((parada) => [parada.id, parada]));

  if (paradas.some((parada) => parada.orden_manual)) {
    const fijos = paradas
      .filter((parada) => parada.orden_manual)
      .sort((a, b) => (Number(a.orden_entrega) || 0) - (Number(b.orden_entrega) || 0));
    const mezclada = cadenaMezclada(fijos, byId);
    let chain = fijos.map((parada) => parada.id);
    for (const nuevo of paradas.filter((parada) => !parada.orden_manual)) {
      chain = insertarEnHueco(chain, nuevo, matrix, indexOf, byId, mezclada);
    }
    return chain;
  }

  if (modo === 'circular') {
    const zonal = ordenPorZonas(paradas, bodega, true);
    if (zonal) return zonal;
  }
  if (modo !== 'hora') {
    const zonal = ordenPorZonas(paradas, bodega, false);
    if (zonal) return zonal;
    return ordenDesdeBodega(ids, matrix);
  }

  const manana = paradas.filter((parada) => franjaDeHorario(parada.horario) === 'manana').map((parada) => parada.id);
  const tarde = paradas.filter((parada) => franjaDeHorario(parada.horario) === 'tarde').map((parada) => parada.id);
  const libres = paradas.filter((parada) => !franjaDeHorario(parada.horario));
  const mananaOrden = nearestFrom(manana, matrix, indexOf, 0);
  const startTarde = mananaOrden.length ? indexOf.get(mananaOrden[mananaOrden.length - 1]) : 0;
  const tardeOrden = nearestFrom(tarde, matrix, indexOf, startTarde);
  let chain = [...mananaOrden, ...tardeOrden];
  for (const libre of libres) {
    chain = insertarEnHueco(chain, libre, matrix, indexOf, byId, false);
  }
  return chain;
}

function franjaEnCadena(chain, id, byId) {
  const fija = franjaDeHorario(byId.get(id)?.horario);
  if (fija) return fija;
  const idx = chain.indexOf(id);
  for (let i = 0; i < idx; i += 1) {
    if (franjaDeHorario(byId.get(chain[i])?.horario) === 'tarde') return 'tarde';
  }
  return 'manana';
}

function asignacionesDeOrden(paradas, chain) {
  const byId = new Map((paradas || []).map((parada) => [parada.id, parada]));
  return (chain || []).map((id, index) => ({
    id,
    orden_entrega: index + 1,
    franja: franjaEnCadena(chain, id, byId),
  }));
}

module.exports = {
  nearestNeighbor,
  ordenDesdeBodega,
  ordenCircular,
  distanceMatrix,
  ordenSinPisarManual,
  matrizLinea,
  ordenRuta,
  asignacionesDeOrden,
  BODEGA_ID,
};
