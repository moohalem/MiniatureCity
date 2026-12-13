// expect: clean
// Second half of the cycle. dependency-cruiser reports a cycle once, on its first module (cycle-a.ts).
import { a } from './cycle-a';
export const b = (): number => (a.length > 0 ? 0 : 1);
