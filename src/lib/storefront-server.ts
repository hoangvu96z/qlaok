import { dbFindStorefrontShopBySlug } from '@/lib/db';
import {
  extractRequestToken,
  isShopBoundStaffSession,
  verifyRequestUser,
  type VerifiedSessionUser,
} from '@/lib/server-auth';
import { dbGetShopMembershipForUser } from '@/lib/shop-permissions';
import { verifyActiveShopStaffSession } from '@/lib/staff-accounts';
import type { Shop, ShopMembership } from '@/types/qlaok';

export type StorefrontRouteAccessResult =
  | { status: 'found'; shop: Shop }
  | { status: 'not_found' }
  | { status: 'unavailable' };

export class StorefrontUnavailableError extends Error {
  readonly code = 'STOREFRONT_UNAVAILABLE';

  constructor(message = 'Storefront backend is temporarily unavailable.') {
    super(message);
    this.name = 'StorefrontUnavailableError';
  }
}

export interface ResolveStorefrontRouteAccessDeps {
  findShopBySlug?: (slug: string) => Promise<Shop | null>;
  getRequest?: () => Promise<Request | null> | Request | null;
  verifyUser?: (req: Request) => Promise<VerifiedSessionUser | null>;
  verifyStaffSession?: (params: {
    userId: string;
    shopId: string;
    sessionVersion?: number;
  }) => Promise<{ active: boolean; membership: ShopMembership | null; failureReason?: 'revoked' | 'unavailable' }>;
  getShopMembershipForUser?: (
    shopId: string,
    userId: string
  ) => Promise<ShopMembership | null>;
}

/**
 * Determines whether a storefront route (`/s/[slug]` or `/s/[slug]/menu`) should:
 * - render (`status: 'found'`) for a published shop (canonical or alias slug),
 *   or an unpublished shop requested by its owner, an active shop member, or Super Admin;
 * - return HTTP 404 (`status: 'not_found'`) ONLY when the backend confirms the shop
 *   does not exist or is unpublished to an unauthorized caller (preserving identical
 *   external behavior for both cases so unpublished shops are never leaked);
 * - fail with a retryable 5xx error (`status: 'unavailable'`) when the database or
 *   session verification backend is unavailable, preventing false 404s on outages.
 */
export async function resolveStorefrontRouteAccess(
  slug: string,
  deps: ResolveStorefrontRouteAccessDeps = {}
): Promise<StorefrontRouteAccessResult> {
  const findShopBySlug = deps.findShopBySlug ?? dbFindStorefrontShopBySlug;

  let shop: Shop | null;
  try {
    shop = await findShopBySlug(slug);
  } catch {
    return { status: 'unavailable' };
  }

  if (!shop) {
    return { status: 'not_found' };
  }

  if (shop.is_published !== false) {
    return { status: 'found', shop };
  }

  // Unpublished shop: authorize only verified Super Admin, shop owner, or active shop member.
  const req = deps.getRequest ? await deps.getRequest() : null;
  if (!req || !extractRequestToken(req)) {
    return { status: 'not_found' };
  }

  const verifyUser = deps.verifyUser ?? verifyRequestUser;
  let sessionUser: VerifiedSessionUser | null;
  try {
    sessionUser = await verifyUser(req);
  } catch {
    return { status: 'unavailable' };
  }

  if (!sessionUser) {
    return { status: 'not_found' };
  }

  if (sessionUser.role === 'admin') {
    return { status: 'found', shop };
  }

  if (isShopBoundStaffSession(sessionUser)) {
    if (sessionUser.shop_id !== shop.id) {
      return { status: 'not_found' };
    }
    const verifyStaffSession =
      deps.verifyStaffSession ?? verifyActiveShopStaffSession;
    try {
      const staffCheck = await verifyStaffSession({
        userId: sessionUser.sub,
        shopId: shop.id,
        sessionVersion: sessionUser.sv,
      });
      if (staffCheck.failureReason === 'unavailable') return { status: 'unavailable' };
      return staffCheck.active && staffCheck.membership
        ? { status: 'found', shop }
        : { status: 'not_found' };
    } catch {
      return { status: 'unavailable' };
    }
  }

  if (sessionUser.sub === shop.owner_id) {
    return { status: 'found', shop };
  }

  const getShopMembershipForUser =
    deps.getShopMembershipForUser ?? dbGetShopMembershipForUser;
  try {
    const membership = await getShopMembershipForUser(shop.id, sessionUser.sub);
    return membership?.is_active
      ? { status: 'found', shop }
      : { status: 'not_found' };
  } catch {
    return { status: 'unavailable' };
  }
}

export function buildStorefrontAuthRequestFromHeaders(
  reqHeaders: Pick<Headers, 'get'>
): Request | null {
  const authHeaders = new Headers();
  const cookie = reqHeaders.get('cookie');
  const authorization = reqHeaders.get('authorization');
  const customToken = reqHeaders.get('x-qlaok-token');
  if (cookie) authHeaders.set('cookie', cookie);
  if (authorization) authHeaders.set('authorization', authorization);
  if (customToken) authHeaders.set('x-qlaok-token', customToken);
  if (!cookie && !authorization && !customToken) {
    return null;
  }
  return new Request('http://localhost/', { headers: authHeaders });
}
