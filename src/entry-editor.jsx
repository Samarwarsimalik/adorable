import React, { useEffect, useState } from 'react';
import { useEditor, EditorContent, useEditorState } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import ImageExtension from '@tiptap/extension-image';
import { marked } from 'marked';
import { ArrowDown, ArrowUp, Bold, ImagePlus, Italic, Link2, List, ListOrdered, Package, Save, Undo2, Redo2 } from 'lucide-react';
import { DateTime } from 'luxon';

const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const zones = [...new Set([browserZone, 'UTC', 'Asia/Kolkata', 'Asia/Dubai', 'Europe/London', 'America/Toronto', 'America/New_York',
  ...(Intl.supportedValuesOf?.('timeZone') || [])])];
const asPrice = value => value == null ? '' : (value / 100).toFixed(2);
const toPrice = value => value === '' ? null : Math.round(Number(value) * 100);
const slugify = value => value.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const fileTypes = 'image/png,image/jpeg,image/webp';
const variantDefaults = { color: '', size: '', model: '', sku: '', trackStock: true, stock: 0, price: '', compareAt: '' };
const pricing = value => ({ ...value, price: toPrice(value.price), compareAt: toPrice(value.compareAt), stock: Number(value.stock) });

function MediaPicker({ label, value, alt, onChange, api, onUpload, requireAlt = false }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function upload(event) {
    const input = event.currentTarget;
    const file = input.files[0];
    if (!file) return;
    setError(''); setBusy(true); onUpload(1);
    try {
      if (file.size > 3 * 1024 * 1024) throw new Error('The file exceeds 3 MB.');
      onChange({ image: (await api('/admin/media', 'POST', file)).image });
    } catch (err) { setError(err.message); }
    finally { setBusy(false); onUpload(-1); input.value = ''; }
  }
  return <div className="media-picker">
    {value && <img src={value} alt={alt || ''} />}
    <label>{label}<input type="file" accept={fileTypes} onChange={upload} disabled={busy} /></label>
    {busy && <p role="status">Uploading…</p>}
    {value && <><label>{label} alt text<input value={alt || ''} required={requireAlt} maxLength={180} onChange={event => onChange({ alt: event.target.value })} /></label>
      <button className="text" type="button" onClick={() => onChange({ image: '', alt: '' })}>Remove image</button></>}
    {error && <p role="alert" className="notice error">{error}</p>}
  </div>;
}

function RichText({ item, label = 'Post content', api, onChange, disabled, onUpload }) {
  const [block, setBlock] = useState('');
  const [link, setLink] = useState('');
  const [upload, setUpload] = useState({ image: '', alt: '' });
  const [error, setError] = useState('');
  const editor = useEditor({
    extensions: [StarterKit.configure({ heading: { levels: [2, 3] }, link: { openOnClick: false } }), ImageExtension],
    content: item.bodyFormat === 'html' ? item.body : marked.parse(item.body || ''),
    editorProps: { attributes: { 'aria-label': label, role: 'textbox', 'aria-multiline': 'true' } },
    onCreate: ({ editor }) => { if (!editor.isEmpty) onChange(editor.getHTML()); },
    onUpdate: ({ editor }) => onChange(editor.isEmpty ? '' : editor.getHTML())
  });
  const active = useEditorState({ editor, selector: ({ editor }) => editor ? {
    bold: editor.isActive('bold'), italic: editor.isActive('italic'), heading2: editor.isActive('heading', { level: 2 }),
    heading3: editor.isActive('heading', { level: 3 }), bulletList: editor.isActive('bulletList'), orderedList: editor.isActive('orderedList')
  } : {} }) || {};
  useEffect(() => { editor?.setEditable(!disabled && block !== 'preview'); }, [editor, disabled, block]);
  if (!editor) return null;
  function addLink() {
    const value = link.trim();
    if (!/^(https?:\/\/[^\s]+|mailto:[^\s]+|\/(?!\/)[^\s]+)$/i.test(value)) {
      setError('Enter an HTTPS link or a store path such as /shop.'); return;
    }
    const chain = editor.chain().focus();
    if (editor.state.selection.empty) chain.insertContent({ type: 'text', text: value, marks: [{ type: 'link', attrs: { href: value } }] });
    else chain.extendMarkRange('link').setLink({ href: value });
    chain.run(); setLink(''); setBlock(''); setError('');
  }
  function addImage() {
    if (!upload.image || !upload.alt.trim()) { setError('Upload an image and enter its alt text.'); return; }
    editor.chain().focus().setImage({ src: upload.image, alt: upload.alt.trim() }).run();
    setUpload({ image: '', alt: '' }); setBlock(''); setError('');
  }
  return <div className="rich-editor">
    <div className="format-actions" aria-label={label + " formatting"}>
      {[
        ['Bold', 'bold', Bold, chain => chain.toggleBold()],
        ['Italic', 'italic', Italic, chain => chain.toggleItalic()],
        ['H2', 'heading2', null, chain => chain.toggleHeading({ level: 2 })],
        ['H3', 'heading3', null, chain => chain.toggleHeading({ level: 3 })],
        ['Bullets', 'bulletList', List, chain => chain.toggleBulletList()],
        ['Numbered list', 'orderedList', ListOrdered, chain => chain.toggleOrderedList()]
      ].map(([label, key, Icon, command]) => <button key={key} type="button" className="outline" aria-label={label} title={label} aria-pressed={Boolean(active[key])}
        onMouseDown={event => event.preventDefault()} onClick={() => command(editor.chain().focus()).run()}>{Icon ? <Icon size={16} aria-hidden="true" /> : label}</button>)}
      <button type="button" className="outline" onMouseDown={event => event.preventDefault()} onClick={() => setBlock(block === 'link' ? '' : 'link')}><Link2 size={16} aria-hidden="true" /> Link</button>
      <button type="button" className="outline" onMouseDown={event => event.preventDefault()} onClick={() => setBlock(block === 'image' ? '' : 'image')}><ImagePlus size={16} aria-hidden="true" /> Image</button>
      <button type="button" className="outline" aria-label="Undo" title="Undo" onClick={() => editor.chain().focus().undo().run()}><Undo2 size={16} /></button>
      <button type="button" className="outline" aria-label="Redo" title="Redo" onClick={() => editor.chain().focus().redo().run()}><Redo2 size={16} /></button>
      <button type="button" className="outline" onClick={() => setBlock(block === 'preview' ? '' : 'preview')}>{block === 'preview' ? 'Edit content' : 'Preview'}</button>
    </div>
    {block === 'link' && <div className="insert-panel"><label>Link URL<input value={link} onChange={event => setLink(event.target.value)} /></label><button type="button" className="outline" onClick={addLink}>Apply link</button>
      <button type="button" className="text" onClick={() => { editor.chain().focus().unsetLink().run(); setBlock(''); }}>Remove link</button></div>}
    {block === 'image' && <div className="insert-panel"><MediaPicker label="Inline image" value={upload.image} alt={upload.alt} api={api} onUpload={onUpload}
      onChange={patch => setUpload(old => ({ ...old, ...patch }))} /><button className="outline" type="button" onClick={addImage}>Insert into article</button></div>}
    {error && <p className="notice error" role="alert">{error}</p>}
    <EditorContent editor={editor} className={block === 'preview' ? 'markdown preview' : undefined} />
  </div>;
}

function PricingFields({ value, onChange }) {
  return <>
    <div className="form-pair">
      <label>Selling price (₹)<input required type="number" min="0.01" max="1000000" step="0.01" value={value.price} onChange={event => onChange('price', event.target.value)} /></label>
      <label>Compare-at price (₹)<input type="number" min="0.01" max="1000000" step="0.01" value={value.compareAt} onChange={event => onChange('compareAt', event.target.value)} /></label>
    </div>
    <label className="inline"><input type="checkbox" checked={value.trackStock} onChange={event => onChange('trackStock', event.target.checked)} /> Track inventory</label>
    {value.trackStock && <label>Inventory quantity<input type="number" required min="0" max="1000000" value={value.stock} onChange={event => onChange('stock', event.target.value)} /></label>}
  </>;
}

export default function EntryEditor({ item, type, close, api }) {
  const blog = type === 'posts';
  const [form, setForm] = useState(() => ({
    title: '', slug: '', category: '', image: '', imageAlt: '', excerpt: '', description: '', descriptionHtml: '', shortDescriptionHtml: '', barcode: '', purchaseNote: '', featured: false, dimensions: {}, specifications: [], author: '', sku: '',
    vendor: '', productType: '', requiresShipping: true, weightGrams: '', trackStock: true, stock: 0,
    seoTitle: '', seoDescription: '', tags: [], gallery: [], ...item,
    status: blog ? item.status || 'draft' : item.status || (item.active ? 'active' : 'draft'),
    variants: (item.variants || []).map(row => ({ ...row, price: asPrice(row.price), compareAt: asPrice(row.compareAt) })),
    price: asPrice(item.price), compareAt: asPrice(item.compareAt), relatedProductIds: item.relatedProductIds || [],
    publishZone: item.publishZone || browserZone,
    scheduleLocal: item.publishAt ? DateTime.fromISO(item.publishAt).setZone(item.publishZone || browserZone).toFormat("yyyy-MM-dd'T'HH:mm") : '',
    body: ''
  }));
  const [related, setRelated] = useState([]);
  const [productSearch, setProductSearch] = useState('');
  const [loadedRelated, setLoadedRelated] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploads, setUploads] = useState(0);
  const onUpload = increment => setUploads(count => count + increment);
  const field = (name, value) => setForm(old => ({ ...old, [name]: value }));
  const setCover = patch => setForm(old => ({ ...old,
    ...('image' in patch ? { image: patch.image } : {}), ...('alt' in patch ? { imageAlt: patch.alt } : {})
  }));
  const updateVariant = (id, key, value) => setForm(old => ({ ...old, variants: old.variants.map(row => row.id === id ? { ...row, [key]: value } : row) }));
  function updateGallery(id, patch) {
    setForm(old => ({ ...old, gallery: old.gallery.map(row => row.image === id ? { ...row, ...patch } : row) }));
  }
  function moveGallery(index, offset) {
    const next = [...form.gallery];
    [next[index], next[index + offset]] = [next[index + offset], next[index]];
    field('gallery', next);
  }
  async function uploadGallery(event) {
    const files = [...event.target.files];
    event.target.value = '';
    const available = 4 - form.gallery.length + Number(!form.image);
    if (!files.length) return;
    if (files.length > available) { setError(`Select up to ${available} more images.`); return; }
    if (files.some(file => file.size > 3 * 1024 * 1024 || !fileTypes.split(',').includes(file.type))) {
      setError('Select JPG, PNG or WebP files up to 3 MB each.'); return;
    }
    setError(''); onUpload(1);
    try {
      const results = await Promise.allSettled(files.map(file => api('/admin/media', 'POST', file)));
      const images = results.filter(result => result.status === 'fulfilled').map(result => ({ image: result.value.image, alt: '' }));
      setForm(old => {
        const hero = old.image ? null : images[0];
        return { ...old, ...(hero && { image: hero.image, imageAlt: hero.alt }),
          gallery: [...old.gallery, ...(hero ? images.slice(1) : images)].slice(0, 4) };
      });
      if (results.some(result => result.status === 'rejected')) setError('Some files could not be uploaded. Retry the missing images.');
    } finally { onUpload(-1); }
  }
  async function loadRelated() {
    if (loadedRelated) return;
    try { setRelated(await api('/admin/products')); setLoadedRelated(true); }
    catch (err) { setError(err.message); }
  }
  async function save(event) {
    event.preventDefault();
    if (uploads || busy) return;
    if ((blog ? form.status !== 'draft' : form.status === 'active') && (!form.image || !form.imageAlt.trim())) {
      setError(blog ? 'Upload a featured image and enter its alt text.' : 'Upload a main product image and enter its alt text.');
      return;
    }
    if (!blog && !form.descriptionHtml.trim()) { setError('Enter the full product description.'); return; }
    if (blog && !form.body.trim()) { setError('Enter post content.'); return; }
    setError(''); setBusy(true);
    try {
      const payload = { ...pricing(form), slug: form.slug || slugify(form.title),
        tags: Array.isArray(form.tags) ? form.tags : form.tags.split(',').map(tag => tag.trim()).filter(Boolean),
        gallery: form.gallery.filter(row => row.image),
        dimensions: Object.fromEntries(Object.entries(form.dimensions || {}).map(([key, value]) => [key, value == null || value === '' ? null : Number(value)])),
        variants: form.variants.map(pricing), originalRevision: item.inventoryRevision || 0,
        bodyFormat: 'html',
        weightGrams: form.weightGrams === '' || form.weightGrams == null ? null : Number(form.weightGrams)
      };
      close(await api(`/admin/${type}${item._id ? '/' + item._id : ''}`, item._id ? 'PUT' : 'POST', payload));
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  return <>
    <header className="heading"><div><p className="eyebrow">Store workspace</p><h1>{item._id ? 'Edit' : 'New'} {blog ? 'post' : 'product'}</h1></div>
      <button className="outline" disabled={busy} onClick={() => close()}>Back to list</button></header>
    {error && <p className="notice error" role="alert">{error}</p>}
    <form className="entry-form" onSubmit={save}>
      <fieldset className="entry-columns" disabled={busy}>
        <div className="entry-stack">
          <section className="panel"><h2>{blog ? 'Article' : 'Product details'}</h2>
            <label>Title<input required maxLength={120} value={form.title} onChange={event => field('title', event.target.value)} /></label>
            <label>URL slug<input pattern="[a-z0-9]+(-[a-z0-9]+)*" maxLength={120} placeholder={slugify(form.title) || 'generated-from-title'} value={form.slug} onChange={event => field('slug', event.target.value)} /></label>
            {blog ? <>
              <label>Excerpt<textarea required rows={3} maxLength={400} value={form.excerpt} onChange={event => field('excerpt', event.target.value)} /></label>
              <RichText item={item} api={api} disabled={busy} onUpload={onUpload} onChange={value => field('body', value)} />
            </> : <>
              <h3>Short description</h3>
              <RichText label="Short description" item={{ bodyFormat: 'html', body: item.shortDescriptionHtml || '' }} api={api} disabled={busy} onUpload={onUpload} onChange={value => field('shortDescriptionHtml', value)} />
              <h3>Full description</h3>
              <RichText label="Full description" item={{ bodyFormat: item.descriptionHtml ? 'html' : 'markdown', body: item.descriptionHtml || item.description || '' }}
                api={api} disabled={busy} onUpload={onUpload} onChange={value => field('descriptionHtml', value)} />
            </>}
          </section>
          {!blog && <section className="panel"><h2><Package size={21} aria-hidden="true" /> Pricing and variants</h2>
            <label>SKU<input required maxLength={80} value={form.sku} onChange={event => field('sku', event.target.value)} /></label>
            <label>Barcode / GTIN<input maxLength={40} value={form.barcode} onChange={event => field('barcode', event.target.value)} /></label>
            {!form.variants.length && <PricingFields value={form} onChange={field} />}
            {form.variants.map((row, index) => <section className="variant-editor" key={row.id} aria-label={`Variant ${index + 1}`}>
              <div className="editor-toolbar"><h3>Variant {index + 1}</h3><button type="button" className="text danger" onClick={() => field('variants', form.variants.filter(value => value.id !== row.id))}>Remove variant</button></div>
              <div className="form-pair">{[['color', 'Color'], ['size', 'Size'], ['model', 'Compatible model'], ['sku', 'Variant SKU']].map(([key, label]) =>
                <label key={key}>{label}<input maxLength={key === 'model' ? 100 : key === 'sku' ? 80 : 60} required={key === 'sku'} value={row[key]} onChange={event => updateVariant(row.id, key, event.target.value)} /></label>)}</div>
              <PricingFields value={row} onChange={(key, value) => updateVariant(row.id, key, value)} />
            </section>)}
            <button type="button" className="outline" disabled={form.variants.length >= 50} onClick={() => field('variants', [...form.variants, { ...variantDefaults, id: crypto.randomUUID(), price: form.price }])}>Add variant</button>
          </section>}
          <section className="panel"><h2>Media</h2>
            <MediaPicker api={api} onUpload={onUpload} label={blog ? 'Featured image' : 'Main product image'} value={form.image} alt={form.imageAlt} onChange={setCover} requireAlt={Boolean(form.image && (form.image !== item.image || item.imageAlt))} />
            {!blog && <div className="gallery-editor">
              <label className="bulk-upload"><ImagePlus size={22} aria-hidden="true" /> Upload product images together
                <input type="file" accept={fileTypes} multiple onChange={uploadGallery} disabled={uploads > 0 || (form.image && form.gallery.length >= 4)} />
                <small>The first image becomes the cover if there is no cover yet. Add alt text after upload.</small>
              </label>
              <div className="gallery-slots">{form.gallery.map((row, index) => <div className="gallery-tile" key={row.image}>
                <img src={row.image} alt={row.alt || ''} />
                <label>Image {index + 1} alt text<input required maxLength={180} value={row.alt} onChange={e => updateGallery(row.image, { alt: e.target.value })} /></label>
                <div className="actions">
                  <button type="button" className="outline icon-button" aria-label="Move image earlier" disabled={index === 0} onClick={() => moveGallery(index, -1)}><ArrowUp size={16} /></button>
                  <button type="button" className="outline icon-button" aria-label="Move image later" disabled={index === form.gallery.length - 1} onClick={() => moveGallery(index, 1)}><ArrowDown size={16} /></button>
                  <button type="button" className="text danger" onClick={() => field('gallery', form.gallery.filter(value => value.image !== row.image))}>Remove</button>
                </div>
              </div>)}</div>
            </div>}
          </section>
          {!blog && <section className="panel"><h2>Product attributes</h2>
            {form.specifications.map((spec, index) => <div className="spec-form" key={index}>
              {['name', 'value'].map(key => <label key={key}>Attribute {key}<input required value={spec[key]} maxLength={key === 'name' ? 80 : 300}
                onChange={event => field('specifications', form.specifications.map((row, i) => i === index ? { ...row, [key]: event.target.value } : row))} /></label>)}
              <button type="button" className="text danger" onClick={() => field('specifications', form.specifications.filter((_, i) => i !== index))}>Remove</button>
            </div>)}
            <button type="button" className="outline" disabled={form.specifications.length >= 20}
              onClick={() => field('specifications', [...form.specifications, { name: '', value: '' }])}>Add attribute</button>
            <label className="purchase-note">Purchase note<textarea rows={3} maxLength={1000} value={form.purchaseNote} onChange={event => field('purchaseNote', event.target.value)} /></label>
          </section>}
        </div>
        <aside className="entry-stack">
          <section className="panel"><h2>{blog ? 'Publishing' : 'Organization'}</h2>
            <label>Status<select value={form.status} onChange={event => field('status', event.target.value)}>
              <option value="draft">Draft</option>
              {blog ? <><option value="published">Published</option><option value="scheduled">Scheduled</option></> : <option value="active">Active</option>}
            </select></label>
            {blog && form.status === 'scheduled' && <>
              <label>Publish date and time<input type="datetime-local" required value={form.scheduleLocal} onChange={event => field('scheduleLocal', event.target.value)} /></label>
              <label>Time zone<select value={form.publishZone} onChange={event => field('publishZone', event.target.value)}>{zones.map(zone => <option key={zone}>{zone}</option>)}</select></label>
            </>}
            <label>Category<input required maxLength={60} value={form.category} onChange={event => field('category', event.target.value)} /></label>
            {blog ? <label>Author<input required maxLength={80} value={form.author} onChange={event => field('author', event.target.value)} /></label> : <>
              <label className="inline"><input type="checkbox" checked={form.featured} onChange={event => field('featured', event.target.checked)} /> Feature product in the shop</label>
              <label>Product type<input required maxLength={60} value={form.productType} onChange={event => field('productType', event.target.value)} /></label>
              <label>Brand / vendor<input required maxLength={80} value={form.vendor} onChange={event => field('vendor', event.target.value)} /></label>
            </>}
            <label>Tags (comma-separated)<input value={Array.isArray(form.tags) ? form.tags.join(', ') : form.tags} onChange={event => field('tags', event.target.value)} /></label>
          </section>
          {blog ? <section className="panel"><h2>Related products</h2>
            {!loadedRelated ? <button type="button" className="outline" onClick={loadRelated}>Choose products{form.relatedProductIds.length ? ` (${form.relatedProductIds.length} selected)` : ''}</button> : <>
              <label>Find products<input value={productSearch} onChange={event => setProductSearch(event.target.value)} /></label>
              <div className="related-picker">{related.filter(product => form.relatedProductIds.includes(product._id) || product.title.toLowerCase().includes(productSearch.trim().toLowerCase()))
                .map(product => <label key={product._id} className="inline"><input type="checkbox" checked={form.relatedProductIds.includes(product._id)}
                  disabled={form.relatedProductIds.length >= 12 && !form.relatedProductIds.includes(product._id)}
                  onChange={event => field('relatedProductIds', event.target.checked ? [...form.relatedProductIds, product._id] : form.relatedProductIds.filter(id => id !== product._id))} /> {product.title}</label>)}</div>
              {!related.length && <p>No products yet.</p>}
            </>}
          </section> : <section className="panel"><h2>Shipping</h2>
            <label className="inline"><input type="checkbox" checked={form.requiresShipping} onChange={event => field('requiresShipping', event.target.checked)} /> Requires shipping</label>
            {form.requiresShipping && <><label>Weight (grams)<input type="number" min="0" max="1000000" value={form.weightGrams ?? ''} onChange={event => field('weightGrams', event.target.value)} /></label>
              <div className="form-pair">{['length', 'width', 'height'].map(key => <label key={key}>{key[0].toUpperCase()+key.slice(1)} (mm)
                <input type="number" min="1" max="100000" value={form.dimensions?.[key] ?? ''} onChange={event => field('dimensions', { ...form.dimensions, [key]: event.target.value })} /></label>)}</div></>}
          </section>}
          <section className="panel"><h2>Search listing</h2>
            <label>SEO title<input maxLength={70} value={form.seoTitle} onChange={event => field('seoTitle', event.target.value)} /></label>
            <label>Meta description<textarea maxLength={160} rows={4} value={form.seoDescription} onChange={event => field('seoDescription', event.target.value)} /></label>
          </section>
          <button className="entry-save" disabled={uploads > 0}><Save size={17} aria-hidden="true" /> {uploads > 0 ? 'Uploading…' : busy ? 'Saving…' : `Save ${blog ? 'post' : 'product'}`}</button>
        </aside>
      </fieldset>
    </form>
  </>;
}
