const { direccionDeRespaldo, enElEstado, cabeEnCiudad, isStreetFound, esDomicilio, esPinUtil, sugerenciasDeResultados, piezasDeDireccion, dentroDeBodega } = require('./controller');

test('una ciudad de prueba se busca como lugar de México', () => {
  expect(direccionDeRespaldo('Durango')).toBe('Durango, México');
  expect(direccionDeRespaldo('  ')).toBe('');
  expect(direccionDeRespaldo('A')).toBe('');
});

test('el nombre de la ciudad no cuenta como calle', () => {
  expect(piezasDeDireccion('Av. Vallarta 100, Guadalajara', 'Guadalajara').calles).toEqual(['vallarta']);
});

test('un pin de Guadalajara no pasa con la bodega de Durango', () => {
  expect(dentroDeBodega(
    { lat: 20.6597, lng: -103.3496 },
    { lat: 24.0148033, lng: -104.6931638 },
  )).toBe(false);
});

test('dirección fuera del departamento falla', () => {
  expect(enElEstado('Calle Independencia 12, Guadalajara, Jalisco, México', 'Durango')).toBe(false);
  expect(enElEstado('Calle Independencia 12, Durango, Durango, México', 'Durango')).toBe(true);
  expect(enElEstado('C. 5 de Febrero 10, 34000, Dgo., México', 'Durango')).toBe(true);
  expect(enElEstado('Castillo de Chapultepec 2679, El Fortín, 45066 Zapopan, Jal., México', 'Jalisco')).toBe(true);
  expect(cabeEnCiudad('Castillo de Chapultepec 2679, El Fortín, 45066 Zapopan, Jal., México', 'Guadalajara', 'Jalisco')).toBe(true);
});

test('una calle de Durango con nombre de otro estado sí cabe', () => {
  expect(cabeEnCiudad('Toma de Zacatecas 206, Benigno Montoya, 34195 Durango, Dgo., México', 'Durango', 'Durango')).toBe(true);
  expect(cabeEnCiudad('Calle Real 10, Durango, 34000 Chihuahua, México', 'Durango', 'Durango')).toBe(false);
  expect(cabeEnCiudad('Calle X, Zacatecas, Zac., México', 'Durango', 'Durango')).toBe(false);
});

test('el centro de ciudad no cuenta como domicilio', () => {
  expect(isStreetFound('Durango, Durango, México', 'Durango')).toBe(false);
  expect(isStreetFound('34000 Durango, Durango, México', 'Durango')).toBe(false);
  expect(isStreetFound('Melchor Ocampo 234, Zona Centro, 34000 Durango, Durango, México', 'Melchor Ocampo 234')).toBe(true);
  expect(isStreetFound('Calle Independencia 12, Durango, Durango, México', 'Independencia 12')).toBe(true);
  expect(isStreetFound('Guadalupe, 34100 Durango, Dgo., México', 'Guadalupe 10')).toBe(true);
  expect(esDomicilio({
    lat: 24.0277,
    lng: -104.6532,
    formatted_address: 'Durango, México',
    aproximado: true,
  }, 'Durango')).toBe(false);
  expect(esDomicilio({
    lat: 24.02,
    lng: -104.66,
    formatted_address: 'Calle Independencia 12, Durango, Durango, México',
    aproximado: false,
  }, 'Durango')).toBe(true);
  expect(esDomicilio({
    lat: 20.67,
    lng: -103.35,
    formatted_address: 'Calle Independencia 12, Guadalajara, Jalisco, México',
    aproximado: false,
  }, 'Durango')).toBe(false);
  expect(esPinUtil({
    lat: 24.02,
    lng: -104.66,
    formatted_address: 'Taquería El Fogón, Durango, México',
    types: ['restaurant', 'point_of_interest', 'establishment'],
  })).toBe(true);
  expect(esPinUtil({
    lat: 24.0277,
    lng: -104.6532,
    formatted_address: 'Durango, México',
    types: ['locality', 'political'],
  })).toBe(false);
});

test('sugerencias de calle sacan ruta y tiran otra ciudad', () => {
  const rows = sugerenciasDeResultados([
    {
      types: ['route'],
      formatted_address: 'Cobalto, Cd Industrial, Durango, Dgo., México',
      geometry: { location: { lat: 24.06, lng: -104.60 }, location_type: 'GEOMETRIC_CENTER' },
      address_components: [
        { types: ['route'], long_name: 'Cobalto' },
        { types: ['neighborhood'], long_name: 'Ciudad Industrial' },
        { types: ['sublocality_level_1'], long_name: 'Zona Industrial' },
      ],
    },
    {
      types: ['route'],
      formatted_address: 'Cobalto, Gómez Palacio, Dgo., México',
      geometry: { location: { lat: 25.56, lng: -103.49 }, location_type: 'GEOMETRIC_CENTER' },
      address_components: [{ types: ['route'], long_name: 'Cobalto' }],
    },
    {
      types: ['locality', 'political'],
      formatted_address: 'Durango, México',
      geometry: { location: { lat: 24.02, lng: -104.65 }, location_type: 'APPROXIMATE' },
    },
  ], { ciudad: 'Durango', estado: 'Durango', tipo: 'calle' });
  expect(rows).toHaveLength(1);
  expect(rows[0].calle).toBe('Cobalto');
  expect(rows[0].colonia).toBe('Ciudad Industrial');
});
