import type { IdTokenResult, User } from 'firebase/auth';
import type { AppView, UserRole } from '../types/talbhi';

export interface CustomRoleClaims {
  admin: boolean;
  deliveryPartner: boolean;
}

export interface ResolvedAuthClaims {
  role: UserRole;
  claims: CustomRoleClaims;
  tokenResult: IdTokenResult;
}

export const AUTHORIZED_ADMIN_EMAILS = ['manasbrahman7291@gmail.com'] as const;

const AUTHORIZED_ADMIN_EMAIL_SET = new Set<string>(
  AUTHORIZED_ADMIN_EMAILS.map((email) => email.trim().toLowerCase())
);

export function isAuthorizedAdminEmail(
  email: string | null | undefined,
  emailVerified = true
): boolean {
  if (!emailVerified || typeof email !== 'string') return false;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  return AUTHORIZED_ADMIN_EMAIL_SET.has(normalized);
}

export function deriveRoleFromTokenClaims(
  claims: Record<string, unknown>,
  emailInfo?: { email?: string | null; emailVerified?: boolean }
): {
  role: UserRole;
  claims: CustomRoleClaims;
} {
  const tokenEmail = typeof claims.email === 'string' ? claims.email : null;
  const tokenEmailVerified = claims.email_verified === true;
  const allowlistedAdmin = isAuthorizedAdminEmail(
    emailInfo?.email ?? tokenEmail,
    emailInfo?.emailVerified ?? tokenEmailVerified
  );
  const isAdmin = claims.admin === true || allowlistedAdmin;
  const isDeliveryPartner = !isAdmin && claims.deliveryPartner === true;
  const role: UserRole = isAdmin
    ? 'admin'
    : isDeliveryPartner
      ? 'delivery_partner'
      : 'customer';

  return {
    role,
    claims: {
      admin: isAdmin,
      deliveryPartner: isDeliveryPartner,
    },
  };
}

export async function resolveUserRoleFromClaims(
  user: User,
  forceRefresh = false
): Promise<ResolvedAuthClaims> {
  const tokenResult = await user.getIdTokenResult(forceRefresh);
  const { role, claims } = deriveRoleFromTokenClaims(
    tokenResult.claims as Record<string, unknown>,
    { email: user.email, emailVerified: user.emailVerified }
  );
  return { role, claims, tokenResult };
}

export function defaultPathForRole(role: UserRole): string {
  switch (role) {
    case 'admin':
      return '/admin';
    case 'delivery_partner':
      return '/delivery';
    default:
      return '/customer';
  }
}

export function defaultViewForRole(role: UserRole): AppView {
  switch (role) {
    case 'admin':
      return 'admin';
    case 'delivery_partner':
      return 'partner';
    default:
      return 'catalog';
  }
}
