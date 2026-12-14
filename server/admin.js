import { MongoClient } from 'mongodb';

const email = process.argv[2]?.trim().toLowerCase();
if (!email) throw new Error('Usage: npm run admin -- you@example.com');
const client = new MongoClient(process.env.MONGO_URI);
try {
  const result = await client.db(process.env.MONGO_DB || 'studio_store')
    .collection('users').updateOne({ email }, { $set: { role: 'admin' } });
  if (!result.matchedCount) throw new Error('Register and verify this email in the store first.');
  console.log('Admin access enabled for', email);
} finally {
  await client.close();
}
