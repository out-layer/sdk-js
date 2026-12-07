import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The custody fixtures are custody-core's vectors
// (`shared-tee-helpers/custody-core/vectors`), copied byte for byte: each is
// held here to the digest of the file it was copied from, and used by the
// tests beside this one. A vector that changes there changes here with its
// digest.
const VECTORS: Record<string, string> = {
  'keys.json': '9fd6cf50442a75c30c86bbce4655eeb636bd148635970b1420c2940414f0bc5f',
  'messages.json': '1d572ae0dbe735d7eeca74d34552a4ba6dff2e647c30f46c135bd3a3306d4671',
  'proofs.json': 'a5af09105a31b444a08556fbc7e18a8cf6526de8ae371d20dbfa79f06878bb52',
  'agent_request.json': 'edfc21795c82901fdfe0e5ea4d864956be39ef6b5f4f39d13204096475d74327',
  'deterministic.json': '2c7173f61c2753e977f29802793510be216e0306e5877cdeb0ee982c0d9bb14d',
  'seal.json': '21520b9117688e5c2461ab8f4fd058dd35e5f8fae75bdbe767cd6fc62801f84c',
  'statement.json': '37034cdeb500d9835a487edf2df541670c548a798facfa631df5ca2a09028bdc',
  'nep413_agent_key_vector.json':
    '7d63319f8eba72d247dba7a0137ae1d4d96a84a26e3152ec4c59e77bb0abc17e',
};

describe("custody-core's vectors", () => {
  it('are the files they were copied from', () => {
    for (const [name, digest] of Object.entries(VECTORS)) {
      const bytes = readFileSync(new URL(`./fixtures/custody/${name}`, import.meta.url));
      expect(createHash('sha256').update(bytes).digest('hex'), name).toBe(digest);
    }
  });
});
