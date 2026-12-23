/**
 * Limits on the open website bot: question length, a per-address rate for
 * callers without the service key, and a constant-time reindex key check.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ChatbotController } from './chatbot.controller';
import { ChatbotService } from '../services/chatbot.service';
import { RetrievalService } from '../services/retrieval.service';
import { ReindexService } from '../services/reindex.service';
import { SERVICE_KEY_HEADER } from '../common/guards/service-key.guard';
import { PublicRateLimitGuard } from '../common/guards/public-rate-limit.guard';

const KEY = 'test-service-key-123';
const answer = { answer: 'ok', sources: [], query: 'q', processingTime: 1 };

async function buildApp(
  env: Record<string, string | undefined>,
): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [ConfigModule.forRoot({ ignoreEnvFile: true, load: [() => env] })],
    controllers: [ChatbotController],
    providers: [
      PublicRateLimitGuard,
      {
        provide: ChatbotService,
        useValue: {
          chat: jest.fn().mockResolvedValue(answer),
          chatStream: jest.fn(function* () {
            yield { event: 'token', data: '{}' };
          }),
        },
      },
      {
        provide: RetrievalService,
        useValue: {
          retrieveRelevantChunks: jest.fn(),
          getCollectionStats: jest.fn(),
        },
      },
      {
        provide: ReindexService,
        useValue: { reindex: jest.fn().mockResolvedValue({ ok: true }) },
      },
    ],
  }).compile();
  const app = moduleRef.createNestApplication();
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.init();
  return app;
}

const ask = (
  app: INestApplication,
  body: Record<string, unknown>,
  ip = '203.0.113.7',
  key?: string,
) => {
  const req = request(app.getHttpServer())
    .post('/api/chat')
    .set('cf-connecting-ip', ip);
  if (key) req.set(SERVICE_KEY_HEADER, key);
  return req.send(body);
};

describe('website bot limits', () => {
  let app: INestApplication;
  beforeEach(async () => {
    app = await buildApp({
      CHATBOT_SERVICE_KEY: KEY,
      CHATBOT_PUBLIC_RATE_LIMIT: '3',
      CHATBOT_REINDEX_KEY: 'reindex-secret',
    });
  });
  afterEach(async () => {
    await app.close();
  });

  it('refuses a question longer than the limit', async () => {
    const res = await ask(app, {
      query: 'x'.repeat(4001),
      businessId: 'fourtrades',
    });
    expect(res.status).toBe(400);
    expect(
      (await ask(app, { query: 'x'.repeat(4000), businessId: 'fourtrades' }))
        .status,
    ).toBe(201);
  });

  it('limits a public caller per address, and leaves other addresses alone', async () => {
    for (let i = 0; i < 3; i += 1)
      expect(
        (await ask(app, { query: 'hi', businessId: 'fourtrades' })).status,
      ).toBe(201);
    expect(
      (await ask(app, { query: 'hi', businessId: 'fourtrades' })).status,
    ).toBe(429);
    expect(
      (
        await ask(
          app,
          { query: 'hi', businessId: 'fourtrades' },
          '198.51.100.9',
        )
      ).status,
    ).toBe(201);
  });

  it('does not limit the CRM, which sends the service key', async () => {
    for (let i = 0; i < 5; i += 1) {
      expect(
        (await ask(app, { query: 'hi', businessId: 'crm' }, '203.0.113.7', KEY))
          .status,
      ).toBe(201);
    }
  });

  it('refuses a wrong reindex key, including one of another length', async () => {
    const reindex = (apiKey: string) =>
      request(app.getHttpServer()).post('/api/reindex').send({
        businessId: 'crm',
        collectionName: 'crm',
        documents: [],
        apiKey,
      });
    expect((await reindex('reindex-secreX')).status).toBe(401);
    expect((await reindex('short')).status).toBe(401);
    expect((await reindex('reindex-secret')).status).toBe(201);
  });
});
