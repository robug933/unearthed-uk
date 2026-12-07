import type { Action, Category, Severity, Verification } from './schema.ts';
import type { ListingStatus } from './metrics.ts';
import type { ProductStatus } from './model.ts';

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const longDateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export const formatDate = (d: string) => dateFmt.format(new Date(`${d}T00:00:00Z`));
export const formatLongDate = (d: string) => longDateFmt.format(new Date(`${d}T00:00:00Z`));
export const formatGbp = (n: number) => `£${n.toFixed(2)}`;
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

export const CATEGORY_LABEL: Record<Category, string> = {
  lamp: 'Lamp',
  'light-fitting': 'Light fitting',
  charger: 'Charger',
  'power-supply': 'Power supply',
  adaptor: 'Adaptor',
  'extension-lead': 'Extension lead',
  heater: 'Heater',
  'kitchen-appliance': 'Kitchen appliance',
  'hair-and-beauty': 'Hair and beauty',
  'power-tool': 'Power tool',
  other: 'Other',
};

export const SEVERITY_LABEL: Record<Severity, string> = {
  critical: 'Critical',
  serious: 'Serious',
  compliance: 'Compliance',
};

export const SEVERITY_EXPLAINED: Record<Severity, string> = {
  critical: 'Risk of electric shock or fire in normal use.',
  serious: 'A defect that makes shock or fire more likely with wear or misuse.',
  compliance: 'A legal requirement missed, hiding who is responsible or misleading buyers.',
};

export const VERIFICATION_LABEL: Record<Verification, string> = {
  pending: 'Awaiting review',
  reviewed: 'Evidence reviewed',
  corroborated: 'Corroborated',
  official: 'Officially confirmed',
};

export const VERIFICATION_EXPLAINED: Record<Verification, string> = {
  pending: 'Not yet checked by a maintainer. Not published on the live site.',
  reviewed: 'A maintainer checked the photos and the account before publishing.',
  corroborated: 'Two or more independent buyers reported it, or a maintainer reproduced the finding.',
  official: 'Confirmed by a recall, Trading Standards action, or a removal citing safety.',
};

export const LISTING_STATUS_LABEL: Record<ListingStatus, string> = {
  live: 'On sale',
  unavailable: 'Unavailable',
  removed: 'Removed',
  unknown: 'Not yet checked',
};

export const PRODUCT_STATUS_LABEL: Record<ProductStatus, string> = {
  'on-sale': 'Still on sale',
  removed: 'Removed',
  unknown: 'Status unknown',
};

export const OUTCOME_LABEL: Record<Action['outcome'], string> = {
  declined: 'Declined',
  ignored: 'No reply',
  acknowledged: 'Acknowledged',
  refunded: 'Refunded',
  'listing-removed': 'Listing removed',
  pending: 'Pending',
  other: 'Other',
};

export const FULFILMENT_LABEL = {
  marketplace: 'Stored and shipped by the marketplace',
  seller: 'Shipped by the seller',
  unknown: 'Not recorded',
} as const;
