// The same list as crates/domain/src/reference.rs (PLAN §4.10). The contract only sends helplines
// with a care notice, and Settings shows them always. Never add one that isn't in the research.
import type { Helpline, Region } from './api';

const LINES: Partial<Record<Region, Helpline[]>> = {
  DE: [{ name: 'BIÖG', phone: '0221 892031', url: 'https://essstoerungen.bioeg.de' }],
  US: [{ name: 'National Alliance for Eating Disorders', phone: '1-866-662-1235', url: 'https://www.allianceforeatingdisorders.com' }],
};
export const helplinesFor = (region: Region): Helpline[] => LINES[region] ?? [];
