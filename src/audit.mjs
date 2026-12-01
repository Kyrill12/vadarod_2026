import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

// Audit trail of agent operations, one JSON object per line: API calls, drafts, confirmations, refusals.
// It records what the system did, not the dialogue, so it can be checked after the fact.
export function createAudit(file) {
    mkdirSync(dirname(file), { recursive: true });
    return {
        log(event) {
            const entry = { id: randomUUID(), at: new Date().toISOString(), ...event };
            appendFileSync(file, `${JSON.stringify(entry)}\n`);
            return entry;
        },
        list(limit = 50) {
            if (!existsSync(file)) return [];
            const lines = readFileSync(file, 'utf8').trim().split('\n').filter(Boolean);
            return lines.slice(-limit).map((line) => JSON.parse(line)).reverse();
        },
    };
}
