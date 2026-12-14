import React, { useEffect, useRef, useState } from 'react';

const formatDay = day => new Date(day + 'T12:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
const inventoryLabels = { available: 'Healthy stock', low: 'Low stock', out: 'Out of stock', untracked: 'Untracked' };
const statusLabels = { awaiting_payment: 'Awaiting payment', placed: 'Placed', processing: 'Processing', on_hold: 'On hold',
  shipped: 'Shipped', delivered: 'Delivered', cancelled: 'Cancelled', expired: 'Expired', returned: 'Returned' };

function ActivityChart({ series, money }) {
  const canvas = useRef(null);
  const [mode, setMode] = useState('sales');
  const [focus, setFocus] = useState(null);
  const compactMoney = value => value >= 10000000 ? `₹${(value / 10000000).toFixed(1)}L` :
    value >= 100000 ? `₹${(value / 100000).toFixed(1)}k` : `₹${Math.round(value / 100)}`;
  useEffect(() => {
    const node = canvas.current;
    if (!node) return;
    function draw() {
      const width = node.clientWidth;
      const height = node.clientHeight;
      if (!width || !height) return;
      const ratio = window.devicePixelRatio || 1;
      const ctx = node.getContext('2d');
      node.width = width * ratio;
      node.height = height * ratio;
      ctx.scale(ratio, ratio);
      const floor = height - 29;
      const left = 49;
      const plotWidth = Math.max(width - left - 14, 10);
      const peak = Math.max(mode === 'sales' ? 100 : 1, ...series.map(row => mode === 'sales' ? Math.max(row.sales, row.refunded) : row.orders));
      const step = Math.ceil(peak / 4);
      const ceiling = 4 * step;
      const cell = plotWidth / series.length;
      const y = value => floor - value / ceiling * (floor - 16);
      ctx.font = '11px system-ui';
      for (let tick = 0; tick <= 4; tick++) {
        const value = tick * step;
        const pos = y(value);
        ctx.beginPath(); ctx.moveTo(left, pos); ctx.lineTo(width - 14, pos); ctx.strokeStyle = '#e3e9e4'; ctx.stroke();
        ctx.fillStyle = '#566760'; ctx.fillText(mode === 'sales' ? compactMoney(value) : String(value), 0, pos + 4);
      }
      series.forEach((row, index) => {
        const x = left + cell * index + cell / 2;
        const vals = mode === 'sales' ? [row.sales, row.refunded] : [row.orders];
        const bar = Math.max(1, Math.min(24, (cell - 2) / vals.length));
        if (focus === index) { ctx.fillStyle = '#e5f0e8'; ctx.fillRect(left + cell * index, 14, cell, floor - 14); }
        vals.forEach((value, barIndex) => {
          ctx.fillStyle = barIndex ? '#b66a3d' : '#367155';
          ctx.fillRect(x + barIndex * bar - vals.length * bar / 2, y(value), bar, floor - y(value));
        });
        if (index === 0 || index === series.length - 1 || (index % Math.ceil(series.length / 5) === 0 && series.length - index > 3)) {
          ctx.textAlign = 'center'; ctx.fillStyle = '#566760'; ctx.fillText(formatDay(row.day), Math.min(width - 20, x), height - 8); ctx.textAlign = 'start';
        }
      });
    }
    const observer = new ResizeObserver(draw);
    observer.observe(node);
    draw();
    return () => observer.disconnect();
  }, [series, mode, focus]);
  const selected = focus == null ? null : series[focus];
  return <section className="panel trend-panel">
    <div className="chart-header"><h2>Sales activity</h2><div className="chart-toggle" aria-label="Chart measure">
      <button type="button" className="outline" aria-pressed={mode === 'sales'} onClick={() => { setMode('sales'); setFocus(null); }}>Revenue</button>
      <button type="button" className="outline" aria-pressed={mode === 'orders'} onClick={() => { setMode('orders'); setFocus(null); }}>Orders</button>
    </div></div>
    <p className="chart-key"><span>{mode === 'sales' ? 'Card payments' : 'Orders created'}</span>{mode === 'sales' && <span>Refunded</span>}</p>
    <canvas ref={canvas} className="activity-chart" role="img" aria-label={mode === 'sales' ? 'Daily payments and refunds chart. Exact figures are available below.' : 'Daily orders chart. Exact figures are available below.'}
      onPointerMove={event => {
        const bounds = event.currentTarget.getBoundingClientRect();
        const index = Math.floor((event.clientX - bounds.left - 49) / (bounds.width - 63) * series.length);
        setFocus(index >= 0 && index < series.length ? index : null);
      }} onPointerLeave={() => setFocus(null)} />
    <p className="chart-focus">{selected ? `${formatDay(selected.day)} · ${mode === 'sales' ? `${money(selected.sales)} paid · ${money(selected.refunded)} refunded` : `${selected.orders} orders`}` : 'Daily totals · India Standard Time'}</p>
    <details className="chart-details"><summary>View daily figures</summary><div className="table-wrap"><table><thead><tr><th>Date</th><th>Orders</th><th>Payments</th><th>Refunds</th></tr></thead>
      <tbody>{series.map(row => <tr key={row.day}><td>{formatDay(row.day)}</td><td>{row.orders}</td><td>{money(row.sales)}</td><td>{money(row.refunded)}</td></tr>)}</tbody></table></div>
    </details>
  </section>;
}

export default function Analytics({ data, money, select }) {
  const totals = data.series.reduce((total, row) => ({
    sales: total.sales + row.sales, refunds: total.refunds + row.refunded, orders: total.orders + row.orders, paid: total.paid + row.paidOrders
  }), { sales: 0, refunds: 0, orders: 0, paid: 0 });
  const stockTotal = Object.values(data.stock).reduce((sum, count) => sum + count, 0);
  return <div className="insights">
    <div className="metrics">
      {[
        [money(totals.sales - totals.refunds), 'Net card sales', 'Payments less refunds', 'orders'],
        [totals.paid, 'Paid orders', `${totals.orders} orders created`, 'orders'],
        [data.productCount, 'Active products', `${data.stock.low + data.stock.out} options need stock`, 'products'],
        [data.customerCount, 'Customers', `${data.postCount} published posts`, 'customers']
      ].map(([value, label, caption, tab]) => <button className="panel metric" key={label} type="button" onClick={() => select(tab)}>
        <span>{label}</span><strong>{value}</strong><small>{caption}</small>
      </button>)}
    </div>
    <div className="insight-grid">
      <ActivityChart series={data.series} money={money} />
      <section className="panel inventory-panel"><h2>Inventory health</h2><p className="muted">Active products and sellable variants</p>
        {Object.entries(data.stock).map(([key, count]) => <div className={`stock-meter stock-${key}`} key={key}>
          <label htmlFor={`stock-${key}`}>{inventoryLabels[key]} <strong>{count}</strong></label>
          <progress id={`stock-${key}`} max={stockTotal || 1} value={count} />
        </div>)}
        <button type="button" className="text" onClick={() => select('products')}>Manage inventory</button>
      </section>
      <section className="panel"><h2>Stock to review</h2>
        {data.attention.length ? <div className="table-wrap"><table><thead><tr><th>Product</th><th>Category</th><th>Stock</th></tr></thead>
          <tbody>{data.attention.map((item, index) => <tr key={index}><td>{item.title}{item.option && <small className="stock-option">{item.option}</small>}</td><td>{item.category}</td><td><span className="pill">{item.stock}</span></td></tr>)}</tbody></table></div>
          : <p className="muted">No low-stock or sold-out options.</p>}
      </section>
      <section className="panel"><h2>Order statuses</h2>
        {Object.keys(data.statuses).length ? Object.entries(data.statuses).sort(([, a], [, b]) => b - a).map(([key, count]) =>
          <div className="stock-meter" key={key}><label htmlFor={`orders-${key}`}>{statusLabels[key] || key} <strong>{count}</strong></label>
            <progress id={`orders-${key}`} max={totals.orders || 1} value={count} /></div>) : <p className="muted">No orders in this date range.</p>}
      </section>
    </div>
  </div>;
}
