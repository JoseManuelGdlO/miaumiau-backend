const { partesDe, componerDireccion, busquedaDe, ocultasDe } = require('./direccion');

test('compone calle, número, colonia y referencias sin repetir lo ya escrito', () => {
  const texto = componerDireccion(
    'Casa azul',
    { calle: 'Flor de Azahar', numero: '122', colonia: 'Bugambilias III', referencias: 'portón blanco' },
    '34237',
  );
  expect(texto).toBe('Casa azul, Flor de Azahar 122, Bugambilias III, 34237, Ref: portón blanco');
  expect(componerDireccion(texto, { calle: 'Flor de Azahar', numero: '122', colonia: 'Bugambilias III', referencias: 'portón blanco' }, '34237')).toBe(texto);
});

test('la búsqueda usa calle, número y colonia', () => {
  expect(busquedaDe('Casa azul', { calle: 'Flor de Azahar', numero: '122', colonia: 'Bugambilias III' }, '34237', 'Durango'))
    .toBe('Flor de Azahar 122, Bugambilias III, 34237, Durango');
});

test('partes vacías no se guardan y las ocultas se limpian', () => {
  expect(partesDe({ calle: '  ', colonia: '', numero: '', referencias: '' })).toBeNull();
  expect(ocultasDe(['Calle 1 larga', 'Calle 1 larga', 'corta', 3])).toEqual(['Calle 1 larga']);
});
