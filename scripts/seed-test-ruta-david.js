#!/usr/bin/env node
/**
 * Un uso: baja pedidos TEST del 1 dic y deja 21 sueltos del 2 dic
 * con las direcciones de la ruta de David. No va al deploy.
 */
const { Op } = require('sequelize');
const db = require('../src/models');

const AYER = '2026-12-01';
const HOY = '2026-12-02';
const DRY = process.argv.includes('--dry');

async function main() {
  const tests = await db.Cliente.findAll({
    where: { nombre_completo: { [Op.like]: 'TEST%' } },
    attributes: ['id', 'nombre_completo', 'telefono', 'fkid_ciudad'],
  });
  if (!tests.length) throw new Error('No hay cliente TEST%');

  const ayerDesde = new Date('2026-12-01T06:00:00.000Z');
  const ayerHasta = new Date('2026-12-02T06:00:00.000Z');
  const conteos = [];
  for (const cliente of tests) {
    const n = await db.Pedido.count({
      where: {
        fkid_cliente: cliente.id,
        baja_logica: false,
        fecha_pedido: { [Op.gte]: ayerDesde, [Op.lt]: ayerHasta },
      },
    });
    conteos.push({ cliente, n });
  }
  conteos.sort((a, b) => b.n - a.n);
  console.log('TEST:', conteos.map((row) => `${row.cliente.id} ${row.cliente.nombre_completo} pedidos-ayer=${row.n}`).join(' | '));
  const elegido = conteos[0];
  if (!elegido.n) {
    throw new Error(`Ningún TEST tiene pedidos creados el ${AYER}. ${conteos.map((row) => row.cliente.nombre_completo).join(', ')}`);
  }
  const cliente = elegido.cliente;

  const ayer = await db.Pedido.findAll({
    where: {
      fkid_cliente: cliente.id,
      baja_logica: false,
      fecha_pedido: { [Op.gte]: ayerDesde, [Op.lt]: ayerHasta },
    },
    include: [{
      model: db.RutaPedido,
      as: 'rutas',
      required: false,
      include: [{ model: db.Ruta, as: 'ruta', attributes: ['id', 'estado', 'nombre_ruta', 'total_pedidos'] }],
    }],
  });

  const davids = await db.Repartidor.findAll({
    where: { nombre_completo: { [Op.like]: '%David%' }, baja_logica: false },
    attributes: ['id', 'nombre_completo', 'fkid_ciudad'],
  });
  if (!davids.length) throw new Error('No hay repartidor David');
  console.log('David:', davids.map((row) => `${row.id} ${row.nombre_completo}`).join(' | '));

  const rutas = await db.Ruta.findAll({
    where: { fkid_repartidor: davids.map((row) => row.id), baja_logica: false },
    attributes: ['id', 'nombre_ruta', 'fecha_ruta', 'fkid_ciudad', 'fkid_repartidor', 'total_pedidos', 'estado'],
    include: [{
      model: db.RutaPedido,
      as: 'pedidos',
      include: [{
        model: db.Pedido,
        as: 'pedido',
        attributes: ['id', 'direccion_entrega', 'fkid_ciudad', 'metodo_pago', 'subtotal', 'total'],
        include: [{
          model: db.ProductoPedido,
          as: 'productos',
          required: false,
          where: { baja_logica: false },
        }],
      }],
    }],
  });
  console.log('Rutas David:', rutas.map((row) => `${row.id} ${row.fecha_ruta} paradas=${(row.pedidos || []).length} ${row.nombre_ruta}`).join(' | '));
  const fuente = rutas
    .filter((row) => (row.pedidos || []).length === 21)
    .sort((a, b) => String(b.fecha_ruta).localeCompare(String(a.fecha_ruta)))[0];
  if (!fuente) {
    throw new Error(`Ninguna ruta de David tiene 21 paradas. ${rutas.map((row) => `${row.id}:${(row.pedidos || []).length}`).join(', ')}`);
  }
  console.log(`Fuente: ruta ${fuente.id} ${fuente.fecha_ruta} ${fuente.nombre_ruta}`);

  const paradas = [...fuente.pedidos].sort((a, b) => (Number(a.orden_entrega) || 0) - (Number(b.orden_entrega) || 0));
  const linea = paradas.map((rp) => rp.pedido?.productos?.[0]).find((p) => p?.fkid_producto);
  if (!linea) throw new Error('La ruta de David no tiene un producto para copiar');
  const inventario = await db.Inventario.findByPk(linea.fkid_producto);
  if (!inventario) throw new Error(`Producto ${linea.fkid_producto} no existe`);
  console.log(`Producto ${inventario.id} ${inventario.nombre || ''} stock=${inventario.stock_inicial} x21=${21 * 1}`);

  if (DRY) {
    console.log(`DRY: bajaría ${ayer.length} pedidos de ${cliente.nombre_completo} y crearía 21 sueltos para ${HOY}`);
    paradas.forEach((rp, i) => {
      console.log(`  ${i + 1}. ${rp.lat},${rp.lng} ${rp.pedido?.direccion_entrega}`);
    });
    return;
  }

  let quitadas = 0;
  let bloqueadas = 0;
  for (const pedido of ayer) {
    for (const rp of pedido.rutas || []) {
      const estado = rp.ruta?.estado;
      if (estado === 'en_progreso' || estado === 'completada') {
        bloqueadas += 1;
        console.log(`Parada ${rp.id} pedido ${pedido.id} queda: ruta ${rp.ruta.id} ${estado}`);
        continue;
      }
      await rp.destroy();
      if (rp.ruta) await rp.ruta.update({ total_pedidos: Math.max(0, Number(rp.ruta.total_pedidos) - 1) });
      quitadas += 1;
    }
    await pedido.softDelete();
  }

  const creados = [];
  for (const rp of paradas) {
    const dir = String(rp.pedido.direccion_entrega).trim();
    const precio = Number(linea.precio_unidad) || Number(rp.pedido.total) || 0;
    if (inventario.stock_inicial < 1) throw new Error(`Stock insuficiente al pedido ${creados.length + 1}. Disponible: ${inventario.stock_inicial}`);
    const pedido = await db.Pedido.create({
      fkid_cliente: cliente.id,
      telefono_referencia: cliente.telefono,
      direccion_entrega: dir,
      fkid_ciudad: rp.pedido.fkid_ciudad || fuente.fkid_ciudad,
      numero_pedido: `TEST-D${Date.now().toString(36)}-${creados.length + 1}`,
      estado: 'confirmado',
      fecha_pedido: new Date(),
      fecha_entrega_estimada: new Date(`${HOY}T12:00:00.000Z`),
      subtotal: precio,
      total: precio,
      metodo_pago: rp.pedido.metodo_pago || 'efectivo',
      notas: Number.isFinite(Number(rp.lat)) && Number.isFinite(Number(rp.lng))
        ? `pin:${Number(rp.lat)},${Number(rp.lng)}`
        : 'Pedido TEST ruteo David',
      baja_logica: false,
    });
    await db.ProductoPedido.create({
      fkid_pedido: pedido.id,
      fkid_producto: linea.fkid_producto,
      cantidad: 1,
      precio_unidad: precio,
      precio_total: precio,
      baja_logica: false,
    });
    await inventario.reducirStock(1);
    creados.push(pedido.numero_pedido);
  }

  console.log(`Bajados ${ayer.length} (paradas quitadas ${quitadas}, bloqueadas ${bloqueadas})`);
  console.log(`Creados ${creados.length} sueltos ${HOY} cliente ${cliente.id} ${cliente.nombre_completo}`);
  console.log(creados.join(', '));
}

main()
  .catch((error) => {
    console.error(error.message || error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.sequelize.close();
  });
