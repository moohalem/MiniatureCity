/**
 * The Phase 0 shell domain (plan §9.7 J3): a domain module that owns nothing and schedules nothing.
 * A simulation needs at least one domain module, the toy domain is test-only (D5) and the first
 * real domains arrive in Phase 1, so the browser shell runs this one: the clock, housekeeping and
 * minute hashes still run, which is all A0-5 checks. It is replaced, not grown, in Phase 1.
 */
import type { DomainModule } from '@cityscape/sim-host';

export function createShellDomain(): DomainModule {
  return {
    name: 'shell',
    order: 0,
    register() {},
    init() {},
    checkInvariants: () => [],
  };
}
