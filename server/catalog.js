import { DateTime, IANAZone } from 'luxon';
import sanitizeHtml from 'sanitize-html';

export function catalogFields({ field, fail, oid }) {
  const optional = (value, label, max) => field(value ?? '', label, max, 0);
  const mediaPath = /^\/media\/[a-f0-9]{24}$/;
  const imagePath = (value, required = false) => {
    if ((!value && !required)) return '';
    if (typeof value !== 'string' || !mediaPath.test(value)) fail(400, 'Upload a valid image.');
    return value;
  };
  const integer = (value, label, minimum, maximum) => {
    if (!Number.isSafeInteger(value) || value < minimum || value > maximum) fail(400, `Enter a valid ${label}.`);
    return value;
  };
  function priceFields(input) {
    const price = integer(input.price, 'price', 1, 100000000);
    const compareAt = input.compareAt == null ? null : integer(input.compareAt, 'compare-at price', price + 1, 100000000);
    const trackStock = input.trackStock !== false;
    const stock = trackStock ? integer(input.stock, 'stock quantity', 0, 1000000) : 0;
    return { price, compareAt, trackStock, stock, sku: optional(input.sku, 'SKU', 80) };
  }
  function variantsOf(input) {
    if (input == null) return [];
    if (!Array.isArray(input) || input.length > 50) fail(400, 'Use up to 50 variants per product.');
    const ids = new Set();
    const options = new Set();
    return input.map(row => {
      const { id } = row || {};
      if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id) || ids.has(id)) fail(400, 'Invalid or duplicate variant ID.');
      ids.add(id);
      const color = optional(row.color, 'Color', 60);
      const size = optional(row.size, 'Size', 60);
      const model = optional(row.model, 'Compatible model', 100);
      if (!color && !size && !model) fail(400, 'Enter a color, size, or compatible model for each variant.');
      const option = JSON.stringify([color, size, model].map(value => value.toLowerCase()));
      if (options.has(option)) fail(400, 'Two variants have the same options.');
      options.add(option);
      return { id, color, size, model, ...priceFields(row) };
    });
  }
  function tagsOf(input) {
    if (input == null) return [];
    if (!Array.isArray(input) || input.length > 30) fail(400, 'Use up to 30 tags.');
    return [...new Set(input.map(tag => field(tag, 'Tag', 40)))];
  }
  function schedule(input, previous) {
    const status = input.status;
    if (!['draft', 'published', 'scheduled'].includes(status)) fail(400, 'Select a valid publishing status.');
    const zone = input.publishZone || 'UTC';
    if (typeof zone !== 'string' || !IANAZone.isValidZone(zone)) fail(400, 'Select a valid publishing time zone.');
    if (status === 'draft') return { status, publishAt: null, publishZone: zone };
    if (status === 'published') {
      const existing = previous?.publishAt;
      return { status, publishAt: existing && +existing <= Date.now() ? existing : new Date(), publishZone: zone };
    }
    const localTime = input.scheduleLocal;
    const stamp = typeof localTime === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(localTime)
      ? DateTime.fromISO(localTime, { zone })
      : input.publishAt ? DateTime.fromISO(input.publishAt, { zone }) : null;
    if (!stamp?.isValid || (localTime && stamp.toFormat("yyyy-MM-dd'T'HH:mm") !== localTime) ||
      (localTime && stamp.getPossibleOffsets().length !== 1)) fail(400, 'Select a valid, unambiguous local publication time.');
    if (+stamp <= Date.now() && !(previous?.status === 'scheduled' && +previous.publishAt === +stamp)) {
      fail(400, 'Scheduled publication must be in the future.');
    }
    return { status, publishAt: stamp.toJSDate(), publishZone: zone };
  }

  function richText(value, label, max, required = false) {
    const source = field(value ?? '', label, max, required ? 1 : 0);
    const html = sanitizeHtml(source, {
      allowedTags: ['p', 'br', 'h2', 'h3', 'strong', 'em', 's', 'ul', 'ol', 'li', 'blockquote', 'hr', 'pre', 'code', 'a', 'img'],
      allowedAttributes: { a: ['href'], img: ['src', 'alt'], ol: ['start'] },
      allowedSchemes: ['http', 'https', 'mailto'], allowProtocolRelative: false,
      exclusiveFilter: frame => frame.tag === 'img' && (!mediaPath.test(frame.attribs.src || '') || !frame.attribs.alt?.trim())
    });
    const summary = sanitizeHtml(html.replace(/<\/(?:p|h[23]|li|blockquote)>/g, ' '), { allowedTags: [], allowedAttributes: {} }).replace(/&nbsp;/g, ' ').trim();
    if (required && !summary && !html.includes('<img')) fail(400, `Enter ${label.toLowerCase()}.`);
    return { html, summary };
  }

  return function entry(input, type, previous) {
    const title = field(input.title, 'Title', 120);
    const slug = field(input.slug, 'Slug', 120);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) fail(400, 'Use a URL slug such as my-new-item.');
    const image = imagePath(input.image);
    const imageAlt = optional(input.imageAlt, 'Featured image alt text', 180);
    if (image && !imageAlt && (image !== previous?.image || previous?.imageAlt)) fail(400, 'Enter alt text for the featured image.');
    const common = {
      title, slug, image, imageAlt, category: field(input.category, 'Category', 60),
      seoTitle: optional(input.seoTitle, 'SEO title', 70),
      seoDescription: optional(input.seoDescription, 'Meta description', 160), tags: tagsOf(input.tags), updatedAt: new Date()
    };
    if (type === 'products') {
      const variants = variantsOf(input.variants);
      const pricing = variants.length ? {
        price: Math.min(...variants.map(row => row.price)), compareAt: null, sku: optional(input.sku, 'Product SKU', 80),
        stock: variants.reduce((sum, row) => sum + row.stock, 0), trackStock: false
      } : priceFields(input);
      const productType = field(input.productType, 'Product type', 60);
      const vendor = field(input.vendor, 'Brand / vendor', 80);
      if (!pricing.sku || variants.some(row => !row.sku)) fail(400, 'Enter a SKU for the product and each variant.');
      const skuKeys = [pricing, ...variants].map(row => row.sku.toUpperCase()).filter(Boolean);
      if (new Set(skuKeys).size !== skuKeys.length) fail(400, 'Use a different SKU for each product and variant.');
      const gallery = input.gallery ?? [];
      if (!Array.isArray(gallery) || gallery.length > 4) fail(400, 'Use up to four gallery images.');
      const images = gallery.map(row => ({ image: imagePath(row?.image, true), alt: field(row?.alt, 'Gallery image alt text', 180) }));
      if (new Set([image, ...images.map(row => row.image)].filter(Boolean)).size !== images.length + Number(Boolean(image))) {
        fail(400, 'Use a different upload for each image.');
      }
      const altTexts = [imageAlt, ...images.map(row => row.alt)].filter(Boolean).map(alt => alt.toLowerCase());
      if (new Set(altTexts).size !== altTexts.length) fail(400, 'Write a different description for each product image.');
      const status = input.status ?? (input.active ? 'active' : 'draft');
      if (!['draft', 'active'].includes(status)) fail(400, 'Choose Draft or Active.');
      const requiresShipping = input.requiresShipping !== false;
      if (status === 'active' && (!image || !imageAlt)) fail(400, 'Active products need a main image and its alt text.');
      const full = input.descriptionHtml == null ? null : richText(input.descriptionHtml, 'Product description', 50000, true);
      const short = richText(input.shortDescriptionHtml, 'Short description', 12000);
      const dimensions = Object.fromEntries(['length', 'width', 'height'].map(key => [key,
        requiresShipping && input.dimensions?.[key] != null ? integer(input.dimensions[key], key + ' in millimetres', 1, 100000) : null]));
      const specs = input.specifications ?? [];
      if (!Array.isArray(specs) || specs.length > 20) fail(400, 'Use up to 20 product attributes.');
      return { ...common, ...pricing, variants, gallery: images, skuKeys, status, active: status === 'active',
        productType, vendor,
        requiresShipping, weightGrams: requiresShipping && input.weightGrams != null ? integer(input.weightGrams, 'weight in grams', 0, 1000000) : null,
        description: full ? full.summary.slice(0, 12000) : field(input.description, 'Description', 12000),
        descriptionHtml: full?.html || '', shortDescriptionHtml: short.html, featured: input.featured === true,
        dimensions, barcode: optional(input.barcode, 'Barcode / GTIN', 40), purchaseNote: optional(input.purchaseNote, 'Purchase note', 1000),
        specifications: specs.map(row => ({ name: field(row?.name, 'Attribute name', 80), value: field(row?.value, 'Attribute value', 300) }))
      };
    }

    const related = input.relatedProductIds ?? [];
    if (!Array.isArray(related) || related.length > 12) fail(400, 'Choose up to 12 related products.');
    const format = input.bodyFormat === 'html' ? 'html' : 'markdown';
    const source = field(input.body, 'Post content', 50000);
    const body = format === 'html' ? richText(source, 'Post content', 50000, true).html : source;
    const publication = schedule(input, previous);
    if (publication.status !== 'draft' && (!image || !imageAlt)) fail(400, 'Published and scheduled posts need a featured image and its alt text.');
    return { ...common, ...publication, body, bodyFormat: format,
      author: field(input.author, 'Author', 80), excerpt: field(input.excerpt, 'Excerpt', 400),
      relatedProductIds: [...new Set(related)].map(oid)
    };
  };
}
