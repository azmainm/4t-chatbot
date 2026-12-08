import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ChatbotController } from './chatbot.controller';
import { ChatbotService } from '../services/chatbot.service';
import { RetrievalService } from '../services/retrieval.service';
import { ReindexService } from '../services/reindex.service';
import {
  parseBusinessList,
  SERVICE_KEY_HEADER,
} from '../common/guards/service-key.guard';

const KEY = 'test-service-key-123';
const answer = { answer: 'ok', sources: [], query: 'q', processingTime: 1 };

async function buildApp(
  env: Record<string, string | undefined>,
): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [ConfigModule.forRoot({ ignoreEnvFile: true, load: [() => env] })],
    controllers: [ChatbotController],
    providers: [
      {
        provide: ChatbotService,
        useValue: {
          chat: jest.fn().mockResolvedValue(answer),
          chatStream: jest.fn(function* () {
            yield { event: 'token', data: JSON.stringify({ token: 'hi' }) };
          }),
        },
      },
      {
        provide: RetrievalService,
        useValue: {
          retrieveRelevantChunks: jest.fn().mockResolvedValue({ chunks: [] }),
          getCollectionStats: jest
            .fn()
            .mockResolvedValue({ totalDocuments: 1 }),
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

describe('ChatbotController service key', () => {
  let app: INestApplication;

  afterEach(async () => {
    await app?.close();
  });

  describe('with CHATBOT_SERVICE_KEY set', () => {
    beforeEach(async () => {
      app = await buildApp({
        CHATBOT_SERVICE_KEY: KEY,
        CHATBOT_REINDEX_KEY: 'reindex-key',
      });
    });

    it.each(['/api/chat', '/api/chat/stream'])(
      '%s refuses the CRM knowledge base without the key',
      async (path) => {
        await request(app.getHttpServer())
          .post(path)
          .send({
            query: 'How do I add a lead?',
            businessId: 'crm',
            collectionName: 'crm',
          })
          .expect(401);
      },
    );

    it('refuses a wrong key', async () => {
      await request(app.getHttpServer())
        .post('/api/chat')
        .set(SERVICE_KEY_HEADER, 'wrong-key-of-another-len')
        .send({ query: 'q', businessId: 'crm' })
        .expect(401);
    });

    it('refuses a CRM test collection named under a public business id', async () => {
      await request(app.getHttpServer())
        .post('/api/chat')
        .send({
          query: 'q',
          businessId: 'fourtrades',
          collectionName: 'crm_help_sync_test',
        })
        .expect(401);
    });

    it('answers the CRM knowledge base with the key', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/chat')
        .set(SERVICE_KEY_HEADER, KEY)
        .send({ query: 'q', businessId: 'crm', collectionName: 'crm' })
        .expect(201);
      expect((res.body as { answer: string }).answer).toBe('ok');
    });

    it('streams the CRM knowledge base with the key', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/chat/stream')
        .set(SERVICE_KEY_HEADER, KEY)
        .send({ query: 'q', businessId: 'crm' })
        .expect(201);
      expect(res.text).toContain('event: token');
    });

    it('keeps the public website bot open', async () => {
      await request(app.getHttpServer())
        .post('/api/chat')
        .send({
          query: 'What does 4Trades do?',
          businessId: 'fourtrades',
          collectionName: 'fourtrades',
        })
        .expect(201);
    });

    it('requires the key for retrieve and stats whatever the business', async () => {
      await request(app.getHttpServer())
        .post('/api/retrieve')
        .send({ query: 'q', businessId: 'fourtrades' })
        .expect(401);
      await request(app.getHttpServer())
        .get('/api/stats/fourtrades/fourtrades')
        .expect(401);
      await request(app.getHttpServer())
        .get('/api/stats/fourtrades/fourtrades')
        .set(SERVICE_KEY_HEADER, KEY)
        .expect(200);
    });

    it('leaves health open', async () => {
      await request(app.getHttpServer()).get('/api/health').expect(200);
    });
  });

  describe('with no CHATBOT_SERVICE_KEY', () => {
    beforeEach(async () => {
      app = await buildApp({});
    });

    it('refuses the CRM knowledge base even with a key sent', async () => {
      await request(app.getHttpServer())
        .post('/api/chat')
        .set(SERVICE_KEY_HEADER, '')
        .send({ query: 'q', businessId: 'crm' })
        .expect(401);
    });

    it('refuses reindex when CHATBOT_REINDEX_KEY is not set', async () => {
      await request(app.getHttpServer())
        .post('/api/reindex')
        .send({
          businessId: 'fourtrades',
          collectionName: 'fourtrades',
          documents: [],
          apiKey: 'anything',
        })
        .expect(401);
    });
  });

  describe('reindex', () => {
    beforeEach(async () => {
      app = await buildApp({
        CHATBOT_SERVICE_KEY: KEY,
        CHATBOT_REINDEX_KEY: 'reindex-key',
      });
    });

    it('accepts the CRM reindex with its own key and no service key', async () => {
      await request(app.getHttpServer())
        .post('/api/reindex')
        .send({
          businessId: 'crm',
          collectionName: 'crm',
          documents: [],
          apiKey: 'reindex-key',
        })
        .expect(201);
    });
  });
});

describe('parseBusinessList', () => {
  it('defaults to crm', () => {
    expect(parseBusinessList(undefined)).toEqual(['crm']);
    expect(parseBusinessList(' , ')).toEqual(['crm']);
  });

  it('reads a comma-separated list', () => {
    expect(parseBusinessList('crm, PrimeIV')).toEqual(['crm', 'primeiv']);
  });
});
