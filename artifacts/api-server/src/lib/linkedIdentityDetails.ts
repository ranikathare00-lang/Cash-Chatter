import { getSupabaseAdmin } from "./supabase";

export type LinkedIdentityDetails = {
  email: string | null;
  emailVerified: boolean;
  googleEmail: string | null;
  googleVerified: boolean;
  hasVerifiedRecoveryMethod: boolean;
};

export async function getLinkedIdentityDetails(
  externalUserId: string,
): Promise<LinkedIdentityDetails> {
  const { data, error } = await getSupabaseAdmin().auth.admin.getUserById(externalUserId);
  if (error || !data?.user) {
    throw new Error(error?.message || "Supabase auth user not found");
  }

  const user = data.user;
  const email = user.email?.trim().toLowerCase() ?? null;
  const emailVerified = Boolean(email && user.email_confirmed_at);

  const googleIdentity = user.identities?.find(
    (identity) => identity.provider?.toLowerCase() === "google",
  );
  const googleEmailRaw =
    typeof googleIdentity?.identity_data?.email === "string"
      ? googleIdentity.identity_data.email.trim().toLowerCase()
      : null;
  const googleEmail = googleEmailRaw || (googleIdentity ? email : null);
  const googleVerified = Boolean(
    googleIdentity &&
      (googleIdentity.identity_data?.email_verified === true ||
        googleIdentity.identity_data?.email_verified === "true" ||
        emailVerified),
  );

  return {
    email,
    emailVerified,
    googleEmail,
    googleVerified,
    hasVerifiedRecoveryMethod: emailVerified || googleVerified,
  };
}

export async function getVerifiedLinkedIdentityIds(
  identities: Array<{ id: number; clerkUserId: string }>,
): Promise<Set<number>> {
  const results = await Promise.all(
    identities.map(async (identity) => {
      try {
        const details = await getLinkedIdentityDetails(identity.clerkUserId);
        return details.hasVerifiedRecoveryMethod ? identity.id : null;
      } catch {
        return null;
      }
    }),
  );
  return new Set(results.filter((id): id is number => id !== null));
}
