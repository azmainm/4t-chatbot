import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { ChatbotService } from './chatbot.service';
import { RetrievalService } from './retrieval.service';
import { PrimeIVGuardrailsService } from './primeiv-guardrails.service';

jest.mock('openai', () => {
  return {
    OpenAI: jest.fn().mockImplementation(() => ({
      chat: {
        completions: {
          create: jest.fn(),
        },
      },
    })),
  };
});

jest.mock('tiktoken', () => ({
  encoding_for_model: jest.fn(() => ({
    encode: jest.fn(() => []),
    free: jest.fn(),
  })),
}));

describe('ChatbotService', () => {
  let service: ChatbotService;
  let mockOpenAiCreate: jest.Mock;

  const mockRetrievalService = {
    retrieveRelevantChunks: jest.fn(),
  };

  const mockGuardrailsService = {
    applyGuardrails: jest.fn().mockReturnValue({ shouldBlock: false }),
  };

  const mockConfigService = {
    get: jest.fn((key: string) => {
      if (key === 'openai.apiKey') return 'test-key';
      if (key === 'openai.chatModel') return 'gpt-4o-mini';
      return undefined;
    }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatbotService,
        { provide: RetrievalService, useValue: mockRetrievalService },
        { provide: PrimeIVGuardrailsService, useValue: mockGuardrailsService },
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    service = module.get<ChatbotService>(ChatbotService);

    // Access the mocked OpenAI instance's create method
    mockOpenAiCreate = (service as any).openai.chat.completions.create;
  });

  async function collectEvents(
    gen: AsyncGenerator<{ event: string; data: string }>,
  ): Promise<Array<{ event: string; data: unknown }>> {
    const events: Array<{ event: string; data: unknown }> = [];
    for await (const e of gen) {
      events.push({ event: e.event, data: JSON.parse(e.data) });
    }
    return events;
  }

  describe('chatStream', () => {
    it('emits thinking, sources, tokens, and done for normal flow', async () => {
      mockRetrievalService.retrieveRelevantChunks.mockResolvedValue({
        chunks: [
          {
            text: 'To create a lead, go to the Leads page and click New Lead.',
            metadata: { source: 'leads-guide.md' },
            score: 0.92,
          },
          {
            text: 'Fill in the required fields and click Save.',
            metadata: { source: 'leads-guide.md' },
            score: 0.88,
          },
        ],
        query: 'How do I create a lead?',
        totalRetrieved: 2,
        processingTime: 150,
      });

      const mockStream = {
        [Symbol.asyncIterator]: async function* () {
          yield { choices: [{ delta: { content: 'To create' } }] };
          yield { choices: [{ delta: { content: ' a lead,' } }] };
          yield { choices: [{ delta: { content: ' click New Lead.' } }] };
        },
      };
      mockOpenAiCreate.mockResolvedValue(mockStream);

      const events = await collectEvents(
        service.chatStream('How do I create a lead?', 'crm', 'crm'),
      );

      expect(events[0]).toEqual({
        event: 'thinking',
        data: { status: 'retrieving' },
      });
      expect(events[1].event).toBe('sources');
      expect((events[1].data as any).sources).toHaveLength(2);
      expect(events[2]).toEqual({
        event: 'token',
        data: { token: 'To create' },
      });
      expect(events[3]).toEqual({
        event: 'token',
        data: { token: ' a lead,' },
      });
      expect(events[4]).toEqual({
        event: 'token',
        data: { token: ' click New Lead.' },
      });
      expect(events[5].event).toBe('done');
      expect((events[5].data as any).processingTime).toEqual(
        expect.any(Number),
      );
    });

    // gpt-6-luna answers 400 to each of these.
    it.each(['chat', 'chatStream'] as const)(
      '%s sends no parameter newer models reject',
      async (method) => {
        mockRetrievalService.retrieveRelevantChunks.mockResolvedValue({
          chunks: [
            { text: 'Content', metadata: { source: 'doc.md' }, score: 0.9 },
          ],
          query: 'test',
          totalRetrieved: 1,
          processingTime: 100,
        });

        if (method === 'chat') {
          mockOpenAiCreate.mockResolvedValue({
            choices: [{ finish_reason: 'stop', message: { content: 'Hi' } }],
          });
          await service.chat('test', 'crm', 'crm');
        } else {
          mockOpenAiCreate.mockResolvedValue({
            [Symbol.asyncIterator]: async function* () {
              await Promise.resolve();
              yield { choices: [{ delta: { content: 'Hi' } }] };
            },
          });
          await collectEvents(service.chatStream('test', 'crm', 'crm'));
        }

        const [[request]] = mockOpenAiCreate.mock.calls as [
          Record<string, unknown>,
        ][];
        expect(request.max_completion_tokens).toBeGreaterThan(0);
        for (const rejected of ['max_tokens', 'temperature', 'top_p', 'stop']) {
          expect(request).not.toHaveProperty(rejected);
        }
      },
    );

    it('emits error event on OpenAI failure', async () => {
      mockRetrievalService.retrieveRelevantChunks.mockResolvedValue({
        chunks: [
          {
            text: 'Some content',
            metadata: { source: 'doc.md' },
            score: 0.9,
          },
        ],
        query: 'test',
        totalRetrieved: 1,
        processingTime: 100,
      });

      mockOpenAiCreate.mockRejectedValue(new Error('OpenAI rate limited'));

      const events = await collectEvents(
        service.chatStream('test', 'crm', 'crm'),
      );

      const errorEvent = events.find((e) => e.event === 'error');
      expect(errorEvent).toBeDefined();
      expect((errorEvent!.data as any).message).toBe('Chat stream failed');
    });

    it('emits fallback token and done when no chunks found', async () => {
      mockRetrievalService.retrieveRelevantChunks.mockResolvedValue({
        chunks: [],
        query: 'something obscure',
        totalRetrieved: 0,
        processingTime: 50,
      });

      const events = await collectEvents(
        service.chatStream('something obscure', 'crm', 'crm'),
      );

      expect(events[0].event).toBe('thinking');
      expect(events[1].event).toBe('token');
      expect((events[1].data as any).token).toContain(
        "I couldn't find relevant information",
      );
      expect(events[2].event).toBe('done');
    });
  });
});
