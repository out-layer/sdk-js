import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { handlers } from './handlers.js';

// The suite's own calls name their network or run on mainnet: a developer's
// OUTLAYER_NETWORK does not reach them (tests/network.test.ts sets its own).
// biome-ignore lint/performance/noDelete: an env var assigned undefined reads as the string "undefined"
delete process.env.OUTLAYER_NETWORK;

export const server = setupServer(...handlers);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
