import 'dotenv/config';
import { db, pool } from '../src/db/index.ts';
import { seedAdminFromEnv } from '../src/services/authService.ts';

async function main() {
  const result = await seedAdminFromEnv(db, {
    username: process.env.SEED_ADMIN_USERNAME,
    password: process.env.SEED_ADMIN_PASSWORD,
    name: process.env.SEED_ADMIN_NAME,
  });

  if (result.created) {
    console.log(`Created initial admin user: ${result.username}`);
  } else {
    console.log(`Admin user already exists (${result.username}); no changes made.`);
  }
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : 'Failed to seed admin user.');
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
