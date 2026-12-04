const {
  consultasDeDireccion,
  elegirMejor,
  normalizarDireccionMx,
  pinAceptable,
  resolverDireccion,
} = require('./controller');

test('normalizarDireccionMx quita Esquina', () => {
  expect(normalizarDireccionMx('Av. Nazas, Teresa de Calcuta 300 Esquina, Universal')).toBe(
    'Av. Nazas, Teresa de Calcuta 300, Universal',
  );
});

test('consultasDeDireccion saca la calle con número', () => {
  const q = consultasDeDireccion(
    'Av. Nazas, Teresa de Calcuta 300 Esquina, Universal, 34165 Durango, Dgo.',
    { ciudad: 'Durango', estado: 'Durango', codigo_postal: '34165' },
  );
  expect(q[0]).toMatch(/Teresa de Calcuta 300/i);
});

test('elegirMejor prefiere street_address ROOFTOP sobre route', () => {
  const best = elegirMejor([
    {
      types: ['route'],
      geometry: { location: { lat: 24.04, lng: -104.67 }, location_type: 'GEOMETRIC_CENTER' },
      formatted_address: 'Av. Nazas, Durango',
      place_id: 'nazas',
    },
    {
      types: ['street_address'],
      geometry: { location: { lat: 24.012, lng: -104.655 }, location_type: 'ROOFTOP' },
      formatted_address: 'Teresa de Calcuta 300, Universal, 34165 Durango',
      place_id: 'teresa',
    },
  ]);
  expect(best.place_id).toBe('teresa');
});

test('pinAceptable rechaza centro de ciudad y >25 km', () => {
  const bodega = { lat: 24.0277, lng: -104.6532 };
  expect(pinAceptable({
    lat: 24.0277,
    lng: -104.6532,
    types: ['locality'],
    geocode_precision: 'APPROXIMATE',
    formatted_address: 'Durango, México',
  }, bodega)).toBe(false);
  expect(pinAceptable({
    lat: 25.5,
    lng: -103.5,
    types: ['street_address'],
    geocode_precision: 'ROOFTOP',
    formatted_address: 'Calle X, Durango',
  }, bodega)).toBe(false);
});

test('resolverDireccion gana Teresa de Calcuta sobre Av Nazas', async () => {
  const httpGet = jest.fn(async () => ({
    data: {
      status: 'OK',
      results: [
        {
          types: ['route'],
          geometry: { location: { lat: 24.04, lng: -104.67 }, location_type: 'GEOMETRIC_CENTER' },
          formatted_address: 'Av. Nazas, Durango, Dgo.',
          place_id: 'nazas',
        },
        {
          types: ['street_address'],
          geometry: { location: { lat: 24.012, lng: -104.655 }, location_type: 'ROOFTOP' },
          formatted_address: 'Teresa de Calcuta 300, Universal, 34165 Durango, Dgo.',
          place_id: 'teresa',
        },
      ],
    },
  }));
  const pin = await resolverDireccion({
    address: 'Av. Nazas, Teresa de Calcuta 300 Esquina, Universal, 34165 Durango, Dgo.',
    ciudad: 'Durango',
    estado: 'Durango',
    codigo_postal: '34165',
  }, 'k', httpGet);
  expect(pin.place_id).toBe('teresa');
});

test('resolverDireccion cae a Places si geocode es APPROXIMATE', async () => {
  const httpGet = jest.fn(async (url) => {
    if (String(url).includes('geocode')) {
      return {
        data: {
          status: 'OK',
          results: [{
            types: ['locality', 'political'],
            geometry: { location: { lat: 24.0277, lng: -104.6532 }, location_type: 'APPROXIMATE' },
            formatted_address: 'Durango, México',
            place_id: 'city',
          }],
        },
      };
    }
    return {
      data: {
        status: 'OK',
        results: [{
          types: ['street_address'],
          geometry: { location: { lat: 24.01, lng: -104.65 } },
          formatted_address: 'Teresa de Calcuta 300, Durango, Dgo.',
          place_id: 'places-teresa',
        }],
      },
    };
  });
  const pin = await resolverDireccion({
    address: 'Teresa de Calcuta 300',
    ciudad: 'Durango',
    estado: 'Durango',
    codigo_postal: '34165',
  }, 'k', httpGet);
  expect(pin.place_id).toBe('places-teresa');
});

test('resolverDireccion falla si el pin sigue a más de 25 km', async () => {
  const httpGet = jest.fn(async () => ({
    data: {
      status: 'OK',
      results: [{
        types: ['street_address'],
        geometry: { location: { lat: 25.5, lng: -103.5 }, location_type: 'ROOFTOP' },
        formatted_address: 'Calle X, Durango',
        place_id: 'lejos',
      }],
    },
  }));
  const pin = await resolverDireccion({
    address: 'Calle X 1',
    ciudad: 'Durango',
    estado: 'Durango',
  }, 'k', httpGet);
  expect(pin).toBeNull();
});
