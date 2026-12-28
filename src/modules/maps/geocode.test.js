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

test('normalizarDireccionMx separa RodríguezColonia y 116pte', () => {
  expect(normalizarDireccionMx('Calle J. Guadalupe RodríguezColonia Villa de Guadalupe 201')).toBe(
    'Calle J. Guadalupe Rodríguez Villa de Guadalupe 201',
  );
  expect(normalizarDireccionMx('Calle 5 de febrero #116pte zona centro 34000')).toBe(
    'Calle 5 de febrero 116 zona centro 34000',
  );
});

test('consultasDeDireccion arma CP, colonia, calle y número', () => {
  const q = consultasDeDireccion(
    'Av. Nazas, Teresa de Calcuta 300 Esquina, Universal, 34165 Durango, Dgo.',
    { colonia: 'Universal', ciudad: 'Durango', estado: 'Bodega', codigo_postal: '34165' },
  );
  expect(q).toHaveLength(1);
  expect(q[0].startsWith('34165')).toBe(true);
  expect(q[0]).toMatch(/Universal/);
  expect(q[0]).toMatch(/Teresa de Calcuta 300/);
  expect(q[0]).toMatch(/Durango/);
  expect(q[0]).toMatch(/México/);
});

test('resolverDireccion consulta el CP y no reintenta si el pin ya sirve', async () => {
  const httpGet = jest.fn(async () => ({
    data: {
      status: 'OK',
      results: [{
        types: ['street_address'],
        geometry: { location: { lat: 24.013414, lng: -104.650432 }, location_type: 'ROOFTOP' },
        formatted_address: 'Teresa de Calcuta 300, Universal, 34165 Durango, Dgo., México',
        place_id: 'farmacia',
      }],
    },
  }));
  const pin = await resolverDireccion({
    address: 'Av. Nazas, Teresa de Calcuta 300 Esquina, Universal, 34165 Durango, Dgo.',
    ciudad: 'Durango',
    estado: 'Bodega',
    codigo_postal: '34165',
  }, 'k', httpGet);
  expect(pin.place_id).toBe('farmacia');
  const geocodes = httpGet.mock.calls.filter((call) => String(call[0]).includes('geocode'));
  expect(geocodes).toHaveLength(1);
  expect(geocodes[0][1].params.address.startsWith('34165')).toBe(true);
  expect(geocodes[0][1].params.address).toMatch(/Teresa de Calcuta 300/);
  expect(geocodes[0][1].params.components).toBe('country:MX|postal_code:34165');
});

test('resolverDireccion se queda con el pin de la dirección completa', async () => {
  const httpGet = jest.fn(async (_url, { params }) => {
    if (String(params.address).startsWith('Teresa')) {
      return {
        data: {
          status: 'OK',
          results: [{
            types: ['street_address'],
            geometry: { location: { lat: 24.013414, lng: -104.650432 }, location_type: 'ROOFTOP' },
            formatted_address: 'Teresa de Calcuta 300, Universal, 34165 Durango, Dgo.',
            place_id: 'farmacia',
          }],
        },
      };
    }
    return {
      data: {
        status: 'OK',
        results: [{
          types: ['premise', 'street_address'],
          geometry: { location: { lat: 24.013171, lng: -104.644983 }, location_type: 'ROOFTOP' },
          formatted_address: 'Calle Nazas 300, Universal, 34165 Durango, Dgo.',
          place_id: 'oxxo',
        }],
      },
    };
  });
  const pin = await resolverDireccion({
    address: 'Av. Nazas, Teresa de Calcuta 300 Esquina, Universal, 34165 Durango, Dgo.',
    ciudad: 'Durango',
    estado: 'Durango',
    codigo_postal: '34165',
  }, 'k', httpGet);
  expect(pin.place_id).toBe('oxxo');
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
          formatted_address: 'Teresa de Calcuta 300, 34165 Durango, Dgo., México',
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

test('resolverDireccion descarta otra calle y se queda con Eucalipto 247', async () => {
  let llamadas = 0;
  const httpGet = jest.fn(async (url) => {
    llamadas += 1;
    const places = String(url).includes('place');
    if (llamadas > 1 || places) {
      return {
        data: {
          status: 'OK',
          results: [{
            types: ['street_address'],
            geometry: { location: { lat: 24.027, lng: -104.655 }, location_type: 'ROOFTOP' },
            formatted_address: 'Calle Eucalipto 247, Nuevo Durango II, 34162 Durango, Dgo., México',
            place_id: 'eucalipto',
          }],
        },
      };
    }
    return {
      data: {
        status: 'OK',
        results: [{
          types: ['premise'],
          geometry: { location: { lat: 24.018674, lng: -104.702359 }, location_type: 'ROOFTOP' },
          formatted_address: 'Salón del Bosque, Los Olmos, Durango, Dgo.',
          place_id: 'bosque',
        }],
      },
    };
  });
  const pin = await resolverDireccion({
    address: 'Calle eucalipto #247 fraccionamiento nuevo Durango III Cp 34162',
    ciudad: 'Durango',
    estado: 'Durango',
    codigo_postal: '34162',
  }, 'k', httpGet);
  expect(pin.place_id).toBe('eucalipto');
  expect(pin.lat).toBe(24.027);
});

test('resolverDireccion falla si el pin sigue a más de 25 km', async () => {
  const httpGet = jest.fn(async () => ({
    data: {
      status: 'OK',
      results: [{
        types: ['street_address'],
        geometry: { location: { lat: 25.5, lng: -103.5 }, location_type: 'ROOFTOP' },
        formatted_address: 'Calle X 1, 34000 Durango, Dgo., México',
        place_id: 'lejos',
      }],
    },
  }));
  const pin = await resolverDireccion({
    address: 'Calle X 1',
    ciudad: 'Durango',
    estado: 'Bodega',
    bodega: { lat: 24.0277, lng: -104.6532 },
  }, 'k', httpGet);
  expect(pin).toBeNull();
});

test('consultasDeDireccion no repite la colonia si ya viene en la dirección', () => {
  const q = consultasDeDireccion(
    'Naranjo 143 fraccionamiento jardines del real I, 34208, Calle Naranjo',
    { colonia: 'jardines del real I', ciudad: 'Durango', estado: 'Durango', codigo_postal: '34208' },
  );
  expect(q[0].startsWith('34208, Naranjo 143')).toBe(true);
  expect(q[0]).not.toMatch(/^34208, jardines del real I,/i);
});

test('el código postal de la dirección gana sobre uno distinto', () => {
  const q = consultasDeDireccion(
    'C. Loma Escarpada 308, Loma Dorada, 34104 Durango, Dgo.',
    { ciudad: 'Durango', estado: 'Durango', codigo_postal: '34000' },
  );
  expect(q[0].startsWith('34104')).toBe(true);
  expect(q[0]).not.toMatch(/^34000/);
  const pegada = consultasDeDireccion(
    '34000, C. Loma Escarpada 308, Loma Dorada, 34104 Durango, Dgo.',
    { ciudad: 'Durango', estado: 'Durango', codigo_postal: '34000' },
  );
  expect(pegada[0].startsWith('34104')).toBe(true);
});

test('piezasDeDireccion separa RodríguezColonia', () => {
  const { piezasDeDireccion } = require('./controller');
  expect(piezasDeDireccion('Calle J. Guadalupe RodríguezColonia Villa de Guadalupe 201').calles).toEqual(
    expect.arrayContaining(['rodriguez', 'villa', 'guadalupe']),
  );
});

test('si el filtro postal da el centro de la calle, reintenta sin él y acepta el pin de azotea', async () => {
  const httpGet = jest.fn(async (_url, { params }) => {
    if (String(params.components || '').includes('postal_code')) {
      return {
        data: {
          status: 'OK',
          results: [{
            types: ['route'],
            geometry: { location: { lat: 24.02429, lng: -104.66413 }, location_type: 'GEOMETRIC_CENTER' },
            formatted_address: 'Calle 5 de Febrero, 34000 Durango, Dgo., México',
            place_id: 'centro-calle',
          }],
        },
      };
    }
    return {
      data: {
        status: 'OK',
        results: [{
          types: ['street_address'],
          geometry: { location: { lat: 24.02415, lng: -104.66605 }, location_type: 'ROOFTOP' },
          formatted_address: 'Calle 5 de Febrero 116, Zona Centro, 34000 Durango, Dgo., México',
          place_id: 'febrero-116',
        }],
      },
    };
  });
  const pin = await resolverDireccion({
    address: 'Calle 5 de febrero #116pte zona centro 34000',
    ciudad: 'Durango',
    estado: 'Durango',
    codigo_postal: '34000',
    bodega: { lat: 24.0148033, lng: -104.6931638 },
  }, 'k', httpGet);
  expect(pin.place_id).toBe('febrero-116');
  const geocodes = httpGet.mock.calls.filter((call) => String(call[0]).includes('geocode'));
  expect(geocodes).toHaveLength(2);
  expect(geocodes[1][1].params.components).toBe('country:MX');
});

test('Constelaciones se acepta aunque Google traiga otro CP de Durango', async () => {
  const httpGet = jest.fn(async (_url, { params }) => {
    if (String(params.components || '').includes('postal_code')) {
      return { data: { status: 'ZERO_RESULTS', results: [] } };
    }
    return {
      data: {
        status: 'OK',
        results: [{
          types: ['street_address'],
          geometry: { location: { lat: 24.06046, lng: -104.58475 }, location_type: 'ROOFTOP' },
          formatted_address: 'Av Constelaciones 200, Villas del Guadiana I, 34224 Durango, Dgo., México',
          place_id: 'constelaciones',
        }],
      },
    };
  });
  const pin = await resolverDireccion({
    address: 'av. constelaciones 200, Fracc. Los arbolitos 34208',
    ciudad: 'Durango',
    estado: 'Durango',
    codigo_postal: '34208',
    bodega: { lat: 24.0148033, lng: -104.6931638 },
  }, 'k', httpGet);
  expect(pin.place_id).toBe('constelaciones');
});

test('privada La Salle con resultado en Córdoba se rechaza', async () => {
  const httpGet = jest.fn(async () => ({
    data: {
      status: 'OK',
      results: [{
        types: ['street_address'],
        geometry: { location: { lat: 18.90152, lng: -96.96715 }, location_type: 'ROOFTOP' },
        formatted_address: 'Privada La Salle 298, 94476 Córdoba, Ver., México',
        place_id: 'cordoba',
      }],
    },
  }));
  const pin = await resolverDireccion({
    address: 'privada la salle 298 int 12 34105, 94476, Córdoba',
    ciudad: 'Durango',
    estado: 'Durango',
    codigo_postal: '34105',
    bodega: { lat: 24.0148033, lng: -104.6931638 },
  }, 'k', httpGet);
  expect(pin).toBeNull();
});

test('la consulta de La Salle quita el CP y la ciudad de Córdoba', () => {
  const q = consultasDeDireccion(
    'privada la salle 298 int 12 34105, 94476, Córdoba',
    { colonia: 'Córdoba', ciudad: 'Durango', estado: 'Durango', codigo_postal: '34105' },
  );
  expect(q[0]).toMatch(/salle/);
  expect(q[0]).not.toMatch(/94476/);
  expect(q[0]).not.toMatch(/córdoba/i);
});

test('sin azotea acepta el centro de la calle dentro de Durango', async () => {
  const httpGet = jest.fn(async (url) => {
    if (String(url).includes('place')) return { data: { status: 'REQUEST_DENIED', results: [] } };
    return {
      data: {
        status: 'OK',
        results: [{
          types: ['route'],
          geometry: { location: { lat: 24.00940, lng: -104.70812 }, location_type: 'GEOMETRIC_CENTER' },
          formatted_address: 'Priv. Lasalle, Colinas del Saltito, 34105 Durango, Dgo., México',
          place_id: 'salle-calle',
        }],
      },
    };
  });
  const pin = await resolverDireccion({
    address: 'privada la salle 298 int 12 34105, 94476, Córdoba',
    ciudad: 'Durango',
    estado: 'Durango',
    colonia: 'Córdoba',
    codigo_postal: '34105',
    bodega: { lat: 24.0148033, lng: -104.6931638 },
  }, 'k', httpGet);
  expect(pin.place_id).toBe('salle-calle');
  expect(pin.lat).toBe(24.00940);
});

test('Valencia y Blvd aceptan el centro de la calle en Durango', async () => {
  const httpGet = jest.fn(async (url, { params }) => {
    if (String(url).includes('place')) return { data: { status: 'REQUEST_DENIED', results: [] } };
    const blvd = String(params.address).includes('Blvd');
    return {
      data: {
        status: 'OK',
        results: [{
          types: blvd ? ['route'] : ['establishment', 'point_of_interest'],
          geometry: {
            location: blvd ? { lat: 24.05931, lng: -104.60968 } : { lat: 24.00646, lng: -104.66422 },
            location_type: 'GEOMETRIC_CENTER',
          },
          formatted_address: blvd
            ? 'Blvd. Francisco Villa, 34228 Durango, Dgo., México'
            : 'Gral. Valencia, Juan de la Barrera, 34150 Durango, Dgo., México',
          place_id: blvd ? 'blvd' : 'valencia',
        }],
      },
    };
  });
  const bodega = { lat: 24.0148033, lng: -104.6931638 };
  const valencia = await resolverDireccion({
    address: 'Valencia 121121, Francisco I. Madero 34150, Es en privada Callejón de Valencia',
    ciudad: 'Durango',
    estado: 'Durango',
    codigo_postal: '34150',
    bodega,
  }, 'k', httpGet);
  const blvd = await resolverDireccion({
    address: 'Blvd. Francisco Villa, Rinconada Sol s/n, 34228',
    ciudad: 'Durango',
    estado: 'Durango',
    codigo_postal: '34228',
    bodega,
  }, 'k', httpGet);
  expect(valencia.place_id).toBe('valencia');
  expect(blvd.place_id).toBe('blvd');
});

test('Toma de Zacatecas en Durango se acepta aunque la calle nombre otro estado', async () => {
  const httpGet = jest.fn(async () => ({
    data: {
      status: 'OK',
      results: [{
        types: ['street_address'],
        geometry: { location: { lat: 23.9897726, lng: -104.6581573 }, location_type: 'ROOFTOP' },
        formatted_address: 'Toma de Zacatecas 206, Benigno Montoya, 34195 Durango, Dgo., México',
        place_id: 'zacatecas-dgo',
      }],
    },
  }));
  const pin = await resolverDireccion({
    address: 'toma de Zacatecas 206 colonia benigno Montoya, 34195',
    ciudad: 'Durango',
    estado: 'Durango',
    colonia: 'Benigno Montoya',
    codigo_postal: '34195',
    bodega: { lat: 24.0148033, lng: -104.6931638 },
  }, 'k', httpGet);
  expect(pin.place_id).toBe('zacatecas-dgo');
  expect(pin.lat).toBe(23.9897726);
});

test('sin azotea ni calle, acepta el centro de la colonia en Durango', async () => {
  const httpGet = jest.fn(async (url) => {
    if (String(url).includes('place')) return { data: { status: 'REQUEST_DENIED', results: [] } };
    return {
      data: {
        status: 'OK',
        results: [{
          types: ['neighborhood', 'political'],
          geometry: { location: { lat: 23.9912, lng: -104.6571 }, location_type: 'APPROXIMATE' },
          formatted_address: 'Benigno Montoya, 34195 Durango, Dgo., México',
          place_id: 'colonia-montoya',
        }],
      },
    };
  });
  const pin = await resolverDireccion({
    address: 'toma de Zacatecas 206 colonia benigno Montoya, 34195',
    ciudad: 'Durango',
    estado: 'Durango',
    colonia: 'Benigno Montoya',
    codigo_postal: '34195',
    bodega: { lat: 24.0148033, lng: -104.6931638 },
  }, 'k', httpGet);
  expect(pin.place_id).toBe('colonia-montoya');
  expect(pin.geocode_precision).toBe('GEOMETRIC_CENTER');
});

test('el centro de la ciudad no entra como pin de colonia', async () => {
  const httpGet = jest.fn(async (url) => {
    if (String(url).includes('place')) return { data: { status: 'REQUEST_DENIED', results: [] } };
    return {
      data: {
        status: 'OK',
        results: [{
          types: ['locality', 'political'],
          geometry: { location: { lat: 24.0277, lng: -104.6532 }, location_type: 'APPROXIMATE' },
          formatted_address: 'Durango, México',
          place_id: 'centro',
        }],
      },
    };
  });
  const pin = await resolverDireccion({
    address: 'Calle Inventada 1, 34000',
    ciudad: 'Durango',
    estado: 'Durango',
    colonia: 'Centro',
    codigo_postal: '34000',
    bodega: { lat: 24.0148033, lng: -104.6931638 },
  }, 'k', httpGet);
  expect(pin).toBeNull();
});

test('un pin de Guadalajara no pasa con la bodega de Durango', async () => {
  const httpGet = jest.fn(async (url) => {
    if (String(url).includes('place')) return { data: { status: 'REQUEST_DENIED', results: [] } };
    return {
      data: {
        status: 'OK',
        results: [{
          types: ['street_address'],
          geometry: { location: { lat: 20.6597, lng: -103.3496 }, location_type: 'ROOFTOP' },
          formatted_address: 'Av. Vallarta 100, Guadalajara, Jal., México',
          place_id: 'gdl',
        }],
      },
    };
  });
  const pin = await resolverDireccion({
    address: 'Av. Vallarta 100, 44100',
    ciudad: 'Durango',
    estado: 'Durango',
    codigo_postal: '44100',
    bodega: { lat: 24.0148033, lng: -104.6931638 },
  }, 'k', httpGet);
  expect(pin).toBeNull();
});

test('resolverDireccion descarta España y otro estado aunque el texto diga Durango', async () => {
  const httpGet = jest.fn(async () => ({
    data: {
      status: 'OK',
      results: [
        {
          types: ['street_address'],
          geometry: { location: { lat: 43.37, lng: -8.4 }, location_type: 'ROOFTOP' },
          formatted_address: 'Durango, A Coruña, 34000 España',
          place_id: 'espana',
        },
        {
          types: ['street_address'],
          geometry: { location: { lat: 28.19, lng: -105.47 }, location_type: 'ROOFTOP' },
          formatted_address: 'Calle Real 10, Durango, 34000 Chihuahua, México',
          place_id: 'chihuahua',
        },
      ],
    },
  }));
  const pin = await resolverDireccion({
    address: 'Calle Real 10',
    ciudad: 'Durango',
    estado: 'Bodega',
    codigo_postal: '34000',
    bodega: { lat: 24.02, lng: -104.66 },
  }, 'k', httpGet);
  expect(pin).toBeNull();
});
