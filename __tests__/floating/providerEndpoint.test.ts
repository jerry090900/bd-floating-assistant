import {
  anthropicApiBase,
  buildAuthHeaders,
  buildChatCompletionsUrl,
  buildModelEndpointCandidates,
  formatConnectionDiagnostics,
  formatContextLength,
  normalizeBaseUrl,
  normalizeModelId,
  parseCustomHeadersJson,
  parseModelList,
  redactSecrets,
  sanitizeToken,
} from '../../src/floating/providerEndpoint';

describe('URL normalization and endpoint building', () => {
  test('trims spaces, newlines and invisible characters from URL, key and model', () => {
    expect(sanitizeToken('  sk-abc\u200B\n')).toBe('sk-abc');
    expect(sanitizeToken('\uFEFFsk-abc \n')).toBe('sk-abc');
    expect(normalizeBaseUrl('  https://api.groq.com/openai/v1/  ')).toBe(
      'https://api.groq.com/openai/v1',
    );
    expect(
      normalizeBaseUrl('\u200Bhttps://api.openai.com/v1\n'),
    ).toBe('https://api.openai.com/v1');
    expect(normalizeBaseUrl('api.deepseek.com/v1')).toBe(
      'https://api.deepseek.com/v1',
    );
    expect(normalizeBaseUrl('')).toBe('');
  });

  test('never produces /v1/v1 or double slashes', () => {
    expect(normalizeBaseUrl('https://api.openai.com/v1/v1/models')).toBe(
      'https://api.openai.com/v1',
    );
    expect(
      normalizeBaseUrl('https://api.openai.com/v1/v1/chat/completions'),
    ).toBe('https://api.openai.com/v1');
    expect(normalizeBaseUrl('https://api.example.com//v1//models')).toBe(
      'https://api.example.com/v1',
    );
    expect(normalizeBaseUrl('https://openrouter.ai/api/v1/models/user')).toBe(
      'https://openrouter.ai/api/v1',
    );
    const url = buildChatCompletionsUrl('https://api.openai.com/v1/v1/');
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(url).not.toContain('/v1/v1');
  });

  test('adds /v1 when the user pasted a root host', () => {
    expect(buildChatCompletionsUrl('https://api.openai.com')).toBe(
      'https://api.openai.com/v1/chat/completions',
    );
    expect(buildChatCompletionsUrl('https://api.groq.com/openai/v1')).toBe(
      'https://api.groq.com/openai/v1/chat/completions',
    );
  });

  test('builds protocol-specific chat URLs', () => {
    expect(buildChatCompletionsUrl('https://api.anthropic.com/v1', 'anthropic')).toBe(
      'https://api.anthropic.com/v1/messages',
    );
    expect(buildChatCompletionsUrl('https://api.anthropic.com', 'anthropic')).toBe(
      'https://api.anthropic.com/v1/messages',
    );
    expect(anthropicApiBase('https://api.anthropic.com/v1')).toBe(
      'https://api.anthropic.com/v1',
    );
    expect(buildChatCompletionsUrl('http://localhost:11434', 'ollama')).toBe(
      'http://localhost:11434/v1/chat/completions',
    );
    expect(normalizeModelId('models/gemini-2.5-flash', 'openai-compatible')).toBe(
      'gemini-2.5-flash',
    );
    expect(normalizeModelId('claude-sonnet-4', 'anthropic')).toBe(
      'claude-sonnet-4',
    );
  });

  test('builds smart model-list candidates', () => {
    const rootCandidates = buildModelEndpointCandidates(
      'https://api.openai.com',
      'openai-compatible',
    ).map(item => item.url);
    expect(rootCandidates).toEqual([
      'https://api.openai.com/models',
      'https://api.openai.com/v1/models',
    ]);

    const versionedCandidates = buildModelEndpointCandidates(
      'https://api.groq.com/openai/v1',
    ).map(item => item.url);
    expect(versionedCandidates).toEqual([
      'https://api.groq.com/openai/v1/models',
    ]);

    const openRouter = buildModelEndpointCandidates(
      'https://openrouter.ai/api/v1',
    );
    expect(openRouter[0]).toMatchObject({
      url: 'https://openrouter.ai/api/v1/models/user',
      verifiesKey: true,
    });
    expect(openRouter[1].url).toBe('https://openrouter.ai/api/v1/models');

    const ollama = buildModelEndpointCandidates(
      'http://localhost:11434',
      'ollama',
    );
    expect(ollama[0]).toMatchObject({
      url: 'http://localhost:11434/api/tags',
      kind: 'ollama',
    });
    expect(ollama.map(item => item.url)).toContain(
      'http://localhost:11434/v1/models',
    );

    const anthropic = buildModelEndpointCandidates(
      'https://api.anthropic.com',
      'anthropic',
    );
    expect(anthropic[0].url).toBe('https://api.anthropic.com/v1/models');
    expect(anthropic[0].kind).toBe('anthropic');

    expect(buildModelEndpointCandidates('', 'openai-compatible')).toEqual([]);
  });
});

describe('model list parsing', () => {
  test('parses OpenAI { data } shape with metadata', () => {
    const models = parseModelList(
      {
        data: [
          {
            id: 'gpt-4o',
            context_length: 128000,
            architecture: { input_modalities: ['text', 'image'] },
          },
          { id: 'gpt-4o-mini', context_length: 128000 },
        ],
      },
      'openai',
    );
    expect(models.map(model => model.id)).toEqual(['gpt-4o', 'gpt-4o-mini']);
    expect(models[0].contextLength).toBe(128000);
    expect(models[0].vision).toBe(true);
  });

  test('parses Ollama { models: [{ name }] } shape', () => {
    const models = parseModelList(
      {
        models: [
          { name: 'llama3.2:latest', model: 'llama3.2:latest' },
          { name: 'qwen2.5:7b' },
        ],
      },
      'ollama',
    );
    expect(models.map(model => model.id)).toEqual([
      'llama3.2:latest',
      'qwen2.5:7b',
    ]);
  });

  test('parses Gemini and Anthropic shapes and strips models/ prefix when needed', () => {
    const gemini = parseModelList(
      {
        models: [
          {
            name: 'models/gemini-2.5-flash',
            displayName: 'Gemini 2.5 Flash',
            inputTokenLimit: 1048576,
          },
        ],
      },
      'openai',
    );
    expect(gemini[0]).toMatchObject({
      id: 'gemini-2.5-flash',
      label: 'Gemini 2.5 Flash',
      contextLength: 1048576,
    });

    const anthropic = parseModelList(
      {
        data: [
          {
            id: 'claude-sonnet-4-20250514',
            display_name: 'Claude Sonnet 4',
            type: 'model',
          },
        ],
      },
      'anthropic',
    );
    expect(anthropic[0].id).toBe('claude-sonnet-4-20250514');
    expect(anthropic[0].label).toBe('Claude Sonnet 4');
  });

  test('parses raw arrays, OpenRouter pricing and deduplicates', () => {
    const models = parseModelList(
      [
        'plain-model',
        { id: 'google/gemini-2.0-flash-exp:free' },
        {
          id: 'meta/llama:free',
          pricing: { prompt: '0', completion: '0' },
          context_length: 131072,
        },
        { id: 'meta/llama:free', context_length: 131072 },
        { id: '  ' },
        null,
      ],
      'openai',
    );
    expect(models.map(model => model.id)).toEqual([
      'google/gemini-2.0-flash-exp:free',
      'meta/llama:free',
      'plain-model',
    ]);
    expect(models[1].free).toBe(true);
    expect(models[1].contextLength).toBe(131072);
    expect(parseModelList({ unexpected: true })).toEqual([]);
  });

  test('formats context lengths', () => {
    expect(formatContextLength(128000)).toBe('128k');
    expect(formatContextLength(1048576)).toBe('1M');
    expect(formatContextLength(512)).toBe('512');
  });
});

describe('protocol headers', () => {
  test('Anthropic uses x-api-key and anthropic-version, not Bearer', () => {
    const headers = buildAuthHeaders('anthropic', 'sk-ant-123');
    expect(headers['x-api-key']).toBe('sk-ant-123');
    expect(headers['anthropic-version']).toBe('2023-06-01');
    expect(headers.Authorization).toBeUndefined();
  });

  test('OpenAI-compatible uses Bearer and supports custom headers', () => {
    const headers = buildAuthHeaders('openai-compatible', 'sk-test', {
      'HTTP-Referer': 'https://myapp.example',
    });
    expect(headers.Authorization).toBe('Bearer sk-test');
    expect(headers['HTTP-Referer']).toBe('https://myapp.example');
  });

  test('keyless local Ollama and LM Studio send no auth header', () => {
    const ollamaHeaders = buildAuthHeaders('ollama', '');
    expect(ollamaHeaders.Authorization).toBeUndefined();
    expect(ollamaHeaders['x-api-key']).toBeUndefined();
    const lmStudioHeaders = buildAuthHeaders('openai-compatible', '');
    expect(lmStudioHeaders.Authorization).toBeUndefined();
  });

  test('custom header JSON validation rejects bad input', () => {
    expect(parseCustomHeadersJson('').error).toBeNull();
    expect(
      parseCustomHeadersJson('{"HTTP-Referer":"https://x.example"}').headers,
    ).toEqual({ 'HTTP-Referer': 'https://x.example' });
    expect(parseCustomHeadersJson('{bad').error).toContain('valid JSON');
    expect(parseCustomHeadersJson('[1,2]').error).toContain('JSON object');
    expect(parseCustomHeadersJson('{"X-Test":5}').error).toContain('string');
  });
});

describe('error redaction and diagnostics', () => {
  test('never leaks API keys or bearer tokens', () => {
    const key = 'sk-secret-key-1234567890';
    const text = `Failed with key=${key} Authorization: Bearer ${key} and raw ${key}`;
    const redacted = redactSecrets(text, key);
    expect(redacted).not.toContain(key);
    expect(redacted).not.toContain('secret-key');
    expect(redacted).toContain('[redacted]');
  });

  test('diagnostics include status, URL and message but not the key', () => {
    const key = 'sk-ant-super-secret-key';
    const details = formatConnectionDiagnostics({
      errorMessage: `Invalid API key (401) at https://api.example.com/v1/models?key=${key}`,
      protocol: 'anthropic',
      baseUrl: 'https://api.example.com/v1',
      apiKey: key,
      model: 'claude-sonnet-4',
      status: 401,
      detail: `bad key ${key}`,
      attemptedUrls: [`https://api.example.com/v1/models?key=${key}`],
      providerName: 'Anthropic',
    });
    expect(details).toContain('HTTP status: 401');
    expect(details).toContain('https://api.example.com/v1');
    expect(details).toContain('API key: sk-…-key');
    expect(details).not.toContain(key);
    expect(details).not.toContain('super-secret');
  });
});
