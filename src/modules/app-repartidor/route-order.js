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

const MS_A_METROS = 8.33;

function costoHibrido(metros, segundos) {
  const m = Number(metros);
  if (!Number.isFinite(m)) return Infinity;
  const s = Number(segundos);
  if (!Number.isFinite(s)) return m;
  return 0.75 * m + 0.25 * s * MS_A_METROS;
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
      element.status === 'OK'
        ? costoHibrido(element.distance?.value, element.duration?.value)
        : Infinity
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

function maxMetros(puntos, ref) {
  let max = 0;
  for (const punto of puntos || []) {
    const metros = metrosLinea(punto, ref);
    if (metros > max) max = metros;
  }
  return max;
}

function wrapDelta(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

const CONO_RAD = Math.PI / 4;

function xyDesde(origen, punto) {
  const lat = ((Number(punto.lat) + Number(origen.lat)) / 2) * Math.PI / 180;
  return {
    x: (Number(punto.lng) - Number(origen.lng)) * 111000 * Math.cos(lat),
    y: (Number(punto.lat) - Number(origen.lat)) * 111000,
  };
}

function pinesLejanos(puntos, origen) {
  const max = maxMetros(puntos, origen) || 1;
  const far = puntos.filter((punto) => metrosLinea(origen, punto) >= max * 0.55);
  return { max, far: far.length ? far : puntos.slice() };
}

function ventanasLejanas(puntos, origen) {
  const { max, far } = pinesLejanos(puntos, origen);
  const scored = far.map((pin) => {
    const az = angulo(origen, pin);
    let suma = 0;
    const miembros = [];
    for (const other of far) {
      if (Math.abs(wrapDelta(angulo(origen, other), az)) > CONO_RAD + 1e-6) continue;
      suma += 1 + metrosLinea(origen, other) / max;
      miembros.push(other);
    }
    return { pin, az, suma, miembros };
  });
  scored.sort((a, b) => b.suma - a.suma);
  const best = scored[0];
  const second = scored.find((row) => Math.abs(wrapDelta(row.az, best.az)) > CONO_RAD);
  return { best, second };
}

function ejeDe(origen, cluster) {
  const c = centroDe(cluster.length ? cluster : [origen]);
  const p = xyDesde(origen, c);
  const n = Math.hypot(p.x, p.y) || 1;
  return { x: p.x / n, y: p.y / n };
}

function uvDe(origen, eje, punto) {
  const p = xyDesde(origen, punto);
  return { u: p.x * eje.x + p.y * eje.y, v: p.x * -eje.y + p.y * eje.x };
}

function prefijoColonia(lista) {
  if (!lista.length) return { prefix: [], rest: [] };
  const primero = lista[0];
  let k = 1;
  while (k < lista.length && metrosLinea(primero, lista[k]) <= CERCA_M) k += 1;
  return { prefix: lista.slice(0, k), rest: lista.slice(k) };
}

function idsDe(puntos) {
  return (puntos || []).map((punto) => punto.id);
}

function tourOval(puntos, origen, cluster, exteriorSign, matrix, indexOf, byId) {
  const salida = coloniaAlSalir(rotarAlCercano(puntos.slice(), origen));
  const { prefix, rest } = prefijoColonia(salida);
  if (!rest.length) return idsDe(prefix);
  const eje = ejeDe(origen, cluster.length ? cluster : rest);
  const ext = exteriorSign != null
    ? exteriorSign
    : (uvDe(origen, eje, centroDe(puntos)).v >= 0 ? -1 : 1);
  let vertex = rest[0];
  let maxU = uvDe(origen, eje, vertex).u;
  for (const punto of rest) {
    const u = uvDe(origen, eje, punto).u;
    if (u > maxU) {
      maxU = u;
      vertex = punto;
    }
  }
  const idaPts = [];
  const vueltaPts = [];
  for (const punto of rest) {
    if (punto === vertex || uvDe(origen, eje, punto).v * ext >= 0) idaPts.push(punto);
    else vueltaPts.push(punto);
  }
  idaPts.sort((a, b) => uvDe(origen, eje, a).u - uvDe(origen, eje, b).u);
  const startIda = prefix.length ? (indexOf.get(prefix[prefix.length - 1].id) ?? 0) : 0;
  const idaIds = nearestFrom(idsDe(encadenarCerca(idaPts)), matrix, indexOf, startIda);
  const lastIda = idaIds[idaIds.length - 1] ?? prefix[prefix.length - 1]?.id;
  const startVuelta = lastIda != null ? (indexOf.get(lastIda) ?? 0) : 0;
  const vueltaIds = nearestFrom(idsDe(vueltaPts), matrix, indexOf, startVuelta);
  const chain = idsDe(prefix).concat(idaIds, vueltaIds);
  return pulirTour(chain, matrix, indexOf, byId, origen, prefix.length);
}

function tourLibre(puntos, origen, matrix, indexOf, byId, cw) {
  const centro = centroDe(puntos);
  const polar = rotarAlCercano(
    puntos.slice().sort((a, b) => (cw ? angulo(centro, a) - angulo(centro, b) : angulo(centro, b) - angulo(centro, a))),
    origen,
  );
  const salida = encadenarCerca(coloniaAlSalir(polar));
  const { prefix } = prefijoColonia(salida);
  return pulirTour(idsDe(salida), matrix, indexOf, byId, origen, prefix.length);
}

function scoreTour(chain, matrix, indexOf, byId, origen) {
  if (!chain.length) return Infinity;
  const total = largoAbierto(chain, matrix, indexOf, byId, origen);
  const cierre = costoArco(chain[chain.length - 1], null, matrix, indexOf, byId, origen);
  return total + 1.5 * cierre + penalizarDePaso(chain, matrix, indexOf, byId, origen);
}

function pulirTour(ids, matrix, indexOf, byId, origen, nAncla) {
  if (!ids || ids.length < 4) return ids || [];
  let tour = ids.slice();
  const ancla = Math.max(0, nAncla || 0);
  let moved = true;
  let guard = 0;
  while (moved && guard < 40) {
    moved = false;
    guard += 1;
    const base = scoreTour(tour, matrix, indexOf, byId, origen);
    for (const len of [1, 2]) {
      for (let i = ancla; i + len <= tour.length; i += 1) {
        const chunk = tour.slice(i, i + len);
        const without = tour.slice(0, i).concat(tour.slice(i + len));
        for (let pos = ancla; pos <= without.length; pos += 1) {
          if (pos === i) continue;
          const cand = without.slice(0, pos).concat(chunk, without.slice(pos));
          if (scoreTour(cand, matrix, indexOf, byId, origen) + 0.5 < base) {
            tour = cand;
            moved = true;
            i = tour.length;
            break;
          }
        }
      }
    }
    if (moved) continue;
    for (let i = ancla; i < tour.length - 1; i += 1) {
      for (let j = i + 2; j < tour.length; j += 1) {
        const cand = tour.slice(0, i).concat(tour.slice(i, j + 1).reverse(), tour.slice(j + 1));
        if (scoreTour(cand, matrix, indexOf, byId, origen) + 0.5 < base) {
          tour = cand;
          moved = true;
          i = tour.length;
          break;
        }
      }
    }
  }
  const dePaso = pasarPorElCamino(tour, matrix, indexOf, byId, origen);
  if (scoreTour(dePaso, matrix, indexOf, byId, origen) + 0.5 < scoreTour(tour, matrix, indexOf, byId, origen)) {
    return dePaso;
  }
  return tour;
}

function mejorCandidato(cands, matrix, indexOf, byId, origen, ids) {
  const seen = new Set();
  let best = null;
  let bestScore = Infinity;
  for (const cand of cands) {
    if (!cand || cand.length !== ids.length) continue;
    if (new Set(cand).size !== ids.length) continue;
    const key = cand.join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    const score = scoreTour(cand, matrix, indexOf, byId, origen);
    if (best == null || score < bestScore) {
      bestScore = score;
      best = cand;
    }
  }
  return best;
}

function tienePunto(parada) {
  const lat = Number(parada?.lat);
  const lng = Number(parada?.lng);
  return Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0);
}

function ordenPorZonas(paradas, bodega, matrix) {
  const conPunto = [];
  const sinPunto = [];
  for (const parada of paradas || []) {
    if (tienePunto(parada)) conPunto.push(parada);
    else sinPunto.push(parada);
  }
  if (!conPunto.length) return null;
  const origen = tienePunto(bodega) ? bodega : conPunto[0];
  if (conPunto.length === 1) return [conPunto[0].id, ...sinPunto.map((parada) => parada.id)];
  const indexOf = indexOfIds((paradas || []).map((parada) => parada.id));
  const byId = new Map(conPunto.map((punto) => [punto.id, punto]));
  const { best, second } = ventanasLejanas(conPunto, origen);
  const ids = conPunto.map((punto) => punto.id);
  const cands = [
    tourOval(conPunto, origen, best.miembros, 1, matrix, indexOf, byId),
    tourOval(conPunto, origen, best.miembros, -1, matrix, indexOf, byId),
    second ? tourOval(conPunto, origen, second.miembros, null, matrix, indexOf, byId) : null,
    tourLibre(conPunto, origen, matrix, indexOf, byId, true),
  ];
  const ganador = mejorCandidato(cands, matrix, indexOf, byId, origen, ids)
    || tourLibre(conPunto, origen, matrix, indexOf, byId, true);
  return [...ganador, ...sinPunto.map((parada) => parada.id)];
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

const DESVIO_M = 500;

// un pin a ≤500 m de un tramo de ida se cobra: si no, el regreso a bodega lo deja para el final
function penalizarDePaso(chain, matrix, indexOf, byId, origen) {
  let pen = 0;
  for (let i = 0; i < chain.length - 1; i += 1) {
    const a = chain[i];
    const c = chain[i + 1];
    const dA = metrosLinea(origen, byId.get(a));
    const dC = metrosLinea(origen, byId.get(c));
    if (dC + 30 < dA) continue;
    for (let j = i + 2; j < chain.length; j += 1) {
      const extra = costoArco(a, chain[j], matrix, indexOf, byId, origen)
        + costoArco(chain[j], c, matrix, indexOf, byId, origen)
        - costoArco(a, c, matrix, indexOf, byId, origen);
      if (extra <= DESVIO_M) pen += extra;
    }
  }
  return pen;
}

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
        if (dB > dC + 30) continue;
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
  costoHibrido,
  ventanasLejanas,
  BODEGA_ID,
};
