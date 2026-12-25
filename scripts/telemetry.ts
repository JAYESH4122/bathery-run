/** Prints the handling numbers for the current tuning: `npm run telemetry`. */
import { measure } from '../tests/harness.ts';

const r = await measure();
for (const [k, v] of Object.entries(r)) {
  console.log(k.padEnd(24), typeof v === 'number' ? v.toFixed(2) : v);
}
