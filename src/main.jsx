import React, { lazy, Suspense, createContext, useContext, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, NavLink, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import Markdown from 'react-markdown';
import { ArrowRight, BookOpen, CalendarDays, Camera, LayoutDashboard, LockKeyhole, LogOut, Mail, MapPin,
  Package, Search, ShoppingBag, Store, Truck, UserRound, Users } from 'lucide-react';
import './styles.css';
const EntryEditor = lazy(() => import('./entry-editor.jsx'));
import Analytics from './analytics.jsx';

const State = createContext();
const cartKey = line => `${line.productId}:${line.variantId || ''}`;
const optionName = row => [row.color, row.size, row.model].filter(Boolean).join(' / ');
const money = amount => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(amount / 100);
const date = value => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const statuses = {
  placed: ['processing', 'on_hold', 'cancelled'], processing: ['shipped', 'on_hold', 'cancelled'],
  on_hold: ['resume', 'cancelled'], shipped: ['delivered']
};
const orderLabels = {
  processing: 'Start processing', on_hold: 'Pause fulfilment', resume: 'Resume fulfilment',
  shipped: 'Mark shipped', delivered: 'Mark delivered', cancelled: 'Cancel order',
  decline_cancel: 'Decline cancellation', approve_return: 'Approve return',
  reject_return: 'Reject return', receive_return: 'Mark received and refund', retry_refund: 'Retry refund'
};
const pretty = value => value.replaceAll('_', ' ');
const pendingRefund = value => ['requesting', 'pending', 'requires_action'].includes(value);
const retryRefund = value => ['requesting', 'failed', 'canceled'].includes(value);


async function api(path, method = 'GET', data) {
  const raw = data instanceof File;
  const response = await fetch('/api' + path, {
    method,
    ...(data !== undefined && { headers: { 'Content-Type': raw ? data.type : 'application/json' }, body: raw ? data : JSON.stringify(data) })
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Request failed.');
  return result;
}
function useData(path) {
  const [record, setRecord] = useState({});
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let ignore = false;
    if (path) api(path).then(data => !ignore && setRecord({ path, data }))
      .catch(error => !ignore && setRecord({ path, error: error.message }));
    return () => { ignore = true; };
  }, [path, version]);
  return { ...(record.path === path ? record : {}), reload: () => setVersion(n => n + 1) };
}
function Message({ error, note }) {
  return error ? <p className="notice error" role="alert">{error}</p> : note ? <p className="notice" role="status">{note}</p> : null;
}
function Load({ record, children }) {
  if (record.error) return <Message error={record.error} />;
  return record.data === undefined ? <p role="status">Loading…</p> : children(record.data);
}
function Image({ item }) {
  return item.image ? <img className="cover" src={item.image} alt={item.imageAlt || item.title} loading="lazy" /> :
    <div className="cover placeholder" aria-hidden="true"><span>{item.title.slice(0, 1)}</span></div>;
}
function Heading({ label, title, children }) {
  return <div className="heading"><div><p className="eyebrow">{label}</p><h1>{title}</h1></div>{children}</div>;
}
function Layout() {
  const { user, cart } = useContext(State);
  const location = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [location.pathname]);
  return <>
    <header className="top"><div className="wrap bar">
      <Link className="brand" to="/">studio<span>store</span></Link>
      <nav aria-label="Main navigation"><NavLink to="/shop"><Store size={17} aria-hidden="true" /> Shop</NavLink><NavLink to="/blog"><BookOpen size={17} aria-hidden="true" /> Journal</NavLink>
        {user?.role === 'admin' && <NavLink to="/admin"><LayoutDashboard size={17} aria-hidden="true" /> Admin</NavLink>}
        <NavLink to={user ? '/account' : '/sign-in'}><UserRound size={17} aria-hidden="true" /> {user ? 'My account' : 'Sign in'}</NavLink>
        <NavLink className="bag" to="/cart"><ShoppingBag size={17} aria-hidden="true" /> Bag <span>{cart.reduce((n, line) => n + line.quantity, 0)}</span></NavLink>
      </nav>
    </div></header>
    <main className="wrap"><Routes>
      <Route path="/" element={<Home />} /><Route path="/shop" element={<Shop />} />
      <Route path="/shop/:slug" element={<Detail kind="products" />} />
      <Route path="/blog" element={<Blog />} /><Route path="/blog/:slug" element={<Detail kind="posts" />} />
      <Route path="/cart" element={<Cart />} /><Route path="/sign-in" element={<SignIn />} />
      <Route path="/account" element={<Account />} /><Route path="/admin" element={<Admin />} />
      <Route path="*" element={<Heading label="404" title="Page not found"><Link to="/">Back home</Link></Heading>} />
    </Routes></main>
    <footer><div className="wrap bar"><Link className="brand" to="/">studio<span>store</span></Link><nav><Link to="/shop">Shop</Link><Link to="/blog">Journal</Link></nav></div></footer>
  </>;
}
function Home() {
  const items = useData('/products');
  const articles = useData('/posts');
  return <>
    <section className="hero">
      <div><p className="eyebrow">The Studio Store</p><h1>Find something<br />worth keeping.</h1><p>Explore the shop for your next find, or browse stories and buying guides in the journal.</p><div className="actions"><Link className="button" to="/shop">Browse the shop <ArrowRight size={17} aria-hidden="true" /></Link><Link className="button outline" to="/blog">Read the journal</Link></div></div>
      <div className="hero-art" aria-hidden="true"><i /><i /><i /></div>
    </section>
    <section><div className="heading compact"><h2>Latest in the shop</h2><Link to="/shop">View all →</Link></div>
      <Load record={items}>{data => <Cards data={data.slice(0, 3)} />}</Load></section>
    <section><div className="heading compact"><h2>From the journal</h2><Link to="/blog">View all →</Link></div>
      <Load record={articles}>{data => <Cards data={data.slice(0, 3)} blog />}</Load></section>
  </>;
}
function Cards({ data, blog }) {
  if (!data.length) return <p className="empty">{blog ? 'No articles here yet.' : 'No products found.'}</p>;
  return <div className="grid">{data.map(item => <Link className="card" key={item._id} to={`/${blog ? 'blog' : 'shop'}/${item.slug}`}>
    <Image item={item} /><div className="card-body"><p className="eyebrow">{item.category}</p><h3>{item.title}</h3>
      <p>{blog ? item.excerpt : `${item.variants?.length ? 'From ' : ''}${money(item.price)}`}</p></div></Link>)}</div>;
}
function Catalog({ items, blog }) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [tag, setTag] = useState('');
  const categories = [...new Set(items.map(item => item.category))].sort();
  const tags = [...new Set(items.flatMap(item => item.tags || []))].sort();
  const visible = items.filter(item => (!category || item.category === category) &&
    (!tag || item.tags?.includes(tag)) &&
    [item.title, item.category, item.productType, item.vendor, ...(item.tags || [])].some(value => value?.toLowerCase().includes(query.trim().toLowerCase())));
  return <><div className="filter"><Search size={17} aria-hidden="true" /><input aria-label="Search" placeholder={blog ? 'Search the journal' : 'Search products'} value={query} onChange={e => setQuery(e.target.value)} />
    <select aria-label="Category" value={category} onChange={e => setCategory(e.target.value)}>
      <option value="">All categories</option>{categories.map(value => <option key={value}>{value}</option>)}
    </select>{tags.length > 0 && <select aria-label="Tag" value={tag} onChange={event => setTag(event.target.value)}>
      <option value="">All tags</option>{tags.map(value => <option key={value}>{value}</option>)}
    </select>}</div><Cards data={visible} blog={blog} /></>;
}
function Shop() {
  const record = useData('/products');
  return <><Heading label="Store" title="Shop the collection" /><Load record={record}>{items => <Catalog items={items} />}</Load></>;
}
function Blog() {
  const record = useData('/posts');
  return <><Heading label="Studio Store" title="The Journal" /><Load record={record}>{items => <Catalog items={items} blog />}</Load></>;
}
function Detail({ kind }) {
  const { slug } = useParams();
  const record = useData(`/${kind}/${slug}`);
  const blog = kind === 'posts';
  useEffect(() => {
    if (!record.data) return;
    const item = record.data;
    const meta = document.querySelector('meta[name="description"]');
    const previous = meta?.content;
    document.title = item.seoTitle || item.title;
    if (meta) meta.content = (item.seoDescription || item.excerpt || item.description || '').slice(0, 160);
    return () => { document.title = 'Studio Store'; if (meta) meta.content = previous; };
  }, [record.data]);
  return <><p className="back"><Link to={blog ? '/blog' : '/shop'}>← {blog ? 'Journal' : 'Shop'}</Link></p>
    <Load record={record}>{item => blog ? <article className="article">
      <Heading label={item.category} title={item.title} /><p className="lede">{item.excerpt}</p>
      <p className="muted">{[item.author, date(item.publishAt)].filter(Boolean).join(' · ')}</p>
      {item.image && <Image item={item} />}
      {item.bodyFormat === 'html' ? <div className="markdown" dangerouslySetInnerHTML={{ __html: item.body }} /> :
        <div className="markdown"><Markdown>{item.body}</Markdown></div>}
      <Tags item={item} />
      {Boolean(item.relatedProducts?.length) && <section className="related"><h2>Shop related products</h2><Cards data={item.relatedProducts} /></section>}
    </article> : <ProductDetail key={item._id} item={item} />}</Load></>;
}
function Tags({ item }) {
  return Boolean(item.tags?.length) && <ul className="tag-list" aria-label="Tags">{item.tags.map(tag => <li key={tag}>{tag}</li>)}</ul>;
}
function ProductDetail({ item }) {
  const { add } = useContext(State);
  const [shot, setShot] = useState(0);
  const [variantId, setVariantId] = useState(item.variants?.find(row => row.trackStock === false || row.stock > 0)?.id || item.variants?.[0]?.id || '');
  const [note, setNote] = useState('');
  const option = item.variants?.find(row => row.id === variantId);
  const selection = option || item;
  const available = selection.trackStock === false || selection.stock > 0;
  const gallery = [{ image: item.image, alt: item.imageAlt || item.title }, ...(item.gallery || [])].filter(row => row.image);
  const featured = gallery[shot] || gallery[0];
  return <div className="detail"><div>
    <Image item={featured ? { ...item, image: featured.image, imageAlt: featured.alt } : item} />
    {gallery.length > 1 && <div className="thumbnails">{gallery.map((row, index) => <button className="outline" key={row.image} type="button"
      aria-pressed={shot === index} aria-label={row.alt || `Product image ${index + 1}`} onClick={() => setShot(index)}>
      <img src={row.image} alt="" loading="lazy" /></button>)}</div>}
  </div><div>
    <Heading label={[item.vendor, item.category].filter(Boolean).join(' / ')} title={item.title} />
    {item.variants?.length > 0 && <label>Choose an option<select value={variantId} onChange={event => { setVariantId(event.target.value); setNote(''); }}>
      {item.variants.map(row => <option key={row.id} value={row.id}>{optionName(row)}{row.trackStock !== false && row.stock === 0 ? ' — out of stock' : ''}</option>)}
    </select></label>}
    <p className="price">{money(selection.price)} {selection.compareAt && <del>{money(selection.compareAt)}</del>}</p>
    {item.shortDescriptionHtml && <div className="markdown product-summary" dangerouslySetInnerHTML={{ __html: item.shortDescriptionHtml }} />}
    <details className="product-details" open>
      <summary>Product description</summary>
      {item.descriptionHtml ? <div className="markdown" dangerouslySetInnerHTML={{ __html: item.descriptionHtml }} /> : <p className="description">{item.description}</p>}
    </details>
    {Boolean(item.specifications?.length) && <details className="product-details">
      <summary>Specifications</summary>
      <dl className="product-specs">{item.specifications.map((spec, index) => <div key={index}><dt>{spec.name}</dt><dd>{spec.value}</dd></div>)}</dl>
    </details>}
    <p className="muted">{available ? selection.trackStock === false ? 'Available' : `${selection.stock} in stock` : 'Out of stock'}
      {selection.sku && ` · SKU ${selection.sku}`}</p>
    <button disabled={!available} onClick={() => setNote(add(item, option) ? 'Added to your bag.' : 'Maximum available quantity is already in your bag.')}><ShoppingBag size={17} aria-hidden="true" /> Add to bag</button>
    <Message note={note} /><Tags item={item} />
  </div></div>;
}
function SignIn() {
  const { user, setUser } = useContext(State);
  const navigate = useNavigate();
  const location = useLocation();
  const [mode, setMode] = useState('login');
  const [details, setDetails] = useState({ name: '', email: '', code: '', password: '' });
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(() => location.state?.passwordReset ? { note: 'Password updated. Sign in with your new password.' } : {});
  const update = e => setDetails({ ...details, [e.target.name]: e.target.value });
  function switchMode(next) {
    setMode(next); setSent(false); setMessage({});
    setDetails(old => ({ ...old, code: '', password: '' }));
  }
  async function submit(e, resend = false) {
    e.preventDefault();
    setBusy(true); setMessage({});
    try {
      if (mode === 'login') {
        setUser(await api('/auth/login', 'POST', { email: details.email, password: details.password }));
      } else if (!sent || resend) {
        await api('/auth/send', 'POST', { email: details.email, name: details.name, purpose: mode });
        setSent(true);
        setMessage({ note: 'If this address is eligible, a six-digit code will arrive by email.' });
        return;
      } else {
        const result = await api('/auth/verify', 'POST', {
          email: details.email, code: details.code, password: details.password, purpose: mode
        });
        if (mode === 'reset') {
          switchMode('login');
          setMessage({ note: 'Password updated. Sign in with your new password.' });
          return;
        }
        setUser(result);
      }
      navigate(location.state?.from === '/cart' ? '/cart' : '/account', { replace: true });
    } catch (error) { setMessage({ error: error.message }); }
    finally { setBusy(false); }
  }
  if (user) return <Heading label="Account" title={`Welcome, ${user.name}`}><Link to="/account">My account →</Link></Heading>;
  return <div className="narrow panel auth auth-upgrade">
    <Heading label="Studio Store account" title={mode === 'login' ? 'Sign in' : mode === 'register' ? 'Create an account' : 'Reset password'} />
    <Message {...message} />
    <form onSubmit={submit}>
      <fieldset disabled={busy}>
        {!sent && mode === 'register' && <label>Name<input autoComplete="name" name="name" value={details.name} onChange={update} required maxLength={80} /></label>}
        <label>Email<input autoComplete="email" type="email" name="email" value={details.email} onChange={update} readOnly={sent} required maxLength={254} /></label>
        {sent && <label>Email verification code<input autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} name="code" value={details.code} onChange={update} required /></label>}
        {(mode === 'login' || sent) && <label>{mode === 'login' ? 'Password' : 'New password'}<input type="password" name="password"
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={12} maxLength={128}
          value={details.password} onChange={update} required /></label>}
        {sent && <p className="muted">Use at least 12 characters.</p>}
        <button>{mode === 'login' ? 'Sign in' : sent ? mode === 'reset' ? 'Set new password' : 'Verify and create account' : 'Email me a code'}</button>
      </fieldset>
    </form>
    <div className="actions auth-links">
      {sent && <button className="text" disabled={busy} onClick={e => submit(e, true)}>Resend code</button>}
      {mode === 'login' ? <>
        <button className="text" disabled={busy} onClick={() => switchMode('reset')}>Forgot password?</button>
        <button className="text" disabled={busy} onClick={() => switchMode('register')}>Create an account</button>
      </> : <button className="text" disabled={busy} onClick={() => switchMode('login')}>Back to sign in</button>}
    </div>
  </div>;
}
const deliveryFields = [
  ['name', 'Full name', 'name', 80], ['phone', 'Phone', 'tel', 30],
  ['street', 'Street address', 'street-address', 200], ['city', 'City', 'address-level2', 80],
  ['region', 'State / province', 'address-level1', 80], ['postal', 'Postal / PIN code', 'postal-code', 20]
];
function AddressFields({ name, value, shipping = true }) {
  return <div className="delivery-fields">{(shipping ? deliveryFields : deliveryFields.slice(0, 1)).map(([key, label, complete, limit]) =>
    <label key={key}>{label}<input name={key} defaultValue={value?.[key] ?? (key === 'name' ? name : '')}
      autoComplete={`shipping ${complete}`} type={key === 'phone' ? 'tel' : 'text'} maxLength={limit} required /></label>)}</div>;
}
function Cart() {
  const { user, cart, setCart } = useContext(State);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const navigate = useNavigate();
  function changeQuantity(id, quantity) {
    setCart(cart.flatMap(line => cartKey(line) !== id ? [line] : quantity === 0 ? [] : [{ ...line, quantity }]));
  }
  async function checkout(e) {
    e.preventDefault();
    setBusy(true); setError('');
    const address = Object.fromEntries(new FormData(e.currentTarget));
    const items = cart.map(({ productId, variantId, quantity }) => ({ productId, variantId, quantity }));
    const fingerprint = JSON.stringify({ address, items });
    const previous = JSON.parse(sessionStorage.getItem('studio-checkout') || 'null');
    const requestId = previous?.fingerprint === fingerprint ? previous.requestId : crypto.randomUUID();
    sessionStorage.setItem('studio-checkout', JSON.stringify({ fingerprint, requestId }));
    try {
      const result = await api('/orders', 'POST', { address, items, requestId });
      sessionStorage.removeItem('studio-checkout');
      setCart([]);
      if (result.url) window.location.assign(result.url);
      else navigate('/account');
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  const requiresShipping = cart.some(line => line.requiresShipping !== false);
  return <><Heading label="Checkout" title="Your bag" />
    {!cart.length ? <div className="empty">Your bag is empty. <Link to="/shop">Browse the shop <ArrowRight size={17} aria-hidden="true" /></Link></div> :
      <div className="columns"><section className="panel">
        {cart.map(line => <div key={cartKey(line)} className="row">
          <div><strong>{line.title}</strong><p className="muted">{money(line.price)} each</p></div>
          <div className="stepper"><button disabled={busy} aria-label={`Remove one ${line.title}`} onClick={() => changeQuantity(cartKey(line), line.quantity - 1)}>−</button>{line.quantity}
            <button disabled={busy || line.quantity >= Math.min(25, line.stock)} aria-label={`Add one ${line.title}`} onClick={() => changeQuantity(cartKey(line), line.quantity + 1)}>+</button></div>
        </div>)}
        <div className="row total"><strong>Estimated total</strong><strong>{money(cart.reduce((sum, line) => sum + line.price * line.quantity, 0))}</strong></div>
      </section><section className="panel"><h2>{requiresShipping ? 'Delivery details' : 'Customer details'}</h2><p>Secure card payment through Stripe Checkout</p><Message error={error} />
        {user ? <form onSubmit={checkout}>
          <fieldset disabled={busy}>
            <AddressFields name={user.name} value={requiresShipping ? user.address : null} shipping={requiresShipping} />
            <button>{busy ? 'Opening Stripe…' : 'Pay with Stripe'}</button>
          </fieldset>
        </form> : <Link className="button" to="/sign-in" state={{ from: '/cart' }}>Sign in to checkout</Link>}
      </section></div>}
  </>;
}
function adminActions(order) {
  const actions = order.requiresShipping === false && order.status === 'processing'
    ? ['delivered', 'on_hold', 'cancelled'] : statuses[order.status] || [];
  return [
    ...actions.filter(action => !order.cancellationRequestedAt || action === 'cancelled' || action === 'on_hold'),
    ...(order.cancellationRequestedAt ? ['decline_cancel'] : []),
    ...(order.returnStatus === 'requested' ? ['approve_return', 'reject_return'] : []),
    ...(order.returnStatus === 'approved' ? ['receive_return'] : []),
    ...(retryRefund(order.refundStatus) ? ['retry_refund'] : [])
  ];
}
function OrderCard({ order, management, update, returnWindowDays }) {
  const [panel, setPanel] = useState('');
  const [busy, setBusy] = useState(false);
  const canReturn = order.payment === 'Stripe' && order.requiresShipping !== false && order.status === 'delivered' && order.paymentStatus === 'paid' &&
    !order.returnStatus && +new Date(order.deliveredAt) >= Date.now() - returnWindowDays * 86400000;
  async function submit(action, body) {
    setBusy(true);
    try { if (await update(order._id, action, body)) setPanel(''); }
    finally { setBusy(false); }
  }
  function adminAction(action) {
    if (['approve_return', 'receive_return', 'reject_return', 'shipped'].includes(action)) {
      setPanel(action);
    } else if (action !== 'cancelled' || window.confirm('Cancel this order? Paid Stripe orders will be refunded.')) {
      submit(action);
    }
  }
  function submitPanel(event) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    submit(panel, { ...data, restock: data.restock === 'on' });
  }
  return <article className="panel">
    <div className="row"><div><strong>Order #{order._id.slice(-8).toUpperCase()}</strong><p className="muted">{date(order.createdAt)}</p></div><span className="pill">{pretty(order.status)}</span></div>
    {order.lines.map(line => <div className="order-line" key={cartKey(line)}><span>{line.title} × {line.quantity}</span><strong>{money(line.price * line.quantity)}</strong></div>)}
    <div className="row total"><span>{order.payment}{order.paymentStatus && ` · ${pretty(order.paymentStatus)}`}</span><strong>{money(order.total)}</strong></div>
    <p className="muted">{[order.address.name, order.address.street, order.address.city, order.address.region, order.address.postal].filter(Boolean).join(' · ')}</p>
    {management && <p>{[order.email, order.address.phone].filter(Boolean).join(' · ')}</p>}
    {order.shippingTracking && <p>Shipment tracking: {order.shippingTracking}</p>}
    {order.cancellationRequestedAt && <p className="notice">Cancellation requested.</p>}
    {order.returnStatus && <p className="notice">Return {order.returnStatus}. {order.returnReason}</p>}
    {order.returnInstructions && <p className="description">Return instructions: {order.returnInstructions}</p>}
    {order.returnRejection && <p>Return decision: {order.returnRejection}</p>}
    {order.returnTracking && <p>Return tracking: {order.returnTracking}</p>}
    {order.refundStatus && <p className="muted">Stripe refund: {pretty(order.refundStatus)}{order.refundedAt && ` · ${money(order.total)}`}</p>}
    {!update ? null : management ? <div className="actions">
      {adminActions(order).map(action => <button type="button" disabled={busy} key={action} className="outline" onClick={() => adminAction(action)}>{orderLabels[action]}</button>)}
    </div> : <div className="actions">
      {order.status === 'awaiting_payment' && <button disabled={busy} onClick={() => submit('pay')}>Continue payment</button>}
      {(order.status === 'awaiting_payment' || pendingRefund(order.refundStatus)) &&
        <button disabled={busy} className="outline" onClick={() => submit('refresh-payment')}>Refresh payment status</button>}
      {!order.cancellationRequestedAt && ['awaiting_payment', 'placed', 'processing', 'on_hold'].includes(order.status) &&
        <button disabled={busy} className="outline" onClick={() => window.confirm('Request cancellation for this order?') && submit('cancel')}>Cancel order</button>}
      {canReturn && <button disabled={busy} className="outline" onClick={() => setPanel('return')}>Request return</button>}
      {order.returnStatus === 'approved' && !order.returnTracking &&
        <button disabled={busy} className="outline" onClick={() => setPanel('return-tracking')}>Add return tracking</button>}
    </div>}
    {panel && <form className="order-form" onSubmit={submitPanel}>
      {panel === 'return' && <label>Reason for full order return<textarea name="reason" maxLength={500} required /></label>}
      {panel === 'approve_return' && <label>Return address and instructions<textarea name="instructions" maxLength={1000} required /></label>}
      {panel === 'reject_return' && <label>Reason for rejection<textarea name="reason" maxLength={500} required /></label>}
      {['shipped', 'return-tracking'].includes(panel) && <label>Carrier and tracking reference<input name="tracking" maxLength={160} required /></label>}
      {panel === 'receive_return' && <><p>Confirm that the full order has been received. This requests a full Stripe refund.</p>
        <label className="inline"><input type="checkbox" name="restock" /> Return resellable items to stock</label></>}
      <div className="actions"><button disabled={busy}>Confirm</button><button type="button" className="text" disabled={busy} onClick={() => setPanel('')}>Go back</button></div>
    </form>}
  </article>;
}
function Orders({ orders, ...props }) {
  if (!orders.length) return <p className="empty">No orders yet.</p>;
  return <div className="order-grid">{orders.map(order => <OrderCard key={order._id} order={order} {...props} />)}</div>;
}
function Account() {
  const { user, setUser, ready } = useContext(State);
  const orders = useData(user ? '/orders' : null);
  const config = useData('/store-config');
  const location = useLocation();
  const navigate = useNavigate();
  const [message, setMessage] = useState({});
  const returnedFromStripe = new URLSearchParams(location.search).get('checkout') === 'success';
  const pendingOrders = orders.data?.filter(order => order.status === 'awaiting_payment') || [];
  const reloadOrders = orders.reload;
  useEffect(() => {
    if (!returnedFromStripe || !user || !orders.data) return;
    const refreshes = pendingOrders.filter(order => order.checkoutSessionId).slice(0, 10);
    if (!refreshes.length) return;
    let active = true;
    Promise.allSettled(refreshes.map(order => api(`/orders/${order._id}/refresh-payment`, 'POST', {})))
      .then(results => {
        if (active && results.some(result => result.status === 'fulfilled' && result.value.status !== 'awaiting_payment')) reloadOrders();
      });
    return () => { active = false; };
  }, [returnedFromStripe, user, orders.data]);
  async function orderAction(id, action, body = {}) {
    setMessage({});
    try {
      const result = await api(`/orders/${id}/${action}`, 'POST', body);
      if (result.url) window.location.assign(result.url);
      orders.reload();
      return true;
    } catch (error) { setMessage({ error: error.message }); return false; }
  }
  async function logout() {
    try { await api('/auth/logout', 'POST', {}); setUser(null); navigate('/'); }
    catch (error) { setMessage({ error: error.message }); }
  }
  if (!ready) return <p>Loading account…</p>;
  if (!user) return <Heading label="Account" title="My account"><Link className="button" to="/sign-in">Sign in</Link></Heading>;
  return <><Heading label="Customer dashboard" title={`Hello, ${user.name}`}><button className="outline" onClick={logout}><LogOut size={17} aria-hidden="true" /> Sign out</button></Heading>
    <Message {...message} /><Message note={new URLSearchParams(location.search).get('checkout') === 'success' ? 'You returned from Stripe. Check the payment status below.' :
      new URLSearchParams(location.search).get('checkout') === 'cancel' ? 'You can continue payment or cancel the unpaid order below.' : ''} />
    <div className="account-layout"><Profile user={user} setUser={setUser} /><section className="account-orders">
      <h2>Order history</h2><Load record={orders}>{data => <Orders orders={data} update={orderAction} returnWindowDays={config.data?.returnWindowDays ?? 14} />}</Load>
    </section></div>
  </>;
}

function Profile({ user, setUser }) {
  const [otpSent, setOtpSent] = useState(false);
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState({});
  async function change(action, payload) {
    setBusy(true); setMessage({});
    try {
      setUser(await api(action === 'photo' ? '/account/photo' : '/account', action === 'photo' ? 'POST' : 'PATCH', payload));
      setMessage({ note: 'Saved successfully.' });
    } catch (error) { setMessage({ error: error.message }); }
    finally { setBusy(false); }
  }
  async function changePassword(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    if (data.newPassword !== data.confirmPassword) { setMessage({ section: 'password', error: 'New passwords do not match.' }); return; }
    setBusy(true); setMessage({});
    try {
      setUser(await api('/account/password', 'POST', { currentPassword: data.currentPassword, newPassword: data.newPassword }));
      form.reset();
      setMessage({ section: 'password', note: 'Password changed. Other sessions have been signed out.' });
    } catch (error) { setMessage({ section: 'password', error: error.message }); }
    finally { setBusy(false); }
  }
  async function sendResetCode() {
    setBusy(true); setMessage({});
    try {
      await api('/auth/send', 'POST', { email: user.email, purpose: 'reset' });
      setOtpSent(true);
      setMessage({ section: 'password', note: 'Check your email for the six-digit reset code.' });
    } catch (error) { setMessage({ section: 'password', error: error.message }); }
    finally { setBusy(false); }
  }
  async function resetWithOtp(event) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    if (data.password !== data.confirmPassword) {
      setMessage({ section: 'password', error: 'New passwords do not match.' });
      return;
    }
    setBusy(true); setMessage({});
    try {
      await api('/auth/verify', 'POST', { email: user.email, purpose: 'reset', code: data.code, password: data.password });
      setUser(null);
      navigate('/sign-in', { state: { passwordReset: true } });
    } catch (error) { setMessage({ section: 'password', error: error.message }); }
    finally { setBusy(false); }
  }
  function save(e, extra = {}) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    change('profile', { name: user.name, ...extra, ...Object.fromEntries(form) });
  }
  return <div className="profile-stack">
    <section className="panel profile-card">
      <div className="profile-identity">
        {user.photo ? <img className="profile-avatar" src={user.photo} alt="Your profile" /> :
          <span className="profile-avatar" aria-hidden="true">{user.name.slice(0, 1).toUpperCase()}</span>}
        <div><h2>Your profile</h2><p className="muted">{user.email}</p></div>
      </div>
      {message.section !== 'password' && <Message {...message} />}
      <div className="profile-photo-controls">
        <label><Camera size={15} aria-hidden="true" /> Profile photo<input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy}
          onChange={e => { const photo = e.target.files[0]; e.target.value = ''; if (photo) change('photo', photo); }} /></label>
        {user.photo && <button className="text" disabled={busy} onClick={() => change('profile', { name: user.name, removePhoto: true })}>Remove photo</button>}
      </div>
      <form onSubmit={e => save(e)}><fieldset disabled={busy}>
        <label>Display name<input name="name" defaultValue={user.name} maxLength={80} required /></label>
        <label><CalendarDays size={15} aria-hidden="true" /> Date of birth (optional)
          <input name="dateOfBirth" type="date" min="1900-01-01" max={new Date().toISOString().slice(0, 10)} defaultValue={user.dateOfBirth || ''} />
        </label>
        <button>Save profile</button>
      </fieldset></form>
    </section>
    <section className="panel"><h2><MapPin size={20} aria-hidden="true" /> Saved address</h2><p className="muted">Used to fill your delivery details at checkout.</p>
      <form key={JSON.stringify(user.address)} onSubmit={e => {
        e.preventDefault(); change('profile', { name: user.name, address: Object.fromEntries(new FormData(e.currentTarget)) });
      }}><fieldset disabled={busy}><AddressFields name={user.name} value={user.address} />
        <div className="actions"><button>Save address</button>{user.address &&
          <button type="button" className="text" onClick={() => change('profile', { name: user.name, address: null })}>Remove address</button>}</div>
      </fieldset></form>
    </section>
    <section className="panel">
      <h2><LockKeyhole size={20} aria-hidden="true" /> Change password</h2>
      {message.section === 'password' && <Message {...message} />}
      <form onSubmit={changePassword}><fieldset disabled={busy}>
        <label>Current password<input name="currentPassword" type="password" autoComplete="current-password" required minLength={12} maxLength={128} /></label>
        <label>New password<input name="newPassword" type="password" autoComplete="new-password" required minLength={12} maxLength={128} /></label>
        <label>Re-enter new password<input name="confirmPassword" type="password" autoComplete="new-password" required minLength={12} maxLength={128} /></label>
        <button>Update password</button>
      </fieldset></form>
      <div className="otp-profile">
        {!otpSent ? <button type="button" className="text" disabled={busy} onClick={sendResetCode}>Reset with email OTP</button> :
          <form onSubmit={resetWithOtp}><fieldset disabled={busy}>
            <h3>Reset with email OTP</h3>
            <label>Email verification code<input name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required /></label>
            <label>New password<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required /></label>
            <label>Re-enter new password<input name="confirmPassword" type="password" autoComplete="new-password" minLength={12} maxLength={128} required /></label>
            <div className="actions"><button>Reset password</button><button type="button" className="text" onClick={sendResetCode}>Resend code</button>
              <button type="button" className="text" onClick={() => { setOtpSent(false); setMessage({}); }}>Cancel</button></div>
          </fieldset></form>}
      </div>
    </section>
    <section className="panel"><h2><Mail size={20} aria-hidden="true" /> Email preferences</h2>
      <label className="inline"><input type="checkbox" checked={user.productUpdates} disabled={busy}
        onChange={e => change('profile', { name: user.name, productUpdates: e.target.checked })} /> Email me when new products launch</label>
      <p className="muted">Order and delivery emails are sent to {user.email}.</p>
    </section>
  </div>;
}

function Admin() {
  const { user, ready } = useContext(State);
  const [tab, setTab] = useState('overview');
  const { setUser } = useContext(State);
  if (!ready) return <p>Loading dashboard…</p>;
  if (user?.role !== 'admin') return <Heading label="Administration" title="Admin access required"><Link to="/sign-in">Sign in</Link></Heading>;
  return <div className="admin"><aside className="sidebar"><p className="eyebrow">Manage your store</p>
    {[
      ['overview', 'Overview', LayoutDashboard], ['products', 'Products', Package], ['orders', 'Orders', Truck],
      ['customers', 'Customers', Users], ['posts', 'Blog posts', BookOpen], ['profile', 'Admin profile', UserRound]
    ].map(([key, label, Icon]) =>
      <button className={tab === key ? 'selected' : ''} key={key} onClick={() => setTab(key)} aria-pressed={tab === key}><Icon size={17} aria-hidden="true" /> {label}</button>)}
  </aside><div className="admin-main">
    {tab === 'overview' && <Overview select={setTab} />}
    {['products', 'posts'].includes(tab) && <ManageEntries key={tab} type={tab} />}
    {tab === 'orders' && <ManageOrders />}
    {tab === 'customers' && <Customers />}
    {tab === 'profile' && <><Heading label="Account settings" title="Admin profile" /><div className="admin-profile"><Profile user={user} setUser={setUser} /></div></>}
  </div></div>;
}
function Overview({ select }) {
  const [days, setDays] = useState(30);
  const record = useData(`/admin/analytics?days=${days}`);
  return <><Heading label="Store performance" title="Overview">
    <label className="date-filter">Date range<select value={days} onChange={event => setDays(Number(event.target.value))}>
      <option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option>
    </select></label>
  </Heading><Load record={record}>{data => <Analytics data={data} money={money} select={select} />}</Load></>;
}
function Customers() {
  const record = useData('/admin/customers');
  return <><Heading label="Admin dashboard" title="Customers" /><Load record={record}>{data =>
    <div className="panel table-wrap"><table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Registered</th></tr></thead>
      <tbody>{data.map(user => <tr key={user._id}><td>{user.name}</td><td>{user.email}</td><td>{user.role}</td><td>{date(user.createdAt)}</td></tr>)}</tbody>
    </table></div>}</Load></>;
}
function ManageOrders() {
  const record = useData('/admin/orders');
  const [error, setError] = useState('');
  async function update(id, status, body = {}) {
    setError('');
    try { await api(`/admin/orders/${id}`, 'PATCH', { ...body, status }); return true; }
    catch (err) { setError(err.message); return false; } finally { record.reload(); }
  }
  return <><Heading label="Admin dashboard" title="Orders" /><Message error={error} /><Load record={record}>
    {data => <Orders orders={data} management update={update} />}
  </Load></>;
}
function ManageEntries({ type }) {
  const record = useData(`/admin/${type}`);
  const [selected, setSelected] = useState(null);
  const [message, setMessage] = useState({});
  const [deleting, setDeleting] = useState(false);
  const blog = type === 'posts';
  const label = blog ? 'post' : 'product';
  async function remove(item) {
    if (!window.confirm(`Delete “${item.title}”?`)) return;
    setDeleting(true);
    try {
      await api(`/admin/${type}/${item._id}`, 'DELETE');
      setMessage({ note: `${item.title} deleted.` });
      record.reload();
    } catch (error) { setMessage({ error: error.message }); } finally { setDeleting(false); }
  }
  if (selected) return <Suspense fallback={<p>Loading editor…</p>}><EntryEditor api={api} type={type} item={selected} close={saved => {
    setSelected(null);
    if (saved) { record.reload(); setMessage({ note: `${saved.title} saved.` }); }
  }} /></Suspense>;
  return <><Heading label="Admin dashboard" title={blog ? 'Blog posts' : 'Products'}>
    <button onClick={() => setSelected({})}>+ New {label}</button>
  </Heading><Message {...message} /><Load record={record}>{data => data.length ? <div className="panel table-wrap"><table>
    <thead><tr><th>Title</th><th>Category</th><th>Status</th>{!blog && <th>Stock</th>}<th>Actions</th></tr></thead>
    <tbody>{data.map(item => <tr key={item._id}><td><strong>{item.title}</strong></td><td>{item.category}</td>
      <td>{blog ? item.status === 'scheduled' && +new Date(item.publishAt) <= Date.now() ? 'published' : item.status : item.active ? 'active' : 'draft'}</td>
      {!blog && <td>{item.variants?.length ? `${item.variants.length} variants · ${item.stock} tracked` : item.trackStock === false ? 'Untracked' : item.stock}</td>}<td><div className="actions"><button className="text" onClick={() => setSelected(item)}>Edit</button>
        <button className="text danger" disabled={deleting} onClick={() => remove(item)}>Delete</button></div></td>
    </tr>)}</tbody></table></div> : <p className="empty">No {blog ? 'blog posts' : 'products'} yet.</p>}</Load></>;
}
function App() {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [cart, setCart] = useState(() => {
    try {
      const data = JSON.parse(localStorage.getItem('studio-cart') || '[]');
      return Array.isArray(data) ? data.filter(line => typeof line?.productId === 'string' && Number.isInteger(line.quantity)) : [];
    } catch { return []; }
  });
  useEffect(() => {
    api('/auth/me').then(setUser).catch(err => setError(err.message)).finally(() => setReady(true));
  }, []);
  useEffect(() => { localStorage.setItem('studio-cart', JSON.stringify(cart)); }, [cart]);
  function add(item, option) {
    const selection = option || item;
    const variantId = option?.id || null;
    const id = cartKey({ productId: item._id, variantId });
    const existing = cart.find(line => cartKey(line) === id);
    const stock = selection.trackStock === false ? 25 : selection.stock;
    if ((existing?.quantity || 0) >= Math.min(25, stock) || (!existing && cart.length >= 30)) return false;
    const updated = { productId: item._id, variantId, requiresShipping: item.requiresShipping !== false,
      title: option ? `${item.title} — ${optionName(option)}` : item.title,
      price: selection.price, stock, quantity: (existing?.quantity || 0) + 1 };
    setCart(existing ? cart.map(line => cartKey(line) === id ? updated : line) : [...cart, updated]);
    return true;
  }
  return <State.Provider value={{ user, setUser, ready, cart, setCart, add }}>
    {error && <div className="wrap"><Message error={error} /></div>}<BrowserRouter><Layout /></BrowserRouter>
  </State.Provider>;
}
createRoot(document.getElementById('root')).render(<App />);
