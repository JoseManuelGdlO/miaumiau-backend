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

function ordenCircular(paradas, bodega) {
  return ordenPorZonas(paradas, bodega, null);
}

const CERCA_M = 1800;
const SUR_M = 1800;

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

function centroDe(puntos) {
  return {
    lat: puntos.reduce((suma, punto) => suma + Number(punto.lat), 0) / puntos.length,
    lng: puntos.reduce((suma, punto) => suma + Number(punto.lng), 0) / puntos.length,
  };
}

function rotarAlCercano(lista, origen) {
  const cercano = lista.reduce((mejor, punto) => (
    metrosLinea(origen, punto) < metrosLinea(origen, mejor) ? punto : mejor
  ));
  const indice = lista.indexOf(cercano);
  return lista.slice(indice).concat(lista.slice(0, indice));
}

function orientarAlSur(ids, paradas) {
  const byId = new Map((paradas || []).map((parada) => [parada.id, parada]));
  const chain = (ids || []).filter((id) => byId.has(id));
  if (chain.length < 3) return chain;
  const primero = byId.get(chain[0]);
  let corte = 1;
  while (corte < chain.length && metrosLinea(primero, byId.get(chain[corte])) <= SUR_M) corte += 1;
  if (corte >= chain.length - 1) return chain;
  const resto = chain.slice(corte);
  const a = byId.get(resto[0]);
  const b = byId.get(resto[resto.length - 1]);
  if (a && b && Number(a.lat) > Number(b.lat)) return chain.slice(0, corte).concat(resto.reverse());
  return chain;
}

function sentidoNorte(lista) {
  const salida = lista.find((punto) => metrosLinea(lista[0], punto) > CERCA_M);
  return Number(salida ? salida.lat : lista[Math.min(1, lista.length - 1)].lat);
}

function quiereSur(lista, origen, centro) {
  const primero = lista[0];
  let max = 0;
  for (const punto of lista) {
    const metros = metrosLinea(origen, punto);
    if (metros > max) max = metros;
  }
  const lejos = max * 0.55;
  let sur = 0;
  let norte = 0;
  for (const punto of lista) {
    if (punto === primero || metrosLinea(primero, punto) <= CERCA_M) continue;
    if (metrosLinea(origen, punto) > lejos) continue;
    if (Number(punto.lng) < Number(centro.lng) && Number(punto.lat) >= Number(origen.lat)) continue;
    if (Number(punto.lat) < Number(origen.lat)) sur += 1;
    else norte += 1;
  }
  return sur >= norte;
}

function coloniaAlSalir(lista) {
  const primero = lista[0];
  const colonia = lista.filter((punto) => punto !== primero && metrosLinea(primero, punto) <= CERCA_M)
    .sort((a, b) => metrosLinea(primero, b) - metrosLinea(primero, a));
  if (!colonia.length) return lista;
  const ids = new Set(colonia.map((punto) => punto.id));
  return [primero, ...colonia, ...lista.filter((punto) => punto !== primero && !ids.has(punto.id))];
}

function encadenarCerca(lista) {
  if (!lista || lista.length < 3) return lista;
  const left = lista.slice();
  const out = [left.shift()];
  while (left.length) {
    const last = out[out.length - 1];
    if (metrosLinea(last, left[0]) > CERCA_M) {
      let best = -1;
      let bestD = CERCA_M;
      for (let i = 1; i < left.length; i += 1) {
        const d = metrosLinea(last, left[i]);
        if (d <= bestD) {
          bestD = d;
          best = i;
        }
      }
      if (best >= 0) {
        out.push(left.splice(best, 1)[0]);
        continue;
      }
    }
    out.push(left.shift());
  }
  return out;
}

const RAYO_SUR = 12 * Math.PI / 180;

function cascoAlSur(lista, centro) {
  if (!lista || lista.length < 3) return lista;
  const primero = lista[0];
  const out = lista.slice();
  let moved = true;
  while (moved) {
    moved = false;
    for (let i = 1; i < out.length - 1; i += 1) {
      const a = out[i];
      const b = out[i + 1];
      if (metrosLinea(primero, a) <= CERCA_M || metrosLinea(primero, b) <= CERCA_M) continue;
      if (Number(a.lat) > Number(centro.lat) || Number(b.lat) > Number(centro.lat)) continue;
      const dAng = Math.abs(angulo(centro, a) - angulo(centro, b));
      const delta = Math.min(dAng, Math.PI * 2 - dAng);
      if (delta > RAYO_SUR) continue;
      if (metrosLinea(centro, b) <= metrosLinea(centro, a) + 50) continue;
      out[i] = b;
      out[i + 1] = a;
      moved = true;
    }
  }
  return out;
}

function sateliteDeLejos(punto, lista, isFar) {
  let best = null;
  let bestD = Infinity;
  for (const other of lista || []) {
    if (other === punto) continue;
    const d = metrosLinea(punto, other);
    if (d < bestD) {
      bestD = d;
      best = other;
    }
  }
  return Boolean(best && isFar(best));
}

function maxMetros(puntos, ref) {
  let max = 0;
  for (const punto of puntos || []) {
    const metros = metrosLinea(punto, ref);
    if (metros > max) max = metros;
  }
  return max;
}

function partirRegreso(lista, origen, centro, matrix, indexOf) {
  if (!lista || lista.length < 4) return lista;
  const primero = lista[0];
  const umbral = maxMetros(lista, origen) * 0.55;
  const radio = maxMetros(lista, centro) * 0.5; // shortcut: inward vs racimo, OR-Tools si un pin se cuela
  const isFar = (punto) => metrosLinea(origen, punto) >= umbral;
  let firstFar = -1;
  let lastFar = -1;
  lista.forEach((punto, index) => {
    if (!isFar(punto)) return;
    if (firstFar < 0) firstFar = index;
    lastFar = index;
  });
  if (firstFar < 0) return lista;
  const inward = [];
  const keep = [];
  lista.forEach((punto, index) => {
    const fueraColonia = index > 0 && metrosLinea(primero, punto) > CERCA_M;
    if (fueraColonia && index >= firstFar && index <= lastFar && !isFar(punto) && !sateliteDeLejos(punto, lista, isFar)) {
      inward.push(punto);
      return;
    }
    if (fueraColonia && index > lastFar && metrosLinea(punto, centro) <= radio) {
      inward.push(punto);
      return;
    }
    keep.push(punto);
  });
  let lastFarKeep = -1;
  keep.forEach((punto, index) => {
    if (isFar(punto)) lastFarKeep = index;
  });
  if (lastFarKeep < 0) lastFarKeep = keep.length - 1;
  const ida = keep.slice(0, lastFarKeep + 1);
  const leftover = keep.slice(lastFarKeep + 1);
  let firstFarKeep = 0;
  while (firstFarKeep < ida.length && !isFar(ida[firstFarKeep])) firstFarKeep += 1;
  const prefix = ida.slice(0, firstFarKeep);
  const far = ida.slice(firstFarKeep);
  const byId = new Map(lista.map((punto) => [punto.id, punto]));
  const farIds = far.length <= 1
    ? far.map((punto) => punto.id)
    : [far[0].id, ...nearestFrom(far.slice(1).map((punto) => punto.id), matrix, indexOf, indexOf.get(far[0].id))];
  const lastIda = farIds[farIds.length - 1] ?? prefix[prefix.length - 1]?.id;
  const startVuelta = lastIda != null ? (indexOf.get(lastIda) ?? 0) : 0;
  const vuelta = inward.concat(leftover);
  const vueltaIds = vuelta.length <= 1
    ? vuelta.map((punto) => punto.id)
    : nearestFrom(vuelta.map((punto) => punto.id), matrix, indexOf, startVuelta);
  return prefix.concat(
    farIds.map((id) => byId.get(id)).filter(Boolean),
    vueltaIds.map((id) => byId.get(id)).filter(Boolean),
  );
}

function ordenPorZonas(paradas, bodega, matrix) {
  const conPunto = [];
  const sinPunto = [];
  for (const parada of paradas || []) {
    if (Number.isFinite(Number(parada.lat)) && Number.isFinite(Number(parada.lng))) conPunto.push(parada);
    else sinPunto.push(parada);
  }
  if (!conPunto.length) return null;
  const origen = Number.isFinite(Number(bodega?.lat)) && Number.isFinite(Number(bodega?.lng))
    ? bodega
    : conPunto[0];
  if (conPunto.length === 1) return [conPunto[0].id, ...sinPunto.map((parada) => parada.id)];
  const centro = centroDe(conPunto);
  const horario = rotarAlCercano(conPunto.slice().sort((a, b) => angulo(centro, a) - angulo(centro, b)), origen);
  const antihorario = rotarAlCercano(conPunto.slice().sort((a, b) => angulo(centro, b) - angulo(centro, a)), origen);
  const norte = sentidoNorte(horario) >= sentidoNorte(antihorario) ? horario : antihorario;
  const salida = coloniaAlSalir(norte);
  const ids = quiereSur(salida, origen, centro)
    ? orientarAlSur(salida.map((punto) => punto.id), conPunto)
    : salida.map((punto) => punto.id);
  const byId = new Map(conPunto.map((punto) => [punto.id, punto]));
  const cerca = encadenarCerca(cascoAlSur(ids.map((id) => byId.get(id)).filter(Boolean), centro));
  const indexOf = indexOfIds(conPunto.map((punto) => punto.id));
  const elegido = partirRegreso(cerca, origen, centro, matrix, indexOf);
  return [...elegido.map((punto) => punto.id), ...sinPunto.map((parada) => parada.id)];
}

function costoArco(fromId, toId, matrix, indexOf, byId, origen) {
  const fi = fromId == null ? 0 : indexOf.get(fromId);
  const ti = toId == null ? 0 : indexOf.get(toId);
  const metros = costo(matrix, fi, ti);
  if (Number.isFinite(metros) && metros !== Infinity) return metros;
  const from = fromId == null ? origen : byId.get(fromId);
  const to = toId == null ? origen : byId.get(toId);
  return metrosLinea(from, to);
}

function largoAbierto(chain, matrix, indexOf, byId, origen) {
  if (!chain.length) return 0;
  let total = costoArco(null, chain[0], matrix, indexOf, byId, origen);
  for (let i = 0; i < chain.length - 1; i += 1) {
    total += costoArco(chain[i], chain[i + 1], matrix, indexOf, byId, origen);
  }
  return total;
}

const DESVIO_M = 400;

function pasarPorElCamino(chain, matrix, indexOf, byId, origen) {
  let tour = chain.slice();
  let moved = true;
  let guard = 0;
  while (moved && guard < 40) {
    moved = false;
    guard += 1;
    const nodes = [...tour];
    outer: for (let i = 0; i < nodes.length - 1; i += 1) {
      const a = nodes[i];
      const c = nodes[i + 1];
      for (const b of tour) {
        if (b === a || b === c || b === tour[0]) continue;
        const extra = costoArco(a, b, matrix, indexOf, byId, origen)
          + costoArco(b, c, matrix, indexOf, byId, origen)
          - costoArco(a, c, matrix, indexOf, byId, origen);
        if (extra > DESVIO_M) continue;
        const dA = metrosLinea(origen, byId.get(a));
        const dB = metrosLinea(origen, byId.get(b));
        const dC = c == null ? 0 : metrosLinea(origen, byId.get(c));
        if (dC + 30 < dA) continue;
        if (dB < dA - 30 || dB > dC + 30) continue;
        const without = tour.filter((id) => id !== b);
        const insertAt = without.indexOf(a) + 1;
        tour = without.slice(0, insertAt).concat(b, without.slice(insertAt));
        moved = true;
        break outer;
      }
    }
  }
  return tour;
}

function refinarTourGoogle(chain, paradas, matrix, bodega) {
  if (!Array.isArray(chain) || chain.length < 3) return chain || [];
  const ids = (paradas || []).map((parada) => parada.id);
  const indexOf = indexOfIds(ids);
  const byId = new Map((paradas || []).map((parada) => [parada.id, parada]));
  const origen = Number.isFinite(Number(bodega?.lat)) && Number.isFinite(Number(bodega?.lng))
    ? bodega
    : byId.get(chain[0]);
  if (!origen) return chain;
  const proposed = pasarPorElCamino(chain, matrix, indexOf, byId, origen);
  const antes = largoAbierto(chain, matrix, indexOf, byId, origen);
  const despues = largoAbierto(proposed, matrix, indexOf, byId, origen);
  return despues + 0.5 < antes ? proposed : chain;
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

function matrizGrupo(grupo, matrix, indexOf) {
  const idx = [0, ...(grupo || []).map((parada) => indexOf.get(parada.id))];
  return idx.map((i) => idx.map((j) => costo(matrix, i, j)));
}

function ordenSpoke(grupo, bodega, matrix, indexOf, startIdx) {
  if (!grupo.length) return [];
  const zonal = ordenPorZonas(grupo, bodega, matrizGrupo(grupo, matrix, indexOf));
  if (zonal) return zonal;
  return nearestFrom(grupo.map((parada) => parada.id), matrix, indexOf, startIdx);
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

  // circular y distancia: barrido Spoke, sin franja de horario
  if (modo === 'circular') {
    const zonal = ordenPorZonas(paradas, bodega, matrix);
    if (zonal) return zonal;
  }
  if (modo !== 'hora') {
    const zonal = ordenPorZonas(paradas, bodega, matrix);
    if (zonal) return zonal;
    return ordenDesdeBodega(ids, matrix);
  }

  const manana = paradas.filter((parada) => franjaDeHorario(parada.horario) === 'manana');
  const tarde = paradas.filter((parada) => franjaDeHorario(parada.horario) === 'tarde');
  const libres = paradas.filter((parada) => !franjaDeHorario(parada.horario));
  const mananaOrden = ordenSpoke(manana, bodega, matrix, indexOf, 0);
  const startTarde = mananaOrden.length ? indexOf.get(mananaOrden[mananaOrden.length - 1]) : 0;
  const tardeOrden = ordenSpoke(tarde, bodega, matrix, indexOf, startTarde);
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
  orientarAlSur,
  refinarTourGoogle,
  asignacionesDeOrden,
  BODEGA_ID,
};
