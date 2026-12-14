import Stripe from 'stripe';
import express from 'express';

const checkoutEvents = new Set(['checkout.session.completed', 'checkout.session.expired']);
const refundEvents = new Set(['refund.created', 'refund.updated', 'refund.failed']);
const fulfilment = {
  placed: ['processing', 'on_hold', 'cancelled'],
  processing: ['shipped', 'on_hold', 'cancelled'],
  on_hold: ['resume', 'cancelled'],
  shipped: ['delivered']
};

export function payments({ app, client, orders, products, env, origin, fail, oid, field, signedIn, admin, notices }) {
  const webhookSecret = env.STRIPE_WEBHOOK_SECRET?.trim();
  const stripe = env.STRIPE_SECRET_KEY ? new Stripe(env.STRIPE_SECRET_KEY, {
    maxNetworkRetries: 2, timeout: 15000,
    ...(process.env.NODE_ENV === 'test' && env.STRIPE_TEST_HOST ? { host: env.STRIPE_TEST_HOST, port: Number(env.STRIPE_TEST_PORT), protocol: 'http' } : {})
  }) : null;
  const configured = () => {
    if (!stripe) fail(503, 'Stripe checkout is not configured.');
  };
  const windowDays = Number(env.RETURN_WINDOW_DAYS || 14);
  if (!Number.isInteger(windowDays) || windowDays < 1 || windowDays > 365) throw new Error('RETURN_WINDOW_DAYS must be between 1 and 365.');
  const transaction = task => client.withSession(session => session.withTransaction(() => task(session)));
  const owner = req => ({ _id: oid(req.params.id), userId: req.account._id });

  async function restock(order, session) {
    for (const line of order.lines) {
      if (line.tracked === false) continue;
      const match = { _id: line.productId };
      const inc = { stock: line.quantity, inventoryRevision: 1 };
      if (line.variantId) {
        match.variants = { $elemMatch: { id: line.variantId, trackStock: { $ne: false } } };
        inc['variants.$.stock'] = line.quantity;
      } else {
        match.trackStock = { $ne: false };
        match['variants.0'] = { $exists: false };
      }
      await products.updateOne(match, { $inc: inc }, { session });
    }
  }

  async function applyCheckout(checkout) {
    const id = oid(checkout.metadata.orderId);
    await transaction(async session => {
      const order = await orders.findOne({ _id: id, payment: 'Stripe' }, { session });
      if (!order || order.status !== 'awaiting_payment') return;
      if (order.checkoutSessionId && order.checkoutSessionId !== checkout.id) return;
      if (checkout.payment_status === 'paid' && checkout.status === 'complete') {
        if (checkout.amount_total !== order.total || checkout.currency !== 'inr' || typeof checkout.payment_intent !== 'string') {
          fail(409, 'Stripe payment does not match the order.');
        }
        await orders.updateOne({ _id: id }, { $set: {
          status: 'placed', paymentStatus: 'paid', checkoutSessionId: checkout.id,
          paymentIntentId: checkout.payment_intent, paidAt: new Date()
        } }, { session });
        await notices.order(order, 'order_confirmed', session);
      } else if (checkout.status === 'expired') {
        await restock(order, session);
        await orders.updateOne({ _id: id }, { $set: {
          status: 'expired', paymentStatus: 'unpaid', checkoutSessionId: checkout.id
        } }, { session });
        await notices.order(order, 'checkout_expired', session);
      }
    });
  }

  async function checkoutLink(order) {
    configured();
    if (order.status !== 'awaiting_payment') return { order };
    if (!order.checkoutSessionId && Date.now() >= +order.checkoutExpiresAt - 31 * 60000) {
      if (Date.now() >= +order.checkoutExpiresAt) await releaseUnlinked(order);
      return { order: await orders.findOne({ _id: order._id }) };
    }
    const checkout = await openCheckout(order);
    const linked = await orders.updateOne({ _id: order._id, status: 'awaiting_payment',
      $or: [{ checkoutSessionId: { $exists: false } }, { checkoutSessionId: checkout.id }]
    }, { $set: { checkoutSessionId: checkout.id } });
    if (!linked.matchedCount || checkout.status !== 'open') {
      await applyCheckout(checkout);
      return { order: await orders.findOne({ _id: order._id }) };
    }
    return { order, url: checkout.url };
  }

  async function openCheckout(order) {
    try {
      return order.checkoutSessionId
      ? await stripe.checkout.sessions.retrieve(order.checkoutSessionId)
      : await stripe.checkout.sessions.create({
        mode: 'payment', allowed_payment_method_types: ['card'], customer_email: order.email,
        client_reference_id: String(order._id), metadata: { orderId: String(order._id) },
        expires_at: Math.floor(+order.checkoutExpiresAt / 1000),
        success_url: origin + '/account?checkout=success',
        cancel_url: origin + '/account?checkout=cancel',
        line_items: order.lines.map(line => ({ quantity: line.quantity,
          price_data: { currency: 'inr', unit_amount: line.price, product_data: { name: line.title } }
        }))
      }, { idempotencyKey: `checkout-${order._id}` });

    } catch (error) {
      console.error('Stripe checkout error', {
        message: String(error.message || '').replace(
          /\b(?:sk|rk|pk)_(?:test|live)_[\w-]+\b/g,
          '[redacted]'
        ),
        code: error.code,
        param: error.param,
        requestId: error.requestId
      });
      fail(502, 'Stripe checkout could not be opened. Retry here or manage the order from your account.');
    }
  }

  async function releaseUnlinked(order) {
    await transaction(async session => {
      const match = { _id: order._id, status: 'awaiting_payment', checkoutSessionId: { $exists: false },
        checkoutExpiresAt: { $lte: new Date() } };
      const expired = await orders.findOneAndUpdate(match, { $set: { status: 'expired', paymentStatus: 'unpaid' } }, { session });
      if (expired) { await restock(expired, session); await notices.order(expired, 'checkout_expired', session); }
    });
  }

  async function refresh(order) {
    if (!stripe) return;
    if (order.status === 'awaiting_payment') {
      if (order.checkoutSessionId) await applyCheckout(await stripe.checkout.sessions.retrieve(order.checkoutSessionId));
      else if (Date.now() >= +order.checkoutExpiresAt) await releaseUnlinked(order);
    }
    if (order.refundId && ['pending', 'requires_action'].includes(order.refundStatus)) {
      await applyRefund(await stripe.refunds.retrieve(order.refundId));
    }
  }

  async function applyRefund(refund) {
    const metadata = refund.metadata || {};
    if (!metadata.orderId || !metadata.refundAttempt) return;
    const selector = {
      _id: oid(metadata.orderId), paymentIntentId: refund.payment_intent,
      refundAttempt: Number(metadata.refundAttempt), total: refund.amount,
      refundStatus: { $nin: ['succeeded', 'failed', 'canceled'] }
    };
    const state = refund.status;
    if (!['pending', 'requires_action', 'failed', 'canceled', 'succeeded'].includes(state)) return;
    await transaction(async session => {
      const changed = await orders.findOneAndUpdate(selector, { $set: { refundId: refund.id, refundStatus: state,
        ...(state === 'succeeded' ? { paymentStatus: 'refunded', refundedAt: new Date() } : {})
      } }, { session, returnDocument: 'after' });
      if (changed) await notices.order(changed, `refund_${state}`, session, changed.refundAttempt);
    });
  }

  async function issueRefund(order) {
    configured();
    const key = `refund-${order._id}-${order.refundAttempt}`;
    // A recorded attempt can be retried without creating another refund.
    if (Date.now() - +order.refundRequestedAt >= 23 * 3600000) {
      const candidates = stripe.refunds.list({ payment_intent: order.paymentIntentId, limit: 100 });
      for await (const candidate of candidates) {
        if (candidate.metadata?.orderId === String(order._id) && candidate.metadata?.refundAttempt === String(order.refundAttempt)) {
          await applyRefund(candidate);
          return;
        }
      }
      fail(409, 'Verify this refund attempt in Stripe before taking further action.');
    }
    try {
      const refund = await stripe.refunds.create({
        payment_intent: order.paymentIntentId, amount: order.total,
        metadata: { orderId: String(order._id), refundAttempt: String(order.refundAttempt) }
      }, { idempotencyKey: key });
      await applyRefund(refund);
    } catch (error) {
      console.error('Stripe refund request failed', error.type || error.name, error.code || '');
      fail(502, 'The refund request was recorded. Use Retry refund to reconcile or retry it.');
    }
  }

  app.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
    if (!stripe || !webhookSecret) return res.sendStatus(404);
    let event;
    try {
      event = stripe.webhooks.constructEvent(req.body, req.get('stripe-signature'), webhookSecret);
    } catch {
      return res.status(400).json({ error: 'Invalid Stripe webhook signature.' });
    }
    const object = event.data.object;
    if (checkoutEvents.has(event.type) && object.metadata?.orderId) {
      await applyCheckout(object);
    } else if (refundEvents.has(event.type) && object.metadata?.orderId) {
      await applyRefund(await stripe.refunds.retrieve(object.id));
    }
    res.json({ received: true });
  });

  function registerOrderRoutes() {
    app.post('/api/orders/:id/pay', signedIn, async (req, res) => {
      const order = await orders.findOne(owner(req));
      if (!order || order.payment !== 'Stripe') fail(404, 'Stripe order not found.');
      res.json(await checkoutLink(order));
    });
    app.post('/api/orders/:id/refresh-payment', signedIn, async (req, res) => {
      const query = owner(req);
      const order = await orders.findOne(query);
      if (!order) fail(404, 'Order not found.');
      await refresh(order);
      res.json(await orders.findOne(query));
    });
    app.post('/api/orders/:id/cancel', signedIn, async (req, res) => {
      const query = owner(req);
      const order = await orders.findOne(query);
      if (!order) fail(404, 'Order not found.');
      if (order.status === 'awaiting_payment' && !order.checkoutSessionId) {
        const cancelled = await transaction(async session => {
          const changed = await orders.findOneAndUpdate({ ...query, status: 'awaiting_payment', checkoutSessionId: { $exists: false } },
            { $set: { status: 'cancelled' } }, { session, returnDocument: 'after' });
          if (changed) { await restock(changed, session); await notices.order(changed, 'order_cancelled', session); }
          return changed;
        });
        if (cancelled) return res.json(cancelled);
      }
      const current = await orders.findOne(query);
      if (current.status === 'awaiting_payment' && current.checkoutSessionId) {
        configured();
        let checkout = await stripe.checkout.sessions.retrieve(current.checkoutSessionId);
        if (checkout.status === 'open') {
          try { checkout = await stripe.checkout.sessions.expire(checkout.id); }
          catch (error) {
            checkout = await stripe.checkout.sessions.retrieve(checkout.id);
            if (checkout.status === 'open') throw error;
          }
        }
        await applyCheckout(checkout);
        if (checkout.status === 'expired') return res.json(await orders.findOne(query));
      }
      const changed = await transaction(async session => {
        const updated = await orders.findOneAndUpdate({ ...query, status: { $in: ['placed', 'processing', 'on_hold'] } },
          { $set: { cancellationRequestedAt: new Date() } }, { session, returnDocument: 'after' });
        if (updated) await notices.order(updated, 'cancellation_requested', session);
        return updated;
      });
      if (!changed) fail(409, 'Cancellation is unavailable for this order.');
      res.json(changed);
    });
    app.post('/api/orders/:id/return', signedIn, async (req, res) => {
      const reason = field(req.body?.reason, 'Return reason', 500);
      const result = await transaction(async session => {
        const updated = await orders.findOneAndUpdate({
          ...owner(req), payment: 'Stripe', status: 'delivered', paymentStatus: 'paid', requiresShipping: { $ne: false },
          deliveredAt: { $gte: new Date(Date.now() - windowDays * 86400000) }, returnStatus: { $exists: false }
        }, { $set: { returnStatus: 'requested', returnReason: reason, returnRequestedAt: new Date() } },
        { session, returnDocument: 'after' });
        if (updated) await notices.order(updated, 'return_requested', session);
        return updated;
      });
      if (!result) fail(409, 'The return window has closed or a return is already recorded.');
      res.json(result);
    });
    app.post('/api/orders/:id/return-tracking', signedIn, async (req, res) => {
      const tracking = field(req.body?.tracking, 'Return tracking', 160);
      const order = await transaction(async session => {
        const updated = await orders.findOneAndUpdate({ ...owner(req), returnStatus: 'approved' },
          { $set: { returnTracking: tracking }, $inc: { notificationSequence: 1 } }, { session, returnDocument: 'after' });
        if (updated) await notices.order(updated, 'return_tracking_updated', session, updated.notificationSequence);
        return updated;
      });
      if (!order) fail(409, 'Return tracking is unavailable for this order.');
      res.json(order);
    });
    app.get('/api/store-config', (req, res) => res.json({ returnWindowDays: windowDays }));
  }

  function registerAdminRoutes() {
    app.patch('/api/admin/orders/:id', signedIn, admin, async (req, res) => {
      const id = oid(req.params.id);
      const action = req.body?.status;
      const result = await transaction(async session => {
        const order = await orders.findOne({ _id: id }, { session });
        if (!order) fail(404, 'Order not found.');
        const set = {};
        const unset = {};
        let sendRefund = false;
        if (fulfilment[order.status]?.includes(action) || (order.requiresShipping === false && order.status === 'processing' && action === 'delivered')) {
          if (order.cancellationRequestedAt && !['on_hold', 'cancelled'].includes(action)) {
            fail(409, 'Resolve the cancellation request before continuing fulfilment.');
          }
          if (action === 'shipped' && order.requiresShipping !== false) set.shippingTracking = field(req.body?.tracking, 'Shipment tracking', 160);
          if (action === 'cancelled') {
            await restock(order, session);
            sendRefund = order.payment === 'Stripe' && order.paymentStatus === 'paid';
          }
          if (action === 'on_hold') set.heldFrom = order.status;
          if (action === 'resume') unset.heldFrom = '';
          set.status = action === 'resume' ? order.heldFrom || 'placed' : action;
          if (action === 'delivered') set.deliveredAt = new Date();
          if (action === 'cancelled') unset.cancellationRequestedAt = '';
        } else if (action === 'decline_cancel' && order.cancellationRequestedAt) {
          unset.cancellationRequestedAt = '';
        } else if (['approve_return', 'reject_return'].includes(action) && order.returnStatus === 'requested') {
          set.returnStatus = action === 'approve_return' ? 'approved' : 'rejected';
          if (action === 'approve_return') set.returnInstructions = field(req.body?.instructions, 'Return instructions', 1000);
          else set.returnRejection = field(req.body?.reason, 'Return rejection reason', 500);
        } else if (action === 'receive_return' && order.returnStatus === 'approved') {
          set.returnStatus = 'received';
          set.status = 'returned';
          if (req.body.restock === true) await restock(order, session);
          sendRefund = true;
        } else if (action === 'retry_refund' && ['requesting', 'failed', 'canceled'].includes(order.refundStatus)) {
          sendRefund = true;
        } else {
          fail(409, 'This order action is unavailable.');
        }
        if (sendRefund) {
          configured();
          if (order.refundStatus !== 'requesting') {
            set.refundAttempt = (order.refundAttempt || 0) + 1;
            set.refundStatus = 'requesting';
            set.refundRequestedAt = new Date();
            unset.refundId = '';
          }
        }
        const update = action === 'retry_refund' ? {} : { $inc: { notificationSequence: 1 } };
        if (Object.keys(set).length) update.$set = set;
        if (Object.keys(unset).length) update.$unset = unset;
        const saved = Object.keys(update).length
          ? await orders.findOneAndUpdate({ _id: id }, update, { session, returnDocument: 'after' }) : order;
        if (action !== 'retry_refund') {
          const event = { processing: 'order_processing', on_hold: 'order_on_hold', resume: 'order_resumed',
            shipped: 'order_shipped', delivered: 'order_delivered', cancelled: 'order_cancelled',
            decline_cancel: 'cancellation_declined', approve_return: 'return_approved',
            reject_return: 'return_rejected', receive_return: 'return_received' }[action];
          await notices.order(saved, event, session, saved.notificationSequence);
        }
        return { saved, sendRefund };
      });
      if (result.sendRefund) await issueRefund(result.saved);
      res.json(await orders.findOne({ _id: id }));
    });
  }

  async function reconcile() {
    if (!stripe) return;
    const pending = orders.find({ $or: [
      { status: 'awaiting_payment', checkoutExpiresAt: { $lte: new Date() } },
      ...(!webhookSecret ? [{ status: 'awaiting_payment', checkoutSessionId: { $exists: true } }] : []),
      { refundStatus: { $in: ['pending', 'requires_action'] }, refundId: { $exists: true } }
    ] }).sort({ paymentCheckedAt: 1 }).limit(50);
    for await (const order of pending) {
      try { await refresh(order); }
      catch (error) { console.error('Stripe reconciliation failed', String(order._id), error.code || error.name); }
      finally { await orders.updateOne({ _id: order._id }, { $set: { paymentCheckedAt: new Date() } }); }
    }
  }

  return { configured, checkoutLink, registerOrderRoutes, registerAdminRoutes, reconcile, reconcileEveryMs: webhookSecret ? 60000 : 15000 };
}

