/**
 * The simulation worker (ADR-003): it runs the city of the `core` pack, off the UI thread. The page
 * talks to it only through the protocol's worker channel.
 */
import { loadCity, startWorker } from '@cityscape/sim-host';
import packText from '../../../packs/core/pack.json?raw';

// The run starts at midnight, and nobody gets up for hours.
startWorker({ ...loadCity(packText, 1), speed: 600 });
