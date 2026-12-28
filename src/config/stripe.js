import Stripe from 'stripe';
import { env } from './env.js';
import { ApiError } from '../utils/apiError.js';

let stripeClient = null;

/**
 * Returns the Stripe client, created on first use.
 * Building it lazily means a missing key disables payments instead of
 * stopping the whole server from starting.
 */
export function getStripe() {
  if (!env.stripeSecretKey) {
    throw new ApiError(503, 'Payments are not configured on this server (STRIPE_SECRET_KEY is missing)');
  }
  if (!stripeClient) {
    stripeClient = new Stripe(env.stripeSecretKey);
  }
  return stripeClient;
}

/** This project is intended for Stripe test mode only. */
export function warnIfNotTestMode() {
  if (env.stripeSecretKey && !env.stripeSecretKey.startsWith('sk_test')) {
    console.warn('WARNING: STRIPE_SECRET_KEY is not a test key. Bechedaw is intended for Stripe test mode only.');
  }
}
