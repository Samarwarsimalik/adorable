# Studio Store

A MERN ecommerce store with a public storefront, an integrated blog and separate customer and admin dashboards.

| Area | Features |
| --- | --- |
| Shop | Search, categories, product details, persistent bag, inventory-checked checkout and Stripe card payments |
| Journal | Public article listing, search, categories and individual articles |
| Customer | Email OTP registration and sign-in, profile editing, order history, shipment tracking, cancellation and return requests |
| Admin | Manage products, categories through product and post editors, image uploads, customer list, order fulfilment, pause/resume, return decisions and full refunds |
| Blog CMS | Create, edit and delete posts. Markdown formatting with preview, drafts, featured images and scheduled publishing |

The default store currency is INR. New orders use Stripe-hosted card checkout. The application starts with an empty catalog and journal so you can add your own content from the admin dashboard.

## Local setup in VS Code

Install Node.js 22.12 or later (Node 24 recommended), MongoDB Community Server and the MongoDB shell (mongosh). Open the extracted project directory in VS Code.

### 1. Start MongoDB

Run these commands in a terminal. Leave MongoDB running. If a local MongoDB service already owns port 27017, use a free port such as 27018 in the startup command, replica member address and `MONGO_URI`.

```powershell
mkdir mongo-data
mongod --dbpath mongo-data --bind_ip 127.0.0.1 --port 27017 --replSet rs0
```

In another terminal, initialize the single-node replica set once:

```powershell
mongosh "mongodb://127.0.0.1:27017/?directConnection=true" --eval 'rs.initiate({_id:"rs0",members:[{_id:0,host:"127.0.0.1:27017"}]})'
```

Wait until the member becomes PRIMARY before starting the app. MongoDB transactions keep orders, inventory and cancellation updates consistent. A local replica set provides transaction support with a single MongoDB process.

### 2. Configure email

```powershell
Copy-Item .env.example .env
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Paste the generated secret into `OTP_SECRET`. Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` and `MAIL_FROM` for the SMTP account sending verification emails. With Gmail SMTP, use the SMTP account address and an app password where the account supports it. Set `MAIL_FROM` to an authorized sender address. Port 587 uses STARTTLS. Port 465 uses implicit TLS. Keep the completed `.env` private.

### 3. Run the app

```powershell
npm ci
npm run build
npm start
```

Open [Studio Store](http://localhost:4000). For frontend development, leave the Express server running and open a second terminal with `npm run dev`. The Vite development proxy uses ports 5173 and 4000.

### 4. Enable your admin account

1. Open **Sign in**, create your account, and enter the six-digit email code.
2. In a separate terminal in the project folder, run the following with your verified email address.

```powershell
npm run admin -- you@example.com
```

3. Refresh the site and choose **Admin** in the navigation.
4. Create a product with stock and an uploaded image. To publish a blog post, open **Blog posts**, choose **New post**, and select **Publish now** or **Schedule** before saving.

Customer accounts cannot access admin routes. Orders belong to the signed-in account, stock is checked again at checkout, and a cancelled order restores stock to existing product records. A scheduled post becomes visible at its specified time on the next page request. Images accept JPEG, PNG or WebP files up to 3 MB and are stored in MongoDB.

### Project files

- `src/main.jsx` and `src/styles.css` contain the React storefront and dashboards.
- `server/index.js` contains the Express API and MongoDB collections.
- `server/admin.js` enables admin access for an existing verified account.

For public deployment, configure the HTTPS address as `APP_ORIGIN`, use an authenticated MongoDB replica set, and supply production SMTP credentials.

## Stripe setup and testing

For local development, put a Stripe sandbox secret key (`sk_test_...`) in `STRIPE_SECRET_KEY` and leave `STRIPE_WEBHOOK_SECRET` blank. Restart Express after editing `.env`. The app checks Stripe when the customer returns from checkout and periodically reconciles pending checkouts and refunds while the server is running. No Stripe CLI is needed. Customers can also use **Refresh payment status** on their order.

To use webhooks on a deployed HTTPS site, configure a **Snapshot** event destination in Stripe Workbench at `https://your-domain/api/stripe/webhook`. Select `checkout.session.completed`, `checkout.session.expired`, `refund.created`, `refund.updated`, and `refund.failed`. Set `APP_ORIGIN` to the deployed HTTPS origin and `STRIPE_WEBHOOK_SECRET` to the signing secret for that endpoint. For optional webhook testing on localhost, the Stripe CLI can forward the same events to `http://localhost:4000/api/stripe/webhook`.

### Test an order

1. Add a priced product with stock, sign in as a customer, and place a test order with card `4242 4242 4242 4242`, a future expiry and any three-digit CVC. Verify the paid order in both dashboards. Checkout reserves stock and Stripe confirms payment before fulfilment starts. An expired checkout releases stock. Customers can resume an open checkout from the account page.
2. In Admin → Orders, pause or resume a paid order before shipping. Mark an order shipped with the carrier and tracking reference. After delivery, the customer can request a return within `RETURN_WINDOW_DAYS` (default 14 days).
3. Approve a return with instructions, or reject it with a reason. The customer can add the return shipment's tracking reference. When the full order comes back, select **Mark received and refund**. Indicate whether the items can go back into stock. Paid pre-shipment cancellations also request a full refund. The order displays the latest refund status from Stripe.

Returns and refunds cover the entire order. Return shipping is arranged through the instructions you enter in the admin dashboard. Refunds initiated in the app use Stripe and go through the original card payment. The app runs on the same MERN stack and does not need Docker.

References: [Stripe hosted Checkout](https://docs.stripe.com/checkout/fulfillment.md?ui=full-page), [webhooks](https://docs.stripe.com/webhooks), [test cards](https://docs.stripe.com/testing), and [refunds](https://docs.stripe.com/refunds).

## Catalog, journal and dashboard

- **Products** supports a vendor, product type, category, tags, SKU, INR selling and compare-at prices, stock tracking, a featured image plus four gallery images, shipping weight and per-page SEO. Option rows can contain color, size and compatible model alongside their own SKU, price and inventory. Checkout uses the selected variant's current price and stock, and cancelled or restocked orders restore that variant's inventory. New uploaded covers and gallery images accept distinct alt text. Draft products are hidden from the public catalog.
- **Blog posts** supports a visual editor with H2/H3 headings, lists, links and inline uploaded images with alt text. Set an author, excerpt, category, tags, SEO details and up to 12 related products. Set a date, time and IANA time zone to schedule publication. Existing Markdown articles remain readable and open in the visual editor for editing.
- **Overview** shows seven-, 30- or 90-day sales and order figures from MongoDB, alongside active inventory, low-stock options and order statuses. Sales are recorded by Stripe payment date and refunds by refund completion date in India Standard Time. Inventory figures count tracked sellable options with five units or fewer as low stock. Draft products do not count toward active inventory.

### Updating an existing installation

Stop the old Node server, extract this version to a separate folder and copy your existing `.env` into the new `studio-store` directory. Keep MongoDB running from its original data directory. From the new project directory run `npm ci`, `npm run build`, then `npm start`. Connect using the same `MONGO_URI` and `MONGO_DB` to retain your users, orders, products and posts.

## Account and email update

- New customers verify their email and set a password of 12–128 characters. Existing accounts use **Forgot password?** once to set a password with an email code. This preserves their profile, orders and roles. Resetting a password invalidates old login sessions.
- Customers can upload a profile photo and save one delivery address under **My account**. Checkout suggests that address and lets customers edit it for each order.
- The app queues customer emails for verified payments, fulfillment changes, delivery, cancellation, returns and refunds. Email sending requires the existing SMTP configuration and the server must be running. New product emails go to customers who turned on **Email me when new products launch** before publication. Re-publishing the same product does not launch a new campaign.
- Product validation covers title, description, category, product type, brand, SKU, variant prices and SKU, and tracked inventory. Active products require a main image with alt text. Blog posts require title, category, author, excerpt and content. Published or scheduled posts require a featured image with alt text. Compare-at pricing, extra images, tags and SEO metadata are optional.
- Copy your existing configuration into a private `.env` in this version. Keep `MONGO_URI` and `MONGO_DB` pointed at the same database to retain your existing store data.

## Product editor and profile upgrade

- Use the visual **Short description** and **Full description** editors for headings, lists, links, and images. Existing plain descriptions open in the full editor. Product attributes, barcode, package dimensions, featured placement, and purchase notes are available alongside existing catalog settings. Purchase notes are included in the order confirmation.
- **Upload product images together** accepts up to five images when there is no cover. The first successful file becomes the cover. Add alt text for each image and reorder gallery images using the arrow buttons.
- **My account** and **Admin → Admin profile** share photo, optional date of birth, delivery address and email preferences. Change a password with the existing password, or reset via email OTP. Changing a password keeps the current session and invalidates older sessions. An OTP reset signs out all sessions.
