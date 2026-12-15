const {
  HORARIO_DEFECTO,
  dentroDeHorario,
  mensajeHorario,
  validarRango,
  leerHorarioCarga,
  guardarHorarioCarga,
} = require('./horario-carga');

function modelo(store) {
  const envolver = (row) => ({
    async update(valores) {
      Object.assign(row, valores, { updated_at: new Date('2026-12-15T18:11:00.000Z') });
    },
    async reload() {},
    get() {
      return { ...row };
    },
  });
  return {
    async findOne() {
      return store.row ? envolver(store.row) : null;
    },
    async create(valores) {
      store.row = { ...valores, updated_at: new Date('2026-12-15T18:11:00.000Z') };
      return envolver(store.row);
    },
  };
}

test('el rango 15:00 a 20:00 es inclusivo en los extremos', () => {
  const horario = HORARIO_DEFECTO;
  expect(dentroDeHorario('2026-12-14T14:59:00-06:00', horario)).toBe(false);
  expect(dentroDeHorario('2026-12-14T15:00:00-06:00', horario)).toBe(true);
  expect(dentroDeHorario('2026-12-14T17:30:00-06:00', horario)).toBe(true);
  expect(dentroDeHorario('2026-12-14T20:00:00-06:00', horario)).toBe(true);
  expect(dentroDeHorario('2026-12-14T20:00:59-06:00', horario)).toBe(true);
  expect(dentroDeHorario('2026-12-14T20:01:00-06:00', horario)).toBe(false);
  expect(mensajeHorario(horario)).toBe(
    'La carga quedó fuera del horario configurado (15:00 a 20:00).',
  );
});

test('guardar un rango nuevo se lee enseguida, sin reiniciar', async () => {
  const Configuracion = modelo({ row: null });
  await guardarHorarioCarga({
    hora_inicio: '14:00',
    hora_fin: '19:00',
    usuarioId: 7,
    Configuracion,
  });
  const horario = await leerHorarioCarga({ Configuracion });
  expect(horario.hora_inicio).toBe('14:00');
  expect(horario.hora_fin).toBe('19:00');
  expect(horario.actualizado_por).toBe(7);
  expect(dentroDeHorario('2026-12-14T14:30:00-06:00', horario)).toBe(true);
  expect(dentroDeHorario('2026-12-14T19:00:00-06:00', horario)).toBe(true);
  expect(dentroDeHorario('2026-12-14T19:01:00-06:00', horario)).toBe(false);
  expect(mensajeHorario(horario)).toBe(
    'La carga quedó fuera del horario configurado (14:00 a 19:00).',
  );
});

test('la hora de inicio tiene que ser menor que la de fin', () => {
  expect(() => validarRango('20:00', '15:00')).toThrow('menor');
  expect(() => validarRango('15:00', '15:00')).toThrow('menor');
  expect(() => validarRango('quince', '20:00')).toThrow('HH:mm');
});
