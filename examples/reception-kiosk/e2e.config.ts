import type { E2EConfig } from 'e2e';
import { web } from '@e2e-dev/web';
import { scriptedCheckIn } from './scripted-executor.ts';

// A check-in is about 30 taps, more than the default budget of 25 actions per step.
const maxSteps = 60;

// The model path needs `ai` and the credentials of the gateway, and has not been run here.
// DEMO_MODEL is the designer's model, not this one.
const agent =
  process.env.DEMO_AGENT === 'model'
    ? { model: (await import('ai')).gateway(process.env.DEMO_AGENT_MODEL ?? 'openai/gpt-6-luna-fast'), maxSteps }
    : { executor: scriptedCheckIn, maxSteps };

export default {
  targets: [{ engine: web(), app: { url: `http://127.0.0.1:${process.env.KIOSK_PORT}` } }],
  agents: { default: agent },
} satisfies E2EConfig;
