import { isAsOfProviderId } from './asof';

export const TV_PROVIDER_ID = 'tv';

/** Chains that never go to the persistent cache: an archived day would evict the query cache, OPRA data must not be stored. */
export const isMemoryOnly = (providerId: string): boolean => providerId === TV_PROVIDER_ID || isAsOfProviderId(providerId);
