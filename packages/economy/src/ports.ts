/** What other domains may use of `economy`: its ports (ARCHITECTURE.md §5 rule 2). */

import type { HouseholdTerms, PostingReason } from './payday.js';

export type HireResult = 'hired' | 'noVacancy';
export type PurchaseResult = 'paid' | 'insufficientFunds';

/** The last full week from payday to payday: what an account got (above 0) and paid (below 0) for each reason, and the bills that it could not pay. */
export type LastWeek = Readonly<Record<PostingReason | 'unpaid', number>>;

/**
 * Money is in whole cents. Facilities are world indexes. Households and citizens are row indexes:
 * neither is ever freed (ADR-033).
 */
export type EconomyPorts = {
  read: {
    /** What one visit for `activity` costs, wherever it is offered. 0 if it is free: then there is nothing to purchase. */
    price(activity: string): number;
    balance(household: number): number;
    /** What the city or a business has, and their last week. A business is a facility with staff. */
    accountOf(owner: 'city' | { readonly business: number }): { readonly balance: number; readonly week: LastWeek };
    lastWeek(household: number): LastWeek;
    /** What the household can spend freely: its balance above the reserve for its people and the bills of a week, never below 0. */
    discretionaryBudget(household: number): number;
    /** The citizen's job, if they have one. The wage is per week. `shift` counts from 0, in the list of the facility's type. */
    positionOf(citizen: number): { readonly facility: number; readonly wage: number; readonly shift: number } | undefined;
  };
  request: {
    /** Opens the account of the next household (0, 1, 2, …). Savings: a safe integer, at least 0. The terms never change. */
    openHousehold(household: number, savings: number, terms: HouseholdTerms): void;
    /** Gives the citizen a free position at the facility: the one with the lowest number, of those with one of the `shifts`, if they are given. Throws if they already have a job. */
    hire(citizen: number, household: number, facility: number, shifts?: readonly number[]): HireResult;
    /** Pays for one visit. It may use the whole balance, the reserve included. */
    purchase(household: number, facility: number, activity: string): PurchaseResult;
    /** Pays one ticket. Without enough money, the ride is free, and the week counts it as unpaid. */
    payFare(household: number): void;
  };
};
