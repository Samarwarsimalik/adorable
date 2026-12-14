import { DateTime } from 'luxon';

const zone = 'Asia/Kolkata';
const trackedRows = product => product.variants?.length ? product.variants.filter(row => row.trackStock !== false)
  : product.trackStock !== false ? [product] : [];

export function registerAnalytics(app, { orders, products, posts, users }) {
  app.get('/api/admin/analytics', async (req, res) => {
    const days = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
    const today = DateTime.now().setZone(zone).startOf('day');
    const start = today.minus({ days: days - 1 });
    const since = start.toJSDate();
    const [activity, inventory, postCount, customerCount] = await Promise.all([
      orders.aggregate([
        { $match: { $or: [{ createdAt: { $gte: since } }, { paidAt: { $gte: since } }, { refundedAt: { $gte: since } }] } },
        { $facet: {
          placed: [
            { $match: { createdAt: { $gte: since } } },
            { $group: { _id: { day: { $dateToString: { date: '$createdAt', format: '%Y-%m-%d', timezone: zone } }, status: '$status' }, count: { $sum: 1 } } }
          ],
          paid: [
            { $match: { paidAt: { $gte: since } } },
            { $group: { _id: { $dateToString: { date: '$paidAt', format: '%Y-%m-%d', timezone: zone } }, value: { $sum: '$total' }, count: { $sum: 1 } } }
          ],
          refunds: [
            { $match: { refundedAt: { $gte: since } } },
            { $group: { _id: { $dateToString: { date: '$refundedAt', format: '%Y-%m-%d', timezone: zone } }, value: { $sum: '$total' } } }
          ]
        } }
      ]).next(),
      products.find({ active: true }, { projection: { title: 1, category: 1, stock: 1, trackStock: 1, variants: 1 } }).toArray(),
      posts.countDocuments({ status: { $in: ['scheduled', 'published'] }, publishAt: { $lte: new Date() } }),
      users.countDocuments({ role: 'customer' })
    ]);
    const series = new Map(Array.from({ length: days }, (_, offset) => {
      const day = start.plus({ days: offset }).toISODate();
      return [day, { day, sales: 0, refunded: 0, orders: 0, paidOrders: 0 }];
    }));
    const statusCounts = new Map();
    for (const { _id, count } of activity?.placed || []) {
      if (series.has(_id.day)) series.get(_id.day).orders += count;
      statusCounts.set(_id.status, (statusCounts.get(_id.status) || 0) + count);
    }
    for (const { _id, value, count } of activity?.paid || []) {
      if (series.has(_id)) Object.assign(series.get(_id), { sales: value, paidOrders: count });
    }
    for (const { _id, value } of activity?.refunds || []) {
      if (series.has(_id)) series.get(_id).refunded = value;
    }
    const stock = { available: 0, low: 0, out: 0, untracked: 0 };
    const attention = [];
    for (const product of inventory) {
      const total = product.variants?.length || 1;
      const rows = trackedRows(product);
      stock.untracked += total - rows.length;
      for (const row of rows) {
        if (row.stock > 5) stock.available++;
        else {
          stock[row.stock ? 'low' : 'out']++;
          attention.push({ title: product.title, option: [row.color, row.size, row.model].filter(Boolean).join(' / '),
            category: product.category, stock: row.stock });
        }
      }
    }
    res.json({ days, series: [...series.values()], statuses: Object.fromEntries(statusCounts), stock,
      attention: attention.sort((a, b) => a.stock - b.stock).slice(0, 8),
      productCount: inventory.length, postCount, customerCount });
  });
}
