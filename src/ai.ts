import { generateText, type LanguageModel } from 'ai';
import type { Designer } from './design.ts';

/** A designer that asks an AI SDK model. Lives in its own entry so the main one needs no `ai`. */
export function aiDesigner(model: LanguageModel): Designer {
  return async (prompt) => (await generateText({ model, prompt })).text;
}
