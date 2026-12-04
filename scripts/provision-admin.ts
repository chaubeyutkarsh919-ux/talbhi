import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getDatabase } from 'firebase-admin/database';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';

type TargetRole = 'admin' | 'delivery_partner' | 'customer';

function parseArgs(argv: string[]) {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const val = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : 'true';
      args[key] = val;
      if (val !== 'true') i += 1;
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const emailArg = (args.email || '').trim();
  const uidArg = (args.uid || '').trim();
  const roleArg = ((args.role || 'admin').trim().toLowerCase()) as TargetRole;

  if (!emailArg && !uidArg) {
    console.error(
      'Usage: npx tsx scripts/provision-admin.ts (--uid <firebaseUid> | --email <userEmail>) [--role admin|delivery_partner|customer]'
    );
    process.exit(1);
  }

  if (roleArg !== 'admin' && roleArg !== 'delivery_partner' && roleArg !== 'customer') {
    console.error('Error: --role must be one of admin, delivery_partner, or customer.');
    process.exit(1);
  }

  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
    projectId: string;
    firestoreDatabaseId?: string;
    storageBucket?: string;
  };

  const databaseURL =
    process.env.FIREBASE_DATABASE_URL || `https://${cfg.projectId}-default-rtdb.firebaseio.com`;

  const app =
    getApps().length > 0
      ? getApp()
      : initializeApp({
          projectId: cfg.projectId,
          storageBucket: cfg.storageBucket,
          databaseURL,
        });

  const adminAuth = getAuth(app);
  const userRecord = uidArg
    ? await adminAuth.getUser(uidArg)
    : await adminAuth.getUserByEmail(emailArg);

  await adminAuth.setCustomUserClaims(userRecord.uid, {
    admin: roleArg === 'admin',
    deliveryPartner: roleArg === 'delivery_partner',
  });

  const db = getFirestore(app, cfg.firestoreDatabaseId || '(default)');
  await db
    .doc(`users/${userRecord.uid}`)
    .set(
      {
        id: userRecord.uid,
        email: userRecord.email || '',
        name: userRecord.displayName || userRecord.email?.split('@')[0] || 'TALBHI Admin',
        role: roleArg,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

  try {
    await getDatabase(app).ref(`users/${userRecord.uid}`).update({
      id: userRecord.uid,
      email: userRecord.email || '',
      name: userRecord.displayName || userRecord.email?.split('@')[0] || 'TALBHI Admin',
      role: roleArg,
      updatedAt: Date.now(),
    });
  } catch (err) {
    console.warn(
      'Note: RTDB user sync skipped (enable Realtime Database in Firebase Console if needed):',
      err instanceof Error ? err.message : String(err)
    );
  }

  console.log(
    `Success: Provisioned ${userRecord.uid} (${userRecord.email || 'no-email'}) with role='${roleArg}' and Firebase Custom Claims.`
  );
  console.log('User must sign out/in or call getIdToken(true) to receive updated claims.');
}

main().catch((err) => {
  console.error('Provisioning failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
