/**
 * The simulation worker (ADR-003): it runs a city off the UI thread. The page talks to it only
 * through the protocol's worker channel. The worker's name is the query part of the page's address.
 */
import { loadCity, startWorker } from '@cityscape/sim-host';
import citiesText from '../../../packs/cities/pack.json?raw';
import coreText from '../../../packs/core/pack.json?raw';
import { readChoice } from './choice.js';

declare const self: { readonly name: string };
const { character, size, seed, events } = readChoice(self.name);

// The run starts at midnight, and nobody gets up for hours. With the usual short slices and pauses, 10,000 people
// cannot leave home at 600×.
startWorker({ ...loadCity(coreText, seed, character === '' ? undefined : { packText: citiesText, character, size }, events === 'on'), speed: 600, sliceMs: 0, sliceBudgetMs: 16 });
