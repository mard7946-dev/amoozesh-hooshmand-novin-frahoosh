/**
 * Clear the retired first-login marker after the caller has completed all
 * authentication, tenant, role, membership, subscription and roster checks.
 * This only updates app_metadata; it never changes the user's password.
 */
export async function clearLegacyPasswordMarker(admin, user, role) {
  if (user?.app_metadata?.must_change_password !== true) {
    return { changed: false, error: null };
  }
  const nextAppMetadata = {
    ...(user.app_metadata ?? {}),
    must_change_password: false,
  };
  const { error } = await admin.auth.admin.updateUserById(user.id, {
    app_metadata: nextAppMetadata,
  });
  return { changed: !error, error: error ?? null, role };
}
