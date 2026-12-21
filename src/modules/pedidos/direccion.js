function limpio(valor, max) {
  return String(valor || '').trim().slice(0, max);
}

function partesDe(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const partes = {
    calle: limpio(raw.calle, 120),
    colonia: limpio(raw.colonia, 120),
    numero: limpio(raw.numero, 20),
    referencias: limpio(raw.referencias, 200),
  };
  if (!partes.calle && !partes.colonia && !partes.numero && !partes.referencias) return null;
  return partes;
}

function incluye(texto, pieza) {
  return Boolean(pieza) && String(texto || '').toLowerCase().includes(String(pieza).toLowerCase());
}

function componerDireccion(escrita, partes, codigoPostal) {
  const base = limpio(escrita, 500);
  const p = partesDe(partes) || { calle: '', colonia: '', numero: '', referencias: '' };
  const bits = [];
  if (base) bits.push(base);
  const calleNum = [p.calle, p.numero].filter(Boolean).join(' ');
  if (p.calle && !incluye(base, p.calle)) bits.push(calleNum || p.calle);
  else if (p.numero && !incluye(base, p.numero)) bits.push(p.numero);
  const junto = bits.join(', ');
  if (p.colonia && !incluye(junto, p.colonia)) bits.push(p.colonia);
  let texto = bits.join(', ');
  const cp = String(codigoPostal || '').replace(/\D/g, '').slice(0, 5);
  if (cp.length === 5 && !texto.includes(cp)) texto = texto ? `${texto}, ${cp}` : cp;
  if (p.referencias && !incluye(texto, p.referencias)) texto = `${texto}, Ref: ${p.referencias}`;
  return texto.slice(0, 500);
}

function busquedaDe(escrita, partes, codigoPostal, ciudad) {
  const p = partesDe(partes);
  const calleNum = p ? [p.calle, p.numero].filter(Boolean).join(' ') : '';
  return [calleNum || limpio(escrita, 500), p?.colonia, String(codigoPostal || '').replace(/\D/g, '').slice(0, 5), ciudad]
    .filter(Boolean)
    .join(', ');
}

function ocultasDe(raw) {
  if (!Array.isArray(raw)) return [];
  const vistas = new Set();
  const out = [];
  for (const item of raw) {
    const texto = limpio(item, 500);
    const clave = texto.toLowerCase();
    if (texto.length < 10 || vistas.has(clave)) continue;
    vistas.add(clave);
    out.push(texto);
    if (out.length >= 40) break;
  }
  return out;
}

module.exports = { partesDe, componerDireccion, busquedaDe, ocultasDe };
