const { registrarCaja, listarAvisos } = require('./service');
const { liberarCierre, rechazarCierre, listarSolicitudes } = require('../call-center/service');
const { isPendingCierre } = require('../notificaciones/checkInNotice');

const fila = (data) => ({ ...data, async update(next) { Object.assign(this, next); return this; } });
const usuario = { id: 1, nombre_completo: 'Admin', rol: { nombre: 'super_admin' } };

function escenario() {
  const jornada = fila({ id: 5, fkid_repartidor: 3, fecha: '2026-12-30', estado: 'validada', cargas: [] });
  const pedido = fila({ id: 9, estado: 'confirmado' });
  const parada = { estado_entrega: 'pendiente', pedido, destroy: jest.fn() };
  const avisos = [];
  const models = {
    Ruta: { findAll: async () => [{ estado: 'planificada', pedidos: [parada] }] },
    JornadaRepartidor: { findByPk: async () => jornada },
    Repartidor: { findByPk: async () => ({ id: 3, nombre_completo: 'Ana' }) },
    Notificacion: {
      create: async (data) => {
        const aviso = fila({ id: avisos.length + 1, ...data });
        avisos.push(aviso);
        return aviso;
      },
      findAll: async () => avisos,
    },
  };
  const enviar = (extra = {}) => registrarCaja({
    models, jornada, repartidorId: 3, fecha: jornada.fecha, efectivo: 100, file: { filename: 'dep.jpg' }, ...extra,
  });
  return { jornada, pedido, parada, avisos, models, enviar };
}

test('un motivo inválido u "otro" sin nota se rechaza', async () => {
  const { enviar, jornada } = escenario();
  await expect(enviar({ motivo: 'toString' })).rejects.toMatchObject({ status: 422 });
  await expect(enviar({ motivo: 'otro' })).rejects.toMatchObject({ status: 422 });
  expect(jornada.comprobante_deposito_path).toBeUndefined();
});

test('un cierre sin motivo suelta las paradas al enviar y no se puede rechazar', async () => {
  const { enviar, parada, avisos, models } = escenario();
  await enviar();
  expect(parada.destroy).toHaveBeenCalled();
  await expect(rechazarCierre({ models, usuario, notificacion: avisos[0] })).rejects.toMatchObject({ status: 422 });
});

test('un cierre por incidente conserva las paradas hasta que se aprueba', async () => {
  const { enviar, parada, avisos, models } = escenario();
  const dto = await enviar({ motivo: 'averia', nota: 'Se ponchó la llanta' });
  expect(dto).toMatchObject({ motivo_cierre: 'averia', nota_cierre: 'Se ponchó la llanta' });
  expect(parada.destroy).not.toHaveBeenCalled();

  const [row] = await listarSolicitudes({ models, rows: avisos, fecha: avisos[0].fecha_creacion });
  expect(row).toMatchObject({
    motivo: 'averia', nota: 'Se ponchó la llanta', efectivo_a_depositar: 100, comprobante_url: '/uploads/comprobantes/dep.jpg',
  });

  await liberarCierre({ models, usuario, notificacion: avisos[0] });
  expect(parada.destroy).toHaveBeenCalled();
});

test('rechazar un cierre por incidente reabre la ruta y avisa al repartidor', async () => {
  const { enviar, jornada, parada, avisos, models } = escenario();
  await enviar({ motivo: 'clima' });
  await expect(rechazarCierre({ models, usuario: { rol: { nombre: 'admin' } }, notificacion: avisos[0] }))
    .rejects.toMatchObject({ status: 403 });
  const notify = jest.fn();
  await rechazarCierre({ models, usuario, notificacion: avisos[0], notify });
  expect(jornada).toMatchObject({ estado: 'validada', comprobante_deposito_path: null, motivo_cierre: null });
  expect(parada.destroy).not.toHaveBeenCalled();
  expect(notify).toHaveBeenCalledWith(3, { type: 'jornada.actualizada', motivo: 'cierre_rechazado' });
  const [aviso] = await listarAvisos({ models, notificaciones: avisos });
  expect(aviso.titulo).toBe('Checkout rechazado');
});

test('solo el cierre pendiente de hoy queda protegido', () => {
  const now = new Date('2026-12-30T18:00:00Z');
  const row = { leida: false, createdAt: '2026-12-30T17:00:00Z', datos: { tipo: 'cierre_dia', estado_solicitud: 'abierta' } };
  expect(isPendingCierre(row, now)).toBe(true);
  expect(isPendingCierre({ ...row, createdAt: '2026-12-29T17:00:00Z' }, now)).toBe(false);
  expect(isPendingCierre({ ...row, leida: true }, now)).toBe(false);
});
