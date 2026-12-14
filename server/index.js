import express from 'express';
import { checkPassword, createPassword, verifyPassword } from './passwords.js';
import { notifications } from './notifications.js';
import { catalogFields } from './catalog.js';
import { registerAnalytics } from './analytics.js';
import { readFile } from 'node:fs/promises';
import { payments } from './payments.js';
import { MongoClient, ObjectId } from 'mongodb';
import nodemailer from 'nodemailer';
import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const env = process.env;
const port = Number(env.PORT || 4000);
const origin = new URL(env.APP_ORIGIN || 'http://localhost:4000').origin;
if (!env.MONGO_URI || (env.OTP_SECRET?.length ?? 0) < 32) {
  throw new Error('Set MONGO_URI and OTP_SECRET (at least 32 characters) in .env.');
}
const client = await new MongoClient(env.MONGO_URI).connect();
const db = client.db(env.MONGO_DB || 'studio_store');
const users = db.collection('users');
const sessions = db.collection('sessions');
const challenges = db.collection('otp');
const limits = db.collection('limits');
const products = db.collection('products');
const posts = db.collection('posts');
const orders = db.collection('orders');
const media = db.collection('media');
await Promise.all([
  users.createIndex({ email: 1 }, { unique: true }),
  ...[sessions, challenges, limits].map(collection => collection.createIndex({ expires: 1 }, { expireAfterSeconds: 0 })),
  products.createIndex({ slug: 1 }, { unique: true }),
  products.createIndex({ skuKeys: 1 }, { unique: true, partialFilterExpression: { 'skuKeys.0': { $exists: true } } }),
  posts.createIndex({ slug: 1 }, { unique: true }),
  posts.createIndex({ status: 1, publishAt: -1 }),
  orders.createIndex({ userId: 1, requestId: 1 }, { unique: true }),
  orders.createIndex({ status: 1, checkoutExpiresAt: 1 }),
  orders.createIndex({ refundStatus: 1 })
]);
const smtpPort = Number(env.SMTP_PORT || 587);
const mail = nodemailer.createTransport({
  host: env.SMTP_HOST, port: smtpPort, secure: smtpPort === 465, requireTLS: smtpPort !== 465,
  auth: { user: env.SMTP_USER, pass: env.SMTP_PASS }, connectionTimeout: 10000, socketTimeout: 15000
});
const notices = await notifications({ db, users, products, mail, env, origin });
const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'" });
  next();
});
const billing = payments({ app, client, orders, products, env, origin, fail, oid, field, signedIn, admin, notices });
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (!['GET', 'HEAD'].includes(req.method) && req.get('origin') !== origin) {
    return res.status(403).json({ error: 'Invalid request origin.' });
  }
  next();
});
app.use(express.json({ limit: '256kb' }));

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}
function field(value, label, max, min = 1) {
  if (typeof value !== 'string' || value.trim().length < min || value.trim().length > max) {
    fail(400, `${label} must contain ${min}–${max} characters.`);
  }
  return value.trim();
}
function oid(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{24}$/i.test(value)) fail(400, 'Invalid record ID.');
  return new ObjectId(value);
}
function emailOf(value) {
  const email = field(value, 'Email', 254).toLowerCase();
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)) fail(400, 'Enter a valid email.');
  return email;
}
const hash = value => createHash('sha256').update(value).digest('hex');
const digest = (email, code) => createHmac('sha256', env.OTP_SECRET).update(`${email}:${code}`).digest('hex');
const publicUser = ({ _id, name, email, role, photoId, address, productUpdates, dateOfBirth }) => ({
  _id, name, email, role, photo: photoId ? `/api/account/photo/${photoId}` : '',
  dateOfBirth: dateOfBirth || '', address: address || null, productUpdates: productUpdates === true
});
const addressFields = [['name', 80], ['phone', 30], ['street', 200], ['city', 80], ['region', 80], ['postal', 20]];
function parseAddress(value, shipping = true) {
  return Object.fromEntries((shipping ? addressFields : addressFields.slice(0, 1))
    .map(([key, max]) => [key, field(value?.[key], key, max)]));
}
function otpPurpose(value) {
  if (!['register', 'reset'].includes(value)) fail(400, 'Choose registration or password reset.');
  return value;
}
const cookie = { httpOnly: true, sameSite: 'lax', secure: origin.startsWith('https:'), path: '/' };
const tokenFrom = req => req.headers.cookie?.match(/(?:^|;\s*)store_session=([a-f0-9]{64})(?:;|$)/)?.[1];
async function currentUser(req) {
  const token = tokenFrom(req);
  if (!token) return null;
  const session = await sessions.findOne({ _id: hash(token), expires: { $gt: new Date() } });
  if (!session) return null;
  const user = await users.findOne({ _id: session.userId });
  return user && (user.passwordRevision || 0) === (session.passwordRevision || 0) ? user : null;
}
async function signedIn(req, res, next) {
  req.account = await currentUser(req);
  if (!req.account) fail(401, 'Sign in to continue.');
  next();
}
function admin(req, res, next) {
  if (req.account.role !== 'admin') fail(403, 'Admin access required.');
  next();
}
async function rate(key, maximum, minutes) {
  const window = minutes * 60000;
  const slot = Math.floor(Date.now() / window);
  const result = await limits.findOneAndUpdate(
    { _id: `${key}:${slot}` },
    { $inc: { count: 1 }, $setOnInsert: { expires: new Date((slot + 1) * window) } },
    { upsert: true, returnDocument: 'after' }
  );
  if (result.count > maximum) fail(429, 'Too many attempts. Please try again later.');
}

app.post('/api/auth/send', async (req, res) => {
  const email = emailOf(req.body?.email);
  const purpose = otpPurpose(req.body?.purpose);
  const name = purpose === 'register' ? field(req.body?.name, 'Name', 80) : '';
  const challengeId = `${purpose}:${email}`;
  await rate(`send-ip:${req.ip}`, 20, 15);
  await rate(`send-email:${email}`, 4, 15);
  if (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASS || !env.MAIL_FROM) {
    fail(503, 'Email delivery is not configured.');
  }
  const exists = await users.findOne({ email }, { projection: { _id: 1 } });
  if ((purpose === 'register' && exists) || (purpose === 'reset' && !exists)) return res.json({ sent: true });
  const code = String(randomInt(0, 1000000)).padStart(6, '0');
  const codeHash = digest(challengeId, code);
  const now = new Date();
  try {
    await challenges.updateOne(
      { _id: challengeId, $or: [{ nextSend: { $lte: now } }, { nextSend: { $exists: false } }] },
      { $set: { codeHash, name, attempts: 0, nextSend: new Date(+now + 60000), expires: new Date(+now + 600000) } },
      { upsert: true }
    );
  } catch (error) {
    if (error.code === 11000) fail(429, 'Wait a minute before requesting another code.');
    throw error;
  }
  try {
    await mail.sendMail({
      from: env.MAIL_FROM, to: { address: email, name: '' }, subject: purpose === 'reset' ? 'Your Studio Store password reset code' : 'Your Studio Store verification code',
      text: `Your code is ${code}. It expires in 10 minutes. If you did not request it, you can ignore this email.`
    });
  } catch {
    await challenges.deleteOne({ _id: challengeId, codeHash });
    fail(502, 'The email could not be sent. Please try again later.');
  }
  res.json({ sent: true });
});
app.post('/api/auth/verify', async (req, res) => {
  const email = emailOf(req.body?.email);
  const purpose = otpPurpose(req.body?.purpose);
  const challengeId = `${purpose}:${email}`;
  const password = checkPassword(req.body?.password, fail);
  const code = field(req.body?.code, 'Code', 6, 6);
  if (!/^\d{6}$/.test(code)) fail(400, 'Enter the six-digit code.');
  await rate(`verify-ip:${req.ip}`, 50, 15);
  await rate(`verify-email:${email}`, 15, 15);
  const active = { _id: challengeId, expires: { $gt: new Date() }, attempts: { $lt: 5 } };
  const match = { ...active, codeHash: digest(challengeId, code) };
  const verified = await challenges.findOne(match);
  if (!verified) {
    await challenges.updateOne(active, { $inc: { attempts: 1 } });
    fail(400, 'Code is invalid, expired, or has reached the attempt limit.');
  }
  const passwordHash = await createPassword(password);
  if (!(await challenges.findOneAndDelete(match))) fail(400, 'Code is invalid or already used.');
  if (purpose === 'reset') {
    await users.updateOne({ email }, { $set: { passwordHash }, $inc: { passwordRevision: 1 } });
    return res.clearCookie('store_session', cookie).json({ reset: true });
  }
  const user = { email, passwordHash, name: verified.name, role: 'customer', createdAt: new Date() };
  await users.insertOne(user);
  await issueSession(req, res, user);
});
app.post('/api/auth/login', async (req, res) => {
  const email = emailOf(req.body?.email);
  const password = checkPassword(req.body?.password, fail);
  await rate(`login-ip:${req.ip}`, 30, 15);
  await rate(`login-email:${email}`, 8, 15);
  const user = await users.findOne({ email });
  if (!(await verifyPassword(password, user?.passwordHash))) {
    fail(401, 'Email or password is incorrect. Use Forgot password to set a password for an existing account.');
  }
  await issueSession(req, res, user);
});
async function issueSession(req, res, user) {
  const token = randomBytes(32).toString('hex');
  const maxAge = 7 * 86400000;
  const previous = tokenFrom(req);
  if (previous) await sessions.deleteOne({ _id: hash(previous) });
  await sessions.insertOne({ _id: hash(token), userId: user._id, passwordRevision: user.passwordRevision || 0, expires: new Date(Date.now() + maxAge) });
  res.cookie('store_session', token, { ...cookie, maxAge }).json(publicUser(user));
}
app.get('/api/auth/me', async (req, res) => {
  const user = await currentUser(req);
  res.json(user ? publicUser(user) : null);
});
app.post('/api/auth/logout', async (req, res) => {
  const token = tokenFrom(req);
  if (token) await sessions.deleteOne({ _id: hash(token) });
  res.clearCookie('store_session', cookie).json({ ok: true });
});
app.post('/api/account/password', signedIn, async (req, res) => {
  const current = checkPassword(req.body?.currentPassword, fail);
  const nextPassword = checkPassword(req.body?.newPassword, fail);
  if (current === nextPassword) fail(400, 'Choose a different new password.');
  await rate(`password-change:${req.account._id}`, 5, 15);
  if (!(await verifyPassword(current, req.account.passwordHash))) fail(403, 'Current password is incorrect.');
  const passwordHash = await createPassword(nextPassword);
  const user = await users.findOneAndUpdate({ _id: req.account._id, passwordHash: req.account.passwordHash },
    { $set: { passwordHash }, $inc: { passwordRevision: 1 } }, { returnDocument: 'after' });
  if (!user) fail(409, 'Your password already changed. Sign in again.');
  await issueSession(req, res, user);
});

app.patch('/api/account', signedIn, async (req, res) => {
  const name = field(req.body?.name, 'Name', 80);
  const set = { name };
  if ('dateOfBirth' in req.body) {
    const value = req.body.dateOfBirth;
    if (value === '') set.dateOfBirth = null;
    else {
      const stamp = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(value + 'T00:00:00Z') : null;
      if (!stamp || !Number.isFinite(+stamp) || stamp.toISOString().slice(0, 10) !== value ||
        value < '1900-01-01' || value > new Date().toISOString().slice(0, 10)) fail(400, 'Enter a valid date of birth.');
      set.dateOfBirth = value;
    }
  }
  if ('address' in req.body) set.address = req.body.address === null ? null : parseAddress(req.body.address);
  if (typeof req.body.productUpdates === 'boolean') {
    set.productUpdates = req.body.productUpdates;
    if (set.productUpdates && (!req.account.productUpdates || !req.account.productUpdatesSince)) set.productUpdatesSince = new Date();
  }
  if (req.body.removePhoto === true) set.photoId = null;
  const user = await users.findOneAndUpdate({ _id: req.account._id }, { $set: set }, { returnDocument: 'after' });
  if (req.body.removePhoto === true && req.account.photoId) await media.deleteOne({ _id: req.account.photoId, owner: user._id });
  res.json(publicUser(user));
});

const visiblePosts = () => ({ status: { $in: ['published', 'scheduled'] }, publishAt: { $lte: new Date() } });
app.get('/api/products', async (req, res) => {
  res.json(await products.find({ active: true }).sort({ featured: -1, createdAt: -1 }).toArray());
});
app.get('/api/products/:slug', async (req, res) => {
  const product = await products.findOne({ slug: req.params.slug, active: true });
  if (!product) fail(404, 'Product not found.');
  res.json(product);
});
app.get('/api/posts', async (req, res) => {
  res.json(await posts.find(visiblePosts(), { projection: { body: 0 } }).sort({ publishAt: -1 }).toArray());
});
app.get('/api/posts/:slug', async (req, res) => {
  const post = await posts.findOne({ ...visiblePosts(), slug: req.params.slug });
  if (!post) fail(404, 'Post not found.');
  const relatedProducts = await products.find({ _id: { $in: post.relatedProductIds || [] }, active: true }).toArray();
  res.json({ ...post, relatedProducts });
});

app.get('/api/orders', signedIn, async (req, res) => {
  res.json(await orders.find({ userId: req.account._id }).sort({ createdAt: -1 }).toArray());
});
app.post('/api/orders', signedIn, async (req, res) => {
  billing.configured();
  const input = req.body || {};
  const requestId = field(input.requestId, 'Checkout reference', 80);
  if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > 30) fail(400, 'Choose 1–30 products.');
  const seen = new Set();
  const items = input.items.map(item => {
    const productId = oid(item?.productId);
    const variantId = item.variantId == null ? null : field(item.variantId, 'Variant ID', 36, 36);
    const key = `${productId}:${variantId || ''}`;
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 25 || seen.has(key)) {
      fail(400, 'Invalid cart quantities or duplicate products.');
    }
    seen.add(key);
    return { productId, variantId, quantity: item.quantity };
  });
  const key = { userId: req.account._id, requestId };
  let result;
  try {
    result = await client.withSession(session => session.withTransaction(async () => {
      const existing = await orders.findOne(key, { session });
      if (existing) return existing;
      const lines = [];
      for (const item of items) {
        const match = { _id: item.productId, active: true };
        const product = await products.findOne(match, { session });
        const variant = product?.variants?.find(row => row.id === item.variantId);
        const selection = product?.variants?.length ? variant : item.variantId ? null : product;
        if (!selection || (selection.trackStock !== false && selection.stock < item.quantity)) {
          fail(409, 'A product option is unavailable or has insufficient stock.');
        }
        const tracked = selection.trackStock !== false;
        // Write the product inside the transaction even for untracked stock so catalog edits cannot race checkout.
        const inc = { inventoryRevision: 1 };
        if (tracked) {
          if (variant) {
            match['variants.id'] = variant.id;
            inc['variants.$.stock'] = -item.quantity;
          }
          inc.stock = -item.quantity;
        }
        await products.updateOne(match, { $inc: inc }, { session });
        const option = variant ? [variant.color, variant.size, variant.model].filter(Boolean).join(' / ') : '';
        lines.push({ ...item, tracked, sku: selection.sku || '', requiresShipping: product.requiresShipping !== false,
          weightGrams: product.weightGrams ?? null, purchaseNote: product.purchaseNote || '', title: option ? `${product.title} — ${option}` : product.title, price: selection.price });
      }
      const requiresShipping = lines.some(line => line.requiresShipping);
      const address = parseAddress(input.address ?? req.account.address, requiresShipping);
      const order = { ...key, email: req.account.email, address, requiresShipping, lines,
        total: lines.reduce((sum, line) => sum + line.price * line.quantity, 0),
        payment: 'Stripe', status: 'awaiting_payment', paymentStatus: 'unpaid', createdAt: new Date(),
        checkoutExpiresAt: new Date(Date.now() + 45 * 60000) };
      await orders.insertOne(order, { session });
      return order;
    }));
  } catch (error) {
    if (error.code !== 11000) throw error;
    result = await orders.findOne(key);
    if (!result) throw error;
  }
  res.status(201).json(await billing.checkoutLink(result));
});
billing.registerOrderRoutes();

app.get('/media/:id', async (req, res) => {
  const image = await media.findOne({ _id: oid(req.params.id), owner: { $exists: false } });
  if (!image) return res.sendStatus(404);
  res.set('Cache-Control', 'public, max-age=31536000, immutable').type(image.mime).send(Buffer.from(image.bytes.value()));
});
app.use('/api/admin', signedIn, admin);
const imageBody = () => express.raw({ type: ['image/png', 'image/jpeg', 'image/webp'], limit: '3mb' });
function imageInput(req) {
  const bytes = req.body;
  const mime = req.get('content-type');
  const valid = Buffer.isBuffer(bytes) && (
    (mime === 'image/png' && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') ||
    (mime === 'image/jpeg' && bytes.subarray(0, 3).toString('hex') === 'ffd8ff') ||
    (mime === 'image/webp' && bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP')
  );
  if (!valid) fail(400, 'Upload a PNG, JPEG or WebP image up to 3 MB.');
  return { mime, bytes };
}
app.get('/api/account/photo/:id', signedIn, async (req, res) => {
  const image = await media.findOne({ _id: oid(req.params.id), owner: req.account._id });
  if (!image) return res.sendStatus(404);
  res.type(image.mime).send(Buffer.from(image.bytes.value()));
});
app.post('/api/account/photo', signedIn, imageBody(), async (req, res) => {
  const { insertedId } = await media.insertOne({ ...imageInput(req), owner: req.account._id });
  const previous = await users.findOneAndUpdate({ _id: req.account._id }, { $set: { photoId: insertedId } });
  if (previous?.photoId) await media.deleteOne({ _id: previous.photoId, owner: req.account._id });
  res.json(publicUser({ ...previous, photoId: insertedId }));
});
app.post('/api/admin/media', imageBody(), async (req, res) => {
  const { mime, bytes } = imageInput(req);
  const { insertedId } = await media.insertOne({ mime, bytes });
  res.status(201).json({ image: `/media/${insertedId}` });
});
const entry = catalogFields({ field, fail, oid });
for (const [type, collection] of Object.entries({ products, posts })) {
  const route = `/api/admin/${type}`;
  app.get(route, async (req, res) => res.json(await collection.find().sort({ createdAt: -1 }).toArray()));
  app.post(route, async (req, res) => {
    const doc = { ...entry(req.body || {}, type), createdAt: new Date() };
    await client.withSession(session => session.withTransaction(async () => {
      await collection.insertOne(doc, { session });
      if (type === 'products' && doc.active) await notices.product(doc, session);
    }));
    res.status(201).json(doc);
  });
  app.put(`${route}/:id`, async (req, res) => {
    const input = req.body || {};
    const match = { _id: oid(req.params.id) };
    const previous = await collection.findOne(match);
    if (!previous) fail(404, 'Item not found.');
    const update = { $set: entry(input, type, previous) };
    if (type === 'products') {
      if (!Number.isSafeInteger(input.originalRevision) || input.originalRevision < 0) fail(400, 'Original inventory revision is required.');
      if (input.originalRevision === 0) match.$or = [{ inventoryRevision: { $exists: false } }, { inventoryRevision: 0 }];
      else match.inventoryRevision = input.originalRevision;
      update.$inc = { inventoryRevision: 1 };
    }
    const doc = await client.withSession(session => session.withTransaction(async () => {
      const saved = await collection.findOneAndUpdate(match, update, { returnDocument: 'after', session });
      if (type === 'products' && saved?.active && !previous.active) await notices.product(saved, session);
      return saved;
    }));
    if (!doc) fail(409, 'This item was removed or its stock changed. Reload before saving.');
    res.json(doc);
  });
  app.delete(`${route}/:id`, async (req, res) => {
    const result = await collection.deleteOne({ _id: oid(req.params.id) });
    if (!result.deletedCount) fail(404, 'Item not found.');
    res.json({ ok: true });
  });
}
app.get('/api/admin/orders', async (req, res) => res.json(await orders.find().sort({ createdAt: -1 }).toArray()));
app.get('/api/admin/customers', async (req, res) => res.json(await users.find({}, { projection: { name: 1, email: 1, role: 1, createdAt: 1 } }).sort({ createdAt: -1 }).toArray()));
billing.registerAdminRoutes();
registerAnalytics(app, { orders, products, posts, users });

app.use('/api', (req, res) => res.status(404).json({ error: 'Route not found.' }));
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
app.use(express.static(dist));
const escapeMeta = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);
for (const [path, collection, filter] of [
  ['/shop/:slug', products, () => ({ active: true })],
  ['/blog/:slug', posts, visiblePosts]
]) {
  app.get(path, async (req, res) => {
    const item = await collection.findOne({ slug: req.params.slug, ...filter() },
      { projection: { title: 1, seoTitle: 1, seoDescription: 1, description: 1, excerpt: 1 } });
    if (!item) return res.status(404).sendFile('index.html', { root: dist });
    const title = escapeMeta(item.seoTitle || item.title);
    const description = escapeMeta((item.seoDescription || item.excerpt || item.description || '').slice(0, 160));
    const template = await readFile(new URL('../dist/index.html', import.meta.url), 'utf8');
    res.type('html').send(template.replace(/<title>.*?<\/title>/, () => `<title>${title}</title>`)
      .replace(/<meta name="description"[^>]*>/, () => `<meta name="description" content="${description}" />`));
  });
}
app.get('/{*path}', (req, res) => res.sendFile('index.html', { root: dist }));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.code === 11000) return res.status(409).json({ error: 'A record with this identifier already exists.' });
  const status = error.status || 500;
  if (status >= 500 && !error.status) console.error(error);
  res.status(status).json({ error: status === 500 ? 'Something went wrong on the server.' : error.message });
});
const server = app.listen(port, () => console.log(`Studio Store listening at ${origin}`));
let reconciling = false;
const paymentsTimer = setInterval(async () => {
  if (reconciling) return;
  reconciling = true;
  try { await billing.reconcile(); }
  catch (error) { console.error('Payment reconciliation failed', error.name); }
  finally { reconciling = false; }
}, billing.reconcileEveryMs);
paymentsTimer.unref();
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => { clearInterval(paymentsTimer); notices.stop(); server.close(() => client.close()); });
}
