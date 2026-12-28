import { Logger } from '@nestjs/common';
import { DEMO_REPLIES } from '../common/demo';
import { DemoReplyService } from './demo-reply.service';

const REQ = 'req-1';
const ME = 'user-me';
const DEMO = 'user-demo';
const ARGS = { requestId: REQ, realUserId: ME, demoUserId: DEMO, sourceCity: 'Jaipur', destCity: 'Manali' };
const NOW = new Date('2026-12-12T10:00:00Z');

const geminiOk = (text: string, extra: Record<string, unknown> = {}) => ({
  ok: true,
  status: 200,
  json: async () => ({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }], ...extra }),
});
const geminiBody = (body: unknown, status = 200) => ({ ok: status < 300, status, json: async () => body });

function setup(env: Record<string, string> = { GEMINI_API_KEY: 'secret-key' }) {
  const prisma = {
    user: {
      findUnique: jest.fn().mockResolvedValue({ name: 'Priya (Demo)', gender: 'FEMALE', languages: ['Hindi', 'English'], homeCity: { name: 'Delhi' } }),
    },
    message: {
      // 1st count: demo replies today for this user (cap); 2nd count: replies in this chat (rotation).
      count: jest.fn().mockResolvedValueOnce(0).mockResolvedValueOnce(5),
      findMany: jest.fn().mockResolvedValue([
        { id: 'm3', senderId: DEMO, body: 'canned', createdAt: NOW },
        { id: 'm2', senderId: ME, body: 'Hi', createdAt: NOW },
        { id: 'm1', senderId: DEMO, body: 'older model line', createdAt: NOW },
      ]),
      create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'reply-1', createdAt: NOW, deletedAt: null, ...data })),
    },
  };
  const chat = { emit: jest.fn() };
  const config = { get: jest.fn((key: string) => env[key]) };
  const service = new DemoReplyService(config as never, prisma as never, chat as never);
  return { service, prisma, chat };
}

const fetchMock = jest.fn();
beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock as never;
  jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'queueMicrotask'] });
});
afterEach(() => jest.useRealTimers());

const created = (prisma: ReturnType<typeof setup>['prisma']) => prisma.message.create.mock.calls[0][0].data;

describe('DemoReplyService.reply', () => {
  it('without a key: no network call, the next canned line is stored and sent to the real user only', async () => {
    const { service, prisma, chat } = setup({});

    await service.reply(ARGS);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(created(prisma)).toEqual({ requestId: REQ, senderId: DEMO, body: DEMO_REPLIES[1] });
    expect(chat.emit).toHaveBeenCalledWith([ME], 'message', { requestId: REQ, message: expect.objectContaining({ senderId: DEMO, body: DEMO_REPLIES[1] }) });
  });

  it('with a key: sends persona, trip and history to Gemini, stores and emits the answer', async () => {
    const { service, prisma, chat } = setup();
    fetchMock.mockResolvedValue(geminiOk('  Manali in winter is magical!  '));

    await service.reply(ARGS);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
    expect(url).not.toContain('secret-key');
    expect(init.method).toBe('POST');
    expect(init.headers['x-goog-api-key']).toBe('secret-key');
    expect(init.signal).toBeDefined();
    const body = JSON.parse(init.body);
    const system = body.systemInstruction.parts[0].text;
    expect(system).toContain('Priya');
    expect(system).toContain('Manali');
    expect(system).toContain('Delhi');
    // newest-first rows are reversed; the leading model turn is dropped so the first turn is the user's.
    expect(body.contents).toEqual([
      { role: 'user', parts: [{ text: 'Hi' }] },
      { role: 'model', parts: [{ text: 'canned' }] },
    ]);
    expect(body.generationConfig).toEqual({ maxOutputTokens: 300, temperature: 0.9 });
    expect(prisma.message.findMany.mock.calls[0][0]).toMatchObject({ where: { requestId: REQ, deletedAt: null }, take: 10 });
    expect(created(prisma)).toEqual({ requestId: REQ, senderId: DEMO, body: 'Manali in winter is magical!' });
    expect(chat.emit).toHaveBeenCalledWith([ME], 'message', { requestId: REQ, message: expect.objectContaining({ body: 'Manali in winter is magical!' }) });
  });

  it('uses GEMINI_MODEL when set', async () => {
    const { service } = setup({ GEMINI_API_KEY: 'k', GEMINI_MODEL: 'gemini-3.6-flash' });
    fetchMock.mockResolvedValue(geminiOk('ok then'));

    await service.reply(ARGS);

    expect(fetchMock.mock.calls[0][0]).toContain('/models/gemini-3.6-flash:generateContent');
  });

  it.each([
    ['the network fails', () => fetchMock.mockRejectedValue(new TypeError('fetch failed'))],
    ['the 8 s timeout fires', () => fetchMock.mockRejectedValue(Object.assign(new Error('timed out'), { name: 'TimeoutError' }))],
    ['Gemini answers 429', () => fetchMock.mockResolvedValue(geminiBody({}, 429))],
    ['Gemini answers 500', () => fetchMock.mockResolvedValue(geminiBody({}, 500))],
    ['the prompt is blocked', () => fetchMock.mockResolvedValue(geminiBody({ promptFeedback: { blockReason: 'SAFETY' } }))],
    ['there are no candidates', () => fetchMock.mockResolvedValue(geminiBody({ candidates: [] }))],
    ['the text is empty', () => fetchMock.mockResolvedValue(geminiOk('   '))],
    ['the answer was cut off', () => fetchMock.mockResolvedValue(geminiBody({ candidates: [{ content: { parts: [{ text: 'half' }] }, finishReason: 'MAX_TOKENS' }] }))],
  ])('falls back to the canned line when %s', async (_name, arrange) => {
    const { service, prisma, chat } = setup();
    arrange();

    await service.reply(ARGS);

    expect(created(prisma).body).toBe(DEMO_REPLIES[1]);
    expect(chat.emit).toHaveBeenCalledTimes(1);
  });

  it.each(['my number is 98765 43210', 'mine is 98765-43210', 'reach me @handle', 'whatsapp me', 'Insta: foo', 'see http://x', 'visit www.x.com', 'x'.repeat(401)])(
    'falls back to the canned line when the guard rejects "%s"',
    async (text) => {
      const { service, prisma } = setup();
      fetchMock.mockResolvedValue(geminiOk(text));

      await service.reply(ARGS);

      expect(created(prisma).body).toBe(DEMO_REPLIES[1]);
    },
  );

  it.each(['Goa 20-24 Jan 2027, about ₹1500 per night', 'Instant noodles at the bus stand, ha'])('keeps an ordinary reply like "%s"', async (text) => {
    const { service, prisma } = setup();
    fetchMock.mockResolvedValue(geminiOk(text));

    await service.reply(ARGS);

    expect(created(prisma).body).toBe(text);
  });

  it('stops calling Gemini at 40 demo replies today (IST), but still answers with a canned line', async () => {
    const { service, prisma } = setup();
    prisma.message.count.mockReset().mockResolvedValueOnce(40).mockResolvedValueOnce(5);

    await service.reply(ARGS);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(created(prisma).body).toBe(DEMO_REPLIES[1]);
    // 2026-12-12 15:30 IST: the day started at 2026-12-11T18:30:00Z.
    expect(prisma.message.count.mock.calls[0][0].where).toEqual({
      createdAt: { gte: new Date('2026-12-11T18:30:00Z') },
      sender: { phone: { startsWith: '+915' } },
      request: { OR: [{ fromUserId: ME }, { toUserId: ME }] },
    });
  });

  it('still calls Gemini at 39 replies today', async () => {
    const { service } = setup();
    const prismaCount = (service as never as { prisma: { message: { count: jest.Mock } } }).prisma.message.count;
    prismaCount.mockReset().mockResolvedValueOnce(39).mockResolvedValueOnce(5);
    fetchMock.mockResolvedValue(geminiOk('fine'));

    await service.reply(ARGS);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never throws and emits nothing when storing the reply fails, and logs no message text or key', async () => {
    const { service, prisma, chat } = setup();
    fetchMock.mockResolvedValue(geminiOk('secret answer text'));
    prisma.message.create.mockRejectedValue(new Error('db down secret answer text secret-key'));
    const logged: string[] = [];
    const spy = jest.spyOn(Logger.prototype, 'warn').mockImplementation((...args: unknown[]) => void logged.push(args.join(' ')));

    await expect(service.reply(ARGS)).resolves.toBeUndefined();

    expect(chat.emit).not.toHaveBeenCalled();
    expect(logged.join(' ')).not.toContain('secret');
    spy.mockRestore();
  });
});
