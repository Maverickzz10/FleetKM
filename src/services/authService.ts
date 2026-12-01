import { and, count, eq, gt } from 'drizzle-orm';
import type { AppDatabase } from '../db/index.ts';
import { sessions, users, type UserRecord, type UserRole } from '../db/schema.ts';
import { bootstrapAdminSchema, type BootstrapAdminInput, type LoginInput } from '../shared/schemas/auth.ts';
import { ConflictError, ForbiddenError, UnauthorizedError, ValidationError } from './errors.ts';
import { generateSessionToken, hashPassword, hashSessionToken, verifyPassword } from './password.ts';

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export interface SafeUser {
  id: number;
  username: string;
  name: string;
  role: UserRole;
  isActive: boolean;
  licenceExpiry: string | null;
  createdAt: Date;
}

export interface AuthResult {
  token: string;
  user: SafeUser;
}

export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

export function toSafeUser(record: UserRecord): SafeUser {
  return {
    id: record.id,
    username: record.username,
    name: record.name,
    role: record.role,
    isActive: record.isActive,
    licenceExpiry: record.licenceExpiry,
    createdAt: record.createdAt,
  };
}

async function createSession(database: AppDatabase, userId: number): Promise<string> {
  const token = generateSessionToken();
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  try {
    await database.insert(sessions).values({
      tokenHash,
      userId,
      expiresAt,
    });
    return token;
  } catch (error) {
    throw new Error('Failed to create session.', { cause: error });
  }
}

export async function getBootstrapStatus(database: AppDatabase): Promise<{ needsAdminSetup: boolean }> {
  try {
    const existingAdmins = await database
      .select({ id: users.id })
      .from(users)
      .where(eq(users.role, 'ADMIN'))
      .limit(1);
    return { needsAdminSetup: existingAdmins.length === 0 };
  } catch (error) {
    throw new Error('Failed to check admin setup status.', { cause: error });
  }
}

export async function bootstrapFirstAdmin(
  database: AppDatabase,
  input: BootstrapAdminInput
): Promise<AuthResult> {
  const normalized = normalizeUsername(input.username);
  const passwordHash = await hashPassword(input.password);

  const createdUser = await database.transaction(async (tx) => {
    const existingAdmins = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.role, 'ADMIN'))
      .limit(1);

    if (existingAdmins.length > 0) {
      throw new ConflictError('An administrator account already exists. Please sign in.');
    }

    const existingUsername = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.username, normalized))
      .limit(1);

    if (existingUsername.length > 0) {
      throw new ConflictError('This username is already taken.');
    }

    const [inserted] = await tx
      .insert(users)
      .values({
        username: normalized,
        name: input.name.trim(),
        passwordHash,
        role: 'ADMIN',
        isActive: true,
      })
      .returning();

    return inserted;
  });

  const token = await createSession(database, createdUser.id);
  return { token, user: toSafeUser(createdUser) };
}

export async function seedAdminFromEnv(
  database: AppDatabase,
  env: { username?: string; password?: string; name?: string }
): Promise<{ created: boolean; username: string }> {
  const parsed = bootstrapAdminSchema.safeParse({
    username: env.username ?? '',
    password: env.password ?? '',
    name: env.name ?? 'Fleet Admin',
  });

  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid SEED_ADMIN_* environment variables.';
    throw new ValidationError(
      `Invalid admin seed configuration: ${firstIssue}. Set SEED_ADMIN_USERNAME, SEED_ADMIN_PASSWORD (min 8 chars), and optional SEED_ADMIN_NAME.`
    );
  }

  const normalized = normalizeUsername(parsed.data.username);
  const existingAdmins = await database
    .select({ id: users.id, username: users.username })
    .from(users)
    .where(eq(users.role, 'ADMIN'))
    .limit(1);

  if (existingAdmins.length > 0) {
    return { created: false, username: existingAdmins[0].username };
  }

  const passwordHash = await hashPassword(parsed.data.password);
  await database.insert(users).values({
    username: normalized,
    name: parsed.data.name,
    passwordHash,
    role: 'ADMIN',
    isActive: true,
  });

  return { created: true, username: normalized };
}

export async function loginWithPassword(
  database: AppDatabase,
  input: LoginInput
): Promise<AuthResult> {
  const normalized = normalizeUsername(input.username);
  let matchedUser: UserRecord | undefined;

  try {
    const rows = await database
      .select()
      .from(users)
      .where(eq(users.username, normalized))
      .limit(1);
    matchedUser = rows[0];
  } catch (error) {
    throw new Error('Failed to verify credentials.', { cause: error });
  }

  if (!matchedUser) {
    throw new UnauthorizedError('Invalid username or password.');
  }

  const validPassword = await verifyPassword(input.password, matchedUser.passwordHash);
  if (!validPassword) {
    throw new UnauthorizedError('Invalid username or password.');
  }

  if (!matchedUser.isActive) {
    throw new ForbiddenError('Your account is inactive. Contact an administrator.');
  }

  const token = await createSession(database, matchedUser.id);
  return { token, user: toSafeUser(matchedUser) };
}

export async function loginWithFirebaseIdentity(
  database: AppDatabase,
  firebaseUid: string,
  email?: string,
  emailVerified = false
): Promise<AuthResult> {
  let matchedUser: UserRecord | undefined;

  try {
    const byUid = await database
      .select()
      .from(users)
      .where(eq(users.firebaseUid, firebaseUid))
      .limit(1);
    matchedUser = byUid[0];

    if (!matchedUser && email) {
      if (!emailVerified) {
        throw new ForbiddenError(
          'Your Google email address must be verified before linking it to a fleet account.'
        );
      }
      const byUsername = await database
        .select()
        .from(users)
        .where(eq(users.username, normalizeUsername(email)))
        .limit(1);
      matchedUser = byUsername[0];
    }
  } catch (error) {
    if (error instanceof ForbiddenError) throw error;
    throw new Error('Failed to verify linked user account.', { cause: error });
  }

  if (!matchedUser) {
    throw new ForbiddenError(
      'Public sign-up is disabled. Ask an administrator to create your account first.'
    );
  }

  if (!matchedUser.isActive) {
    throw new ForbiddenError('Your account is inactive. Contact an administrator.');
  }

  if (!matchedUser.firebaseUid) {
    await database
      .update(users)
      .set({ firebaseUid, updatedAt: new Date() })
      .where(eq(users.id, matchedUser.id));
  }

  const token = await createSession(database, matchedUser.id);
  return { token, user: toSafeUser(matchedUser) };
}

export async function getUserBySessionToken(
  database: AppDatabase,
  rawToken: string
): Promise<SafeUser | null> {
  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();

  let row: { user: UserRecord; sessionId: number } | undefined;
  try {
    const rows = await database
      .select({
        user: users,
        sessionId: sessions.id,
      })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
      .limit(1);
    row = rows[0];
  } catch (error) {
    throw new Error('Failed to verify active session.', { cause: error });
  }

  if (!row) {
    return null;
  }

  if (!row.user.isActive) {
    await database.delete(sessions).where(eq(sessions.id, row.sessionId));
    throw new ForbiddenError('Your account is inactive. Contact an administrator.');
  }

  return toSafeUser(row.user);
}

export async function logoutBySessionToken(database: AppDatabase, rawToken: string): Promise<void> {
  const tokenHash = hashSessionToken(rawToken);
  try {
    await database.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
  } catch (error) {
    throw new Error('Failed to revoke session.', { cause: error });
  }
}

export async function getUserStats(database: AppDatabase): Promise<{
  totalUsers: number;
  activeUsers: number;
  adminCount: number;
  driverCount: number;
}> {
  try {
    const [totalRow] = await database.select({ value: count() }).from(users);
    const [activeRow] = await database
      .select({ value: count() })
      .from(users)
      .where(eq(users.isActive, true));
    const [adminRow] = await database
      .select({ value: count() })
      .from(users)
      .where(eq(users.role, 'ADMIN'));
    const [driverRow] = await database
      .select({ value: count() })
      .from(users)
      .where(eq(users.role, 'DRIVER'));

    return {
      totalUsers: Number(totalRow?.value ?? 0),
      activeUsers: Number(activeRow?.value ?? 0),
      adminCount: Number(adminRow?.value ?? 0),
      driverCount: Number(driverRow?.value ?? 0),
    };
  } catch (error) {
    throw new Error('Failed to load user summary.', { cause: error });
  }
}
