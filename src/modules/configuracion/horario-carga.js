const ID = 'horario_carga_gasolina';

const HORARIO_DEFECTO = {
  hora_inicio: '15:00',
  hora_fin: '20:00',
  zona_horaria: 'America/Mexico_City',
};

function normalizarHora(valor) {
  const match = String(valor ?? '').trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return null;
  const hora = Number(match[1]);
  const minuto = Number(match[2]);
  if (hora > 23 || minuto > 59) return null;
  return `${String(hora).padStart(2, '0')}:${String(minuto).padStart(2, '0')}`;
}

function minutos(hhmm) {
  const hora = normalizarHora(hhmm);
  if (!hora) return null;
  const [h, m] = hora.split(':').map(Number);
  return h * 60 + m;
}

function partesEnZona(iso, zona) {
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zona || HORARIO_DEFECTO.zona_horaria,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(fecha);
  const valor = (tipo) => parts.find((parte) => parte.type === tipo)?.value;
  const hora = Number(valor('hour'));
  const minuto = Number(valor('minute'));
  const anio = valor('year');
  const mes = valor('month');
  const dia = valor('day');
  if (!Number.isFinite(hora) || !Number.isFinite(minuto) || !anio || !mes || !dia) return null;
  return {
    minutos: (hora % 24) * 60 + minuto,
    fecha: `${anio}-${mes}-${dia}`,
  };
}

function horarioDe(row) {
  return {
    hora_inicio: normalizarHora(row?.hora_inicio) || HORARIO_DEFECTO.hora_inicio,
    hora_fin: normalizarHora(row?.hora_fin) || HORARIO_DEFECTO.hora_fin,
    zona_horaria: row?.zona_horaria || HORARIO_DEFECTO.zona_horaria,
    actualizado_por: row?.actualizado_por ?? null,
    updated_at: row?.updated_at ?? null,
  };
}

function dentroDeHorario(iso, horario = HORARIO_DEFECTO) {
  const partes = partesEnZona(iso, horario.zona_horaria);
  const inicio = minutos(horario.hora_inicio);
  const fin = minutos(horario.hora_fin);
  if (!partes || inicio == null || fin == null) return true;
  return partes.minutos >= inicio && partes.minutos <= fin;
}

function fechaEnZona(iso, zona = HORARIO_DEFECTO.zona_horaria) {
  return partesEnZona(iso, zona)?.fecha || null;
}

function mensajeHorario(horario = HORARIO_DEFECTO) {
  const inicio = normalizarHora(horario.hora_inicio) || HORARIO_DEFECTO.hora_inicio;
  const fin = normalizarHora(horario.hora_fin) || HORARIO_DEFECTO.hora_fin;
  return `La carga quedó fuera del horario configurado (${inicio} a ${fin}).`;
}

function validarRango(inicio, fin) {
  const horaInicio = normalizarHora(inicio);
  const horaFin = normalizarHora(fin);
  if (!horaInicio || !horaFin) {
    throw Object.assign(new Error('Usa horas en formato HH:mm'), { status: 422 });
  }
  if (minutos(horaInicio) >= minutos(horaFin)) {
    throw Object.assign(new Error('La hora de inicio tiene que ser menor que la hora de fin'), { status: 422 });
  }
  return { hora_inicio: horaInicio, hora_fin: horaFin };
}

function plano(row) {
  if (!row) return null;
  return typeof row.get === 'function' ? row.get({ plain: true }) : row;
}

async function leerHorarioCarga(deps = {}) {
  if (deps.horario) return horarioDe({ ...HORARIO_DEFECTO, ...deps.horario });
  try {
    const Configuracion = deps.Configuracion || require('../../models').Configuracion;
    const row = await Configuracion.findOne({ where: { identificador: ID } });
    return horarioDe(plano(row));
  } catch {
    return horarioDe(null);
  }
}

async function conAutor(horario, deps = {}) {
  if (!horario?.actualizado_por) return { ...horario, actualizado_por_nombre: null };
  try {
    const User = deps.User || require('../../models').User;
    const user = await User.findByPk(horario.actualizado_por, { attributes: ['nombre_completo'] });
    return { ...horario, actualizado_por_nombre: plano(user)?.nombre_completo || null };
  } catch {
    return { ...horario, actualizado_por_nombre: null };
  }
}

async function guardarHorarioCarga(deps = {}) {
  const rango = validarRango(deps.hora_inicio, deps.hora_fin);
  const Configuracion = deps.Configuracion || require('../../models').Configuracion;
  const valores = {
    hora_inicio: rango.hora_inicio,
    hora_fin: rango.hora_fin,
    zona_horaria: HORARIO_DEFECTO.zona_horaria,
    actualizado_por: deps.usuarioId ?? null,
  };
  const existente = await Configuracion.findOne({ where: { identificador: ID } });
  if (existente) {
    await existente.update(valores);
    if (typeof existente.reload === 'function') await existente.reload();
    return horarioDe({ ...plano(existente), ...valores });
  }
  const creado = await Configuracion.create({
    identificador: ID,
    nombre: 'Horario de carga de gasolina',
    descripcion: 'Rango en el que el repartidor puede registrar una carga de gasolina.',
    activo: true,
    ...valores,
  });
  return horarioDe(plano(creado));
}

module.exports = {
  ID,
  HORARIO_DEFECTO,
  normalizarHora,
  dentroDeHorario,
  fechaEnZona,
  mensajeHorario,
  validarRango,
  leerHorarioCarga,
  guardarHorarioCarga,
  conAutor,
};
