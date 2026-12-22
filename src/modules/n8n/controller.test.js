jest.mock('../../models', () => ({
  Notificacion: {},
  Conversacion: {},
  ConversacionLog: {},
  sequelize: { transaction: jest.fn() },
}));

jest.mock('../../utils/whatsapp', () => ({
  downloadAndSaveConversationImage: jest.fn(),
  sendWhatsAppPayload: jest.fn(),
}));

const { sendWhatsAppPayload } = require('../../utils/whatsapp');
const n8nController = require('./controller');

const createMockRes = () => {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
};

describe('N8nController.enviarWhatsApp', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('envía payload por phone_number_id y devuelve 200 con message_id y messages', async () => {
    sendWhatsAppPayload.mockResolvedValue({
      success: true,
      status: 200,
      messageId: 'wamid.test123',
      parsedData: {
        messaging_product: 'whatsapp',
        messages: [{ id: 'wamid.test123' }],
      },
      errors: null,
    });

    const req = {
      body: {
        phone_number_id: ' 986416624552272 ',
        payload: {
          messaging_product: 'whatsapp',
          to: '5215512345678',
          type: 'text',
          text: { body: 'Hola MiauMiau' },
        },
      },
    };
    const res = createMockRes();
    const next = jest.fn();

    await n8nController.enviarWhatsApp(req, res, next);

    expect(sendWhatsAppPayload).toHaveBeenCalledWith(
      '5215512345678',
      '986416624552272',
      req.body.payload,
      'Envío WhatsApp desde n8n'
    );
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      success: true,
      message_id: 'wamid.test123',
      messages: [{ id: 'wamid.test123' }],
      data: {
        messaging_product: 'whatsapp',
        messages: [{ id: 'wamid.test123' }],
      },
    });
    expect(next).not.toHaveBeenCalled();
  });

  test('soporta payload de typing indicator usando message_id como referencia', async () => {
    sendWhatsAppPayload.mockResolvedValue({
      success: true,
      status: 200,
      messageId: null,
      parsedData: { success: true },
      errors: null,
    });

    const req = {
      body: {
        phone_number_id: '111222333444',
        payload: {
          messaging_product: 'whatsapp',
          status: 'read',
          message_id: 'wamid.incoming',
          typing_indicator: { type: 'text' },
        },
      },
    };
    const res = createMockRes();
    const next = jest.fn();

    await n8nController.enviarWhatsApp(req, res, next);

    expect(sendWhatsAppPayload).toHaveBeenCalledWith(
      'wamid.incoming',
      '111222333444',
      req.body.payload,
      'Envío WhatsApp desde n8n'
    );
    expect(res.status).toHaveBeenCalledWith(200);
  });

  test('propaga status y error cuando Meta o accessTokenForSend falla', async () => {
    sendWhatsAppPayload.mockResolvedValue({
      success: false,
      status: 401,
      error: 'Invalid OAuth access token',
      errors: [{ code: 190, message: 'Invalid OAuth access token' }],
      parsedData: { error: { code: 190 } },
    });

    const req = {
      body: {
        phone_number_id: '986416624552272',
        payload: { messaging_product: 'whatsapp', to: '5215512345678', type: 'text', text: { body: 'Hola' } },
      },
    };
    const res = createMockRes();
    const next = jest.fn();

    await n8nController.enviarWhatsApp(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      error: 'Invalid OAuth access token',
      errors: [{ code: 190, message: 'Invalid OAuth access token' }],
      data: { error: { code: 190 } },
    });
  });
});
