const day = 86400000;
const subscriptionFilter = { productUpdates: true };

export async function notifications({ db, users, products, mail, env, origin }) {
  const queue = db.collection('email_outbox');
  await queue.createIndex({ state: 1, nextAt: 1, leaseUntil: 1 });
  const enabled = Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS && env.MAIL_FROM);
  const accountUrl = origin + '/account';
  async function enqueue(id, job, session) {
    await queue.updateOne({ _id: id }, { $setOnInsert: {
      ...job, state: 'pending', attempts: 0, nextAt: new Date()
    } }, { upsert: true, session });
  }
  function product(item, session) {
    return enqueue(`launch:${item._id}`, { kind: 'launch', productId: item._id, launchedAt: new Date() }, session);
  }
  function order(item, event, session, revision = '') {
    if (!item?.email) return;
    const label = event.replaceAll('_', ' ');
    const number = String(item._id).slice(-8).toUpperCase();
    const summary = event === 'order_confirmed'
      ? '\n\n' + item.lines.map(line => `${line.quantity} × ${line.title}${line.purchaseNote ? '\n' + line.purchaseNote : ''}`).join('\n')
      : item.shippingTracking ? `\nTracking: ${item.shippingTracking}` : '';
    return enqueue(`order:${item._id}:${event}${revision ? ':' + revision : ''}`, {
      kind: 'mail', email: item.email, subject: `Studio Store · Order #${number} · ${label}`,
      body: `Order #${number}: ${label}.${summary}\n\nView order details: ${accountUrl}`
    }, session);
  }
  async function processJob(job) {
    if (job.kind === 'launch') {
      const item = await products.findOne({ _id: job.productId, active: true });
      if (!item) return;
      const filter = { ...subscriptionFilter, productUpdatesSince: { $lte: job.launchedAt }, ...(job.cursor && { _id: { $gt: job.cursor } }) };
      const audience = await users.find(filter, { projection: { email: 1 } }).sort({ _id: 1 }).limit(50).toArray();
      for (const user of audience) {
        await enqueue(`product:${item._id}:${user._id}`, {
          kind: 'mail', email: user.email, subscriber: user._id, productId: item._id,
          subject: `New at Studio Store: ${item.title}`,
          body: `${item.title} is now in the shop.\n\nView product: ${origin}/shop/${item.slug}\n\nManage product email preferences: ${accountUrl}`
        });
      }
      if (audience.length === 50) return { state: 'pending', cursor: audience.at(-1)._id, nextAt: new Date(), attempts: 0 };
      return;
    }
    if (job.subscriber) {
      const [recipient, item] = await Promise.all([
        users.findOne({ _id: job.subscriber, ...subscriptionFilter }),
        products.findOne({ _id: job.productId, active: true })
      ]);
      if (!recipient || !item) return;
    }
    const sent = await mail.sendMail({ from: env.MAIL_FROM, to: { address: job.email, name: '' }, subject: job.subject, text: job.body });
    if (!sent.accepted?.length) throw new Error('Recipient not accepted.');
  }
  let running = false;
  async function drain() {
    if (running || !enabled) return;
    running = true;
    try {
      for (let step = 0; step < 25; step++) {
        const now = new Date();
        const leaseUntil = new Date(+now + 120000);
        const job = await queue.findOneAndUpdate({
          state: 'pending', nextAt: { $lte: now },
          $or: [{ leaseUntil: { $exists: false } }, { leaseUntil: { $lte: now } }]
        }, { $set: { leaseUntil } }, { sort: { nextAt: 1 }, returnDocument: 'after' });
        if (!job) break;
        const match = { _id: job._id, leaseUntil };
        try {
          const state = await processJob(job) || { state: 'done', sentAt: new Date() };
          await queue.updateOne(match, { $set: state, $unset: { leaseUntil: '' } });
        } catch (error) {
          const attempts = job.attempts + 1;
          const nextAt = new Date(Date.now() + Math.min(day, 30000 * 2 ** attempts));
          await queue.updateOne(match, { $set: { attempts, nextAt, state: attempts >= 12 ? 'failed' : 'pending' }, $unset: { leaseUntil: '' } });
          console.error('Store email attempt failed', error.code || error.name);
        }
      }
    } catch (error) {
      console.error('Store email queue failed', error.name);
    } finally { running = false; }
  }
  const timer = setInterval(drain, 4000);
  timer.unref();
  return { order, product, stop: () => clearInterval(timer) };
}
