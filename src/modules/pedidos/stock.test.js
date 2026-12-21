const { calcularYValidarStock, lineaPaquete, lineaConDescuento } = require('./stock');

const sku = { id: 7, nombre: 'Arena', sku: 'A1', stock_inicial: 100, compra_minima: 10 };

function dbDeCombo() {
  return {
    Paquete: { findByPk: async () => ({ id: 3, is_active: true, precio_final: 80 }) },
    ProductoPaquete: { findAll: async () => [{ fkid_producto: 7, cantidad: 2 }] },
    Inventario: { findByPk: async () => sku },
  };
}

test('un combo solo no aplica la compra mínima del SKU interno', async () => {
  const { isValid, erroresStock } = await calcularYValidarStock(dbDeCombo(), {
    productos: [],
    paquetes: [{ fkid_paquete: 3, cantidad: 1 }],
  });
  expect(isValid).toBe(true);
  expect(erroresStock).toEqual([]);
});

test('un SKU suelto bajo el mínimo cobra el envío configurado', async () => {
  const { isValid, erroresStock, envio } = await calcularYValidarStock({
    ...dbDeCombo(),
    Inventario: { findByPk: async () => ({ ...sku, envio_bajo_minimo: 35 }) },
  }, {
    productos: [{ fkid_producto: 7, cantidad: 1 }],
    paquetes: [],
  });
  expect(isValid).toBe(true);
  expect(erroresStock).toEqual([]);
  expect(envio).toBe(35);
});

test('el mismo SKU suelto sí exige compra mínima', async () => {
  const { isValid, erroresStock } = await calcularYValidarStock(dbDeCombo(), {
    productos: [{ fkid_producto: 7, cantidad: 1 }],
    paquetes: [],
  });
  expect(isValid).toBe(false);
  expect(erroresStock[0]).toMatch(/Compra mínima/);
});

test('el descuento manual resta el porcentaje del total de la línea', () => {
  expect(lineaConDescuento(200, 2, 10)).toEqual({ precio_unidad: 200, precio_total: 360 });
});

test('el precio del combo es precio_final, no la suma de piezas', () => {
  expect(lineaPaquete({ precio_final: 80 }, 2, 0)).toEqual({ precio_unidad: 80, precio_total: 160 });
  expect(lineaPaquete({ precio_final: '80.00' }, 1, 0).precio_unidad).toBe(80);
});
