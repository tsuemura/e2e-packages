import { generateText } from 'ai';
import { describe, expect, it, vi } from 'vitest';
import { aiDesigner } from '../../src/ai.ts';

vi.mock('ai', () => ({ generateText: vi.fn(async () => ({ text: '{"steps":[]}' })) }));

describe('aiDesigner', () => {
  it('sends the prompt to the model and answers with its text', async () => {
    const model = 'openai/some-model';

    const answer = await aiDesigner(model)('design this');

    expect(answer).toBe('{"steps":[]}');
    expect(generateText).toHaveBeenCalledWith({ model, prompt: 'design this' });
  });
});
