jest.mock('../config/isolation', () => ({ externalServicesEnabled: () => true }));
jest.mock('../utils/logger', () => ({ logger: { error: jest.fn(), info: jest.fn(), warn: jest.fn() } }));

describe('redacción de errores de correo', () => {
  const oldKey = process.env.RESEND_API_KEY;
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.resetModules();
    process.env.RESEND_API_KEY = 'synthetic-key';
  });

  afterEach(() => {
    if (oldKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = oldKey;
    global.fetch = originalFetch;
  });

  it('no registra destinatarios, códigos ni respuestas del proveedor', async () => {
    const logger = require('../utils/logger').logger as { error: jest.Mock };
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 400,
      text: jest.fn().mockResolvedValue('customer@example.invalid 123456'),
    });
    const { sendOtpEmail } = require('./email.service') as typeof import('./email.service');
    await sendOtpEmail('customer@example.invalid', '123456');
    const logged = JSON.stringify(logger.error.mock.calls);
    expect(logged).not.toContain('customer@example.invalid');
    expect(logged).not.toContain('123456');
    expect(logged).toContain('400');
  });

  it('no registra detalles sensibles de excepciones de red', async () => {
    const logger = require('../utils/logger').logger as { error: jest.Mock };
    global.fetch = jest.fn().mockRejectedValue(new Error('customer@example.invalid 123456'));
    const { sendOtpEmail } = require('./email.service') as typeof import('./email.service');
    await sendOtpEmail('customer@example.invalid', '123456');
    const logged = JSON.stringify(logger.error.mock.calls);
    expect(logged).not.toContain('customer@example.invalid');
    expect(logged).not.toContain('123456');
  });
});
