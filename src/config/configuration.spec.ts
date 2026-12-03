import configuration from './configuration';

describe('configuration', () => {
  const original = process.env.OPENAI_CHAT_MODEL;

  afterEach(() => {
    if (original === undefined) delete process.env.OPENAI_CHAT_MODEL;
    else process.env.OPENAI_CHAT_MODEL = original;
  });

  it('defaults the chat model to gpt-6-luna', () => {
    delete process.env.OPENAI_CHAT_MODEL;

    expect(configuration().openai.chatModel).toBe('gpt-6-luna');
  });

  it('lets OPENAI_CHAT_MODEL override the default', () => {
    process.env.OPENAI_CHAT_MODEL = 'gpt-other';

    expect(configuration().openai.chatModel).toBe('gpt-other');
  });
});
