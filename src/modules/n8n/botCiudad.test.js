jest.mock('../../models', () => ({
  City: { findAll: jest.fn(), update: jest.fn() },
  CityWhatsappProfile: { findOne: jest.fn() },
  Cliente: { findAll: jest.fn() },
  Pedido: { findOne: jest.fn() },
  Conversacion: { findByPk: jest.fn() },
  ConversacionChat: { findOne: jest.fn() },
  SiteSetting: { findOne: jest.fn(), findOrCreate: jest.fn() },
  sequelize: { transaction: (fn) => fn('tx') },
}));
jest.mock('../../utils/cityMapper', () => ({ mapCityNameToId: jest.fn() }));
jest.mock('../../utils/whatsapp', () => ({ sendWhatsAppMessage: jest.fn() }));
jest.mock('../../services/conversacionChatService', () => ({ createConversationChatMessage: jest.fn() }));

const { Op } = require('sequelize');
const db = require('../../models');
const { mapCityNameToId } = require('../../utils/cityMapper');
const { sendWhatsAppMessage } = require('../../utils/whatsapp');
const { createConversationChatMessage } = require('../../services/conversacionChatService');
const { guardarConfig, revisarBot } = require('./botCiudad');

const durango = { id: 5, estado_inicial: 'activa', bot_activo: false, bot_numero_contacto: '618 000 0000' };
const saltillo = { id: 6, estado_inicial: 'activa', bot_activo: true, bot_numero_contacto: null };
const body = { telefono: '526181234567', fkid_conversacion: 9, phone_number_id: 'linea' };

async function llamar(handler, extra = body) {
  const res = { statusCode: 200 };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (payload) => { res.body = payload; return res; };
  await handler({ body: extra }, res, (error) => { throw error; });
  return res;
}
const activo = async (extra) => (await llamar(revisarBot, { ...body, ...extra })).body.bot_activo;

beforeEach(() => {
  jest.resetAllMocks();
  db.City.findAll.mockResolvedValue([durango, saltillo]);
  db.Cliente.findAll.mockResolvedValue([]);
  db.Conversacion.findByPk.mockResolvedValue({ id: 9, from: '5216181234567' });
  db.SiteSetting.findOne.mockResolvedValue({ valor: 'Escríbenos:' });
  sendWhatsAppMessage.mockResolvedValue({ success: true, messageId: 'wamid.1' });
});

test('elige la ciudad por línea, elección, último pedido y registro', async () => {
  db.Cliente.findAll.mockResolvedValue([{ id: 20, fkid_ciudad: 5 }]);
  expect(await activo()).toBe(false);

  db.Pedido.findOne.mockResolvedValue({ fkid_ciudad: 6 });
  expect(await activo()).toBe(true);

  mapCityNameToId.mockResolvedValue(5);
  expect(await activo({ ciudad_elegida: 'Durango' })).toBe(false);

  expect(await activo({ ciudad_elegida: 'Durango', ciudad_linea: 6 })).toBe(true);
  db.CityWhatsappProfile.findOne.mockResolvedValue({ city_id: 6 });
  expect(await activo({ ciudad_elegida: 'Durango' })).toBe(true);
});

test('ignora al cliente genérico y busca pedidos por teléfono', async () => {
  await activo();
  expect(db.Cliente.findAll.mock.calls[0][0].where.id).toEqual({ [Op.ne]: 1 });
  const [condicion, ...otras] = db.Pedido.findOne.mock.calls[0][0].where[Op.or];
  expect(otras).toHaveLength(0);
  expect(condicion.telefono_referencia[Op.in]).toContain('5216181234567');
});

test('sin ciudad conocida solo aplica el estado si hay una ciudad activa', async () => {
  expect(await activo()).toBe(true);
  db.City.findAll.mockResolvedValue([durango, { ...saltillo, estado_inicial: 'inactiva' }]);
  expect(await activo()).toBe(false);
});

test('envía el aviso con el número al final una vez por periodo', async () => {
  const res = await llamar(revisarBot, { ...body, ciudad_linea: 5 });
  expect(res.body).toEqual({ success: true, bot_activo: false, enviado: true });
  expect(sendWhatsAppMessage).toHaveBeenCalledWith('526181234567', 'Escríbenos: 618 000 0000', 'linea');
  expect(createConversationChatMessage.mock.calls[0][0].metadata.fuente).toBe('bot_apagado');

  db.ConversacionChat.findOne.mockResolvedValue({ id: 1 });
  expect((await llamar(revisarBot, { ...body, ciudad_linea: 5 })).body).toEqual({ success: true, bot_activo: false, enviado: false });
  expect(sendWhatsAppMessage).toHaveBeenCalledTimes(1);
});

test('guardar rechaza datos inválidos y persiste los válidos', async () => {
  const ciudad = { id: 5, bot_activo: false, bot_numero_contacto: '' };
  expect((await llamar(guardarConfig, { mensaje: ' ', ciudades: [] })).statusCode).toBe(400);
  expect((await llamar(guardarConfig, { mensaje: 'Hola', ciudades: [ciudad] })).statusCode).toBe(400);
  expect((await llamar(guardarConfig, { mensaje: 'Hola', ciudades: [{ ...ciudad, bot_numero_contacto: '123' }] })).statusCode).toBe(400);
  expect(db.City.update).not.toHaveBeenCalled();

  db.SiteSetting.findOrCreate.mockResolvedValue([{}, true]);
  const res = await llamar(guardarConfig, { mensaje: 'Hola', ciudades: [{ ...ciudad, bot_numero_contacto: '618-000-0000' }] });
  expect(res.statusCode).toBe(200);
  expect(db.City.update).toHaveBeenCalledWith(
    { bot_activo: false, bot_numero_contacto: '618-000-0000' },
    { where: { id: 5, baja_logica: false }, transaction: 'tx' }
  );
});
