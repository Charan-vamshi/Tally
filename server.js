const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const PORT = process.env.PORT || 8000;
const DATABASE_URL = process.env.DATABASE_URL;
const OWNER_EMAIL = 'saicharanreddy344@gmail.com';
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '547580211224-v0sqogmckfo3sksg4l333sjbo921qiu5.apps.googleusercontent.com';

let pool = null;
if (DATABASE_URL) {
  pool = new Pool({
    connectionString: DATABASE_URL,
    ssl: { rejectUnauthorized: false }
  });

  pool.on('connect', (client) => {
    client.query("SET timezone = 'Asia/Kolkata';");
  });
}

// Auto-create database tables on start
async function initDatabase() {
  if (!pool) return;
  try {
    const client = await pool.connect();
    await client.query("SET timezone = 'Asia/Kolkata';");
    console.log('Connected to PostgreSQL (Timezone: Asia/Kolkata).');
    
    await client.query(`
      CREATE TABLE IF NOT EXISTS products (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        category VARCHAR(100) NOT NULL,
        unit VARCHAR(50) NOT NULL,
        hsn VARCHAR(50) NOT NULL,
        gst INT NOT NULL,
        purchase_price NUMERIC(10, 2) NOT NULL,
        price NUMERIC(10, 2) NOT NULL,
        stock INT NOT NULL DEFAULT 0,
        vendor_id INT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS farmers (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        village VARCHAR(150),
        phone VARCHAR(50),
        outstanding NUMERIC(12, 2) DEFAULT 0,
        last_tx VARCHAR(255),
        vendor_id INT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS invoices (
        id SERIAL PRIMARY KEY,
        invoice_no VARCHAR(100) UNIQUE NOT NULL,
        customer_type VARCHAR(50) NOT NULL,
        customer_name VARCHAR(255) NOT NULL,
        customer_phone VARCHAR(50),
        payment_mode VARCHAR(50) NOT NULL,
        subtotal NUMERIC(12, 2) NOT NULL,
        cgst NUMERIC(12, 2) NOT NULL,
        sgst NUMERIC(12, 2) NOT NULL,
        grand_total NUMERIC(12, 2) NOT NULL,
        items JSONB NOT NULL,
        status VARCHAR(50) DEFAULT 'ACTIVE',
        vendor_id INT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS managers (
        id SERIAL PRIMARY KEY,
        email VARCHAR(255) UNIQUE NOT NULL,
        name VARCHAR(255),
        shop_name VARCHAR(255),
        tagline VARCHAR(255),
        gstin VARCHAR(100),
        address TEXT,
        phone VARCHAR(50),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      ALTER TABLE managers ADD COLUMN IF NOT EXISTS shop_name VARCHAR(255);
      ALTER TABLE managers ADD COLUMN IF NOT EXISTS tagline VARCHAR(255);
      ALTER TABLE managers ADD COLUMN IF NOT EXISTS gstin VARCHAR(100);
      ALTER TABLE managers ADD COLUMN IF NOT EXISTS address TEXT;
      ALTER TABLE managers ADD COLUMN IF NOT EXISTS phone VARCHAR(50);

      ALTER TABLE managers ALTER COLUMN shop_name DROP DEFAULT;
      ALTER TABLE managers ALTER COLUMN tagline DROP DEFAULT;
      ALTER TABLE managers ALTER COLUMN gstin DROP DEFAULT;
      ALTER TABLE managers ALTER COLUMN address DROP DEFAULT;
      ALTER TABLE managers ALTER COLUMN phone DROP DEFAULT;

      -- Reset accidental Dattareya branding on any newly created independent vendor
      UPDATE managers 
      SET shop_name = CONCAT(COALESCE(name, 'Store'), '''s Store'),
          tagline = 'Retail & Khata Counter',
          gstin = '',
          address = '',
          phone = ''
      WHERE shop_name = 'Dattareya Enterprises' 
        AND LOWER(email) != 'saicharanreddy344@gmail.com'
        AND LOWER(COALESCE(name, '')) NOT LIKE '%dattareya%';

      ALTER TABLE products ADD COLUMN IF NOT EXISTS vendor_id INT;
      ALTER TABLE farmers ADD COLUMN IF NOT EXISTS vendor_id INT;
      ALTER TABLE invoices ADD COLUMN IF NOT EXISTS vendor_id INT;
      ALTER TABLE invoices ADD COLUMN IF NOT EXISTS status VARCHAR(50) DEFAULT 'ACTIVE';
      UPDATE invoices SET status = 'ACTIVE' WHERE status IS NULL;

      -- Assign legacy unassigned day-1 records exclusively to Vendor 1 so they never leak to new vendors
      UPDATE products SET vendor_id = 1 WHERE vendor_id IS NULL;
      UPDATE farmers SET vendor_id = 1 WHERE vendor_id IS NULL;
      UPDATE invoices SET vendor_id = 1 WHERE vendor_id IS NULL;

      -- Farmer Ledger Repayments Table
      CREATE TABLE IF NOT EXISTS farmer_payments (
        id SERIAL PRIMARY KEY,
        farmer_id INT NOT NULL,
        amount NUMERIC(10, 2) NOT NULL,
        payment_mode VARCHAR(50) DEFAULT 'Cash',
        notes TEXT,
        vendor_id INT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
      ALTER TABLE farmer_payments ADD COLUMN IF NOT EXISTS vendor_id INT;

      -- Allow each vendor to have their own sequential series (INV-001, etc.)
      ALTER TABLE invoices DROP CONSTRAINT IF EXISTS invoices_invoice_no_key;

      -- Companies Master Directory per vendor
      CREATE TABLE IF NOT EXISTS companies (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        code VARCHAR(10) NOT NULL,
        vendor_id INT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(vendor_id, code)
      );

      -- Stock Adjustments Log (Damage, loss, leakage, audit)
      CREATE TABLE IF NOT EXISTS stock_adjustments (
        id SERIAL PRIMARY KEY,
        product_id INT NOT NULL,
        qty INT NOT NULL,
        reason VARCHAR(255) NOT NULL,
        vendor_id INT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      -- FIFO Stock Cost Batches
      CREATE TABLE IF NOT EXISTS stock_batches (
        id SERIAL PRIMARY KEY,
        product_id INT NOT NULL,
        remaining_qty INT NOT NULL DEFAULT 0,
        cost_price NUMERIC(10, 2) NOT NULL DEFAULT 0,
        vendor_id INT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      -- Store Reminders per vendor
      CREATE TABLE IF NOT EXISTS reminders (
        id SERIAL PRIMARY KEY,
        text TEXT NOT NULL,
        due_date DATE NOT NULL,
        is_done BOOLEAN DEFAULT FALSE,
        vendor_id INT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      ALTER TABLE products ADD COLUMN IF NOT EXISTS company_id INT;
      ALTER TABLE products ADD COLUMN IF NOT EXISTS company_code VARCHAR(10);

      CREATE TABLE IF NOT EXISTS system_migrations (
        key VARCHAR(100) PRIMARY KEY,
        applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // One-time clean renumbering of existing test invoices starting from INV-001 per store in chronological order
    const migCheck = await client.query("SELECT key FROM system_migrations WHERE key = 'renumber_test_invoices_inv_001'");
    if (migCheck.rows.length === 0) {
      await client.query(`
        WITH numbered AS (
          SELECT id, ROW_NUMBER() OVER (PARTITION BY COALESCE(vendor_id, 1) ORDER BY id ASC) as seq
          FROM invoices
        )
        UPDATE invoices
        SET invoice_no = 'INV-' || LPAD(numbered.seq::text, 3, '0')
        FROM numbered
        WHERE invoices.id = numbered.id
      `);
      await client.query("INSERT INTO system_migrations (key) VALUES ('renumber_test_invoices_inv_001')");
      console.log('Successfully renumbered existing test invoices starting from INV-001 per vendor.');
    }

    // One-time clean wipe of test data: bills, products/stock, farmers, khata payments
    const wipeCheck = await client.query("SELECT key FROM system_migrations WHERE key = 'wipe_test_data_clean_slate_20261130'");
    if (wipeCheck.rows.length === 0) {
      await client.query("DELETE FROM invoices");
      await client.query("DELETE FROM farmer_payments");
      await client.query("DELETE FROM farmers");
      await client.query("DELETE FROM products");
      await client.query("INSERT INTO system_migrations (key) VALUES ('wipe_test_data_clean_slate_20261130')");
      console.log('Successfully wiped old test invoices, products, farmers, and payments for clean slate.');
    }

    const wipeCompCheck = await client.query("SELECT key FROM system_migrations WHERE key = 'wipe_test_companies_clean_slate'");
    if (wipeCompCheck.rows.length === 0) {
      await client.query("DELETE FROM companies");
      await client.query("INSERT INTO system_migrations (key) VALUES ('wipe_test_companies_clean_slate')");
    }

    const wipeStockBillsCheck = await client.query("SELECT key FROM system_migrations WHERE key = 'wipe_stocks_and_bills_20261202'");
    if (wipeStockBillsCheck.rows.length === 0) {
      await client.query("DELETE FROM invoices");
      await client.query("DELETE FROM stock_adjustments");
      await client.query("DELETE FROM products");
      await client.query("INSERT INTO system_migrations (key) VALUES ('wipe_stocks_and_bills_20261202')");
      console.log('Successfully wiped all stocks, stock adjustments, and bills across all accounts.');
    }

    // Backfill FIFO batches for any existing stock that has no batch rows yet
    await client.query(`
      INSERT INTO stock_batches (product_id, remaining_qty, cost_price, vendor_id)
      SELECT p.id, p.stock, COALESCE(p.purchase_price, 0), COALESCE(p.vendor_id, 1)
      FROM products p
      WHERE p.stock > 0
        AND NOT EXISTS (SELECT 1 FROM stock_batches sb WHERE sb.product_id = p.id)
    `);
    await client.query("CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_vendor_invoice_no ON invoices (vendor_id, invoice_no)");

    client.release();
    console.log('Database tables & multi-tenant partitions ready.');
  } catch (err) {
    console.error('Database initialization error:', err.message);
  }
}

initDatabase();

// Consume FIFO batches oldest-first and return total cost for the consumed qty
async function consumeFifoBatches(db, productId, qtyNeeded, fallbackCp, vendorId) {
  let remainingToTake = parseInt(qtyNeeded || 0, 10);
  if (remainingToTake <= 0) return 0;

  const batchesRes = await db.query(
    'SELECT id, remaining_qty, cost_price FROM stock_batches WHERE product_id = $1 AND vendor_id = $2 AND remaining_qty > 0 ORDER BY created_at ASC, id ASC',
    [productId, vendorId]
  );

  let totalCost = 0;
  for (const batch of batchesRes.rows) {
    if (remainingToTake <= 0) break;
    const take = Math.min(remainingToTake, batch.remaining_qty);
    totalCost += take * parseFloat(batch.cost_price || 0);
    await db.query('UPDATE stock_batches SET remaining_qty = remaining_qty - $1 WHERE id = $2', [take, batch.id]);
    remainingToTake -= take;
  }

  if (remainingToTake > 0) {
    totalCost += remainingToTake * parseFloat(fallbackCp || 0);
  }
  return parseFloat(totalCost.toFixed(2));
}

// Helper to parse JSON body
function getBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', chunk => { body += chunk.toString(); });
    req.on('end', () => {
      try { resolve(JSON.parse(body)); }
      catch { resolve({}); }
    });
  });
}

// Cryptographically verify Google ID Token directly with Google servers
function verifyGoogleToken(idToken) {
  return new Promise((resolve) => {
    if (!idToken) return resolve(null);
    const url = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`;
    https.get(url, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          const payload = JSON.parse(data);
          // Check that email exists, is verified by Google, and audience matches our client ID
          if (payload.email && (payload.email_verified === 'true' || payload.email_verified === true)) {
            if (payload.aud === GOOGLE_CLIENT_ID) {
              return resolve(payload);
            }
          }
          resolve(null);
        } catch(e) {
          resolve(null);
        }
      });
    }).on('error', () => resolve(null));
  });
}

const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url, `http://${req.headers.host}`);
  const pathname = parsedUrl.pathname;

  const sendJson = (data, status = 200) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };

  if (pathname === '/favicon.ico') {
    res.writeHead(204);
    return res.end();
  }

  // Extract Vendor ID from header or query for multi-tenant data isolation
  const getVendorId = () => {
    return parseInt(req.headers['x-vendor-id'] || parsedUrl.searchParams.get('vendor_id') || 0);
  };

  // --- CRYPTOGRAPHIC AUTH & RBAC CHECK ---
  if (pathname === '/api/auth/check' && req.method === 'POST') {
    const b = await getBody(req);
    let email = '';
    let name = '';
    let picture = '';

    // If ID token provided, verify cryptographically with Google
    if (b.credential) {
      const verified = await verifyGoogleToken(b.credential);
      if (!verified) {
        return sendJson({ authorized: false, error: 'Cryptographic signature verification failed with Google' }, 401);
      }
      email = (verified.email || '').toLowerCase().trim();
      name = verified.name || verified.given_name || 'User';
      picture = verified.picture || '';
    } else if (b.email) {
      email = (b.email || '').trim().toLowerCase();
    }

    if (!email) return sendJson({ authorized: false, error: 'No valid authentication token provided' }, 400);

    // 1. Is Super Owner?
    if (email === OWNER_EMAIL.toLowerCase()) {
      return sendJson({
        authorized: true,
        role: 'OWNER',
        email,
        vendorId: 0,
        name: 'Cherry',
        picture,
        shopName: 'PaaS Platform Owner'
      });
    }

    // 2. Is Approved Manager / Vendor?
    if (pool) {
      const mgrRes = await pool.query('SELECT * FROM managers WHERE LOWER(email) = $1', [email]);
      if (mgrRes.rows.length > 0) {
        const mgr = mgrRes.rows[0];
        const defaultShop = mgr.name ? `${mgr.name}'s Store` : 'Store Counter';
        return sendJson({
          authorized: true,
          role: 'MANAGER',
          email,
          vendorId: mgr.id,
          name: mgr.name || name,
          picture,
          shopName: mgr.shop_name || defaultShop,
          tagline: mgr.tagline || 'Retail & Khata Counter',
          gstin: mgr.gstin || '',
          address: mgr.address || '',
          phone: mgr.phone || ''
        });
      }
    }

    // 3. Unauthorized
    return sendJson({ authorized: false, error: 'Unauthorized email account' }, 403);
  }

  // --- VENDOR SHOP PROFILE & SETTINGS ---
  if (pathname === '/api/vendor/profile' && req.method === 'GET') {
    if (!pool) return sendJson({ error: 'DB not connected' }, 500);
    const vId = getVendorId();
    if (vId <= 0) {
      return sendJson({
        shop_name: 'Store Counter',
        tagline: 'Retail & Khata Counter',
        gstin: '',
        address: '',
        phone: ''
      });
    }
    const r = await pool.query('SELECT id, email, name, shop_name, tagline, gstin, address, phone FROM managers WHERE id = $1', [vId]);
    if (r.rows.length === 0) return sendJson({ error: 'Vendor not found' }, 404);
    return sendJson(r.rows[0]);
  }

  if (pathname === '/api/vendor/profile' && (req.method === 'PUT' || req.method === 'POST')) {
    if (!pool) return sendJson({ error: 'DB not connected' }, 500);
    const vId = getVendorId();
    if (vId <= 0) return sendJson({ error: 'Vendor ID required to update profile' }, 400);
    const b = await getBody(req);
    const r = await pool.query(`
      UPDATE managers 
      SET shop_name = $1, tagline = $2, gstin = $3, address = $4, phone = $5, name = COALESCE($6, name)
      WHERE id = $7 
      RETURNING id, email, name, shop_name, tagline, gstin, address, phone
    `, [
      b.shopName || 'Store Counter',
      b.tagline || '',
      b.gstin || '',
      b.address || '',
      b.phone || '',
      b.name || null,
      vId
    ]);
    return sendJson(r.rows[0]);
  }

  // --- MANAGER MANAGEMENT (OWNER ONLY) ---
  if (pathname === '/api/managers' && req.method === 'GET') {
    if (!pool) return sendJson([]);
    const r = await pool.query('SELECT id, email, name, shop_name, gstin, phone, created_at FROM managers ORDER BY id DESC');
    return sendJson(r.rows);
  }

  if (pathname === '/api/managers' && req.method === 'POST') {
    if (!pool) return sendJson({ error: 'DB not connected' }, 500);
    const b = await getBody(req);
    const email = (b.email || '').trim().toLowerCase();
    const name = (b.name || '').trim() || 'Store Vendor';
    const shopName = (b.shopName || '').trim() || `${name}'s Store`;
    if (!email) return sendJson({ error: 'Email is required' }, 400);

    try {
      const r = await pool.query(`
        INSERT INTO managers (email, name, shop_name) 
        VALUES ($1, $2, $3) 
        ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name, shop_name = EXCLUDED.shop_name
        RETURNING *
      `, [email, name, shopName]);
      return sendJson(r.rows[0], 201);
    } catch (err) {
      return sendJson({ error: err.message }, 500);
    }
  }

  if (pathname.match(/^\/api\/managers\/(\d+)$/) && req.method === 'DELETE') {
    if (!pool) return sendJson({ error: 'DB not connected' }, 500);
    const id = pathname.split('/')[3];
    await pool.query('DELETE FROM managers WHERE id = $1', [id]);
    return sendJson({ success: true });
  }

  // Health / Connection Check
  if (pathname === '/api/health') {
    if (!pool) return sendJson({ status: 'warning', database: 'No DATABASE_URL configured' });
    try {
      const dbRes = await pool.query('SELECT NOW() as db_time, current_database() as db_name;');
      return sendJson({
        status: 'ok',
        database: 'Connected to PostgreSQL Database',
        database_name: dbRes.rows[0].db_name,
        database_time: dbRes.rows[0].db_time
      });
    } catch (err) {
      return sendJson({ status: 'error', database: 'Connection Failed: ' + err.message }, 500);
    }
  }

  // GET Companies (Scoped to current vendor)
  if (pathname === '/api/companies' && req.method === 'GET') {
    if (!pool) return sendJson([]);
    const vId = getVendorId();
    const effectiveVendor = vId > 0 ? vId : 1;
    const r = await pool.query('SELECT id, name, code, created_at FROM companies WHERE vendor_id = $1 ORDER BY name ASC', [effectiveVendor]);
    return sendJson(r.rows);
  }

  // POST Create Company
  if (pathname === '/api/companies' && req.method === 'POST') {
    if (!pool) return sendJson({ error: 'DB not connected' }, 500);
    const vId = getVendorId();
    const effectiveVendor = vId > 0 ? vId : 1;
    const b = await getBody(req);
    const name = (b.name || '').trim();
    const code = (b.code || '').trim().toUpperCase();

    if (!name || !code) {
      return sendJson({ error: 'Company name and short code are required' }, 400);
    }
    if (code.length < 2 || code.length > 5) {
      return sendJson({ error: 'Company code must be 2 to 5 letters long (e.g. PJ, CR, BY)' }, 400);
    }

    try {
      const r = await pool.query(
        'INSERT INTO companies (name, code, vendor_id) VALUES ($1, $2, $3) RETURNING *',
        [name, code, effectiveVendor]
      );
      return sendJson(r.rows[0], 201);
    } catch (err) {
      if (err.code === '23505') {
        return sendJson({ error: `Company code "${code}" already exists in your store. Please use a unique code.` }, 409);
      }
      return sendJson({ error: err.message }, 500);
    }
  }

  // DELETE Company (Blocked if any products or bills use it)
  if (pathname.match(/^\/api\/companies\/(\d+)$/) && req.method === 'DELETE') {
    if (!pool) return sendJson({ error: 'DB not connected' }, 500);
    const vId = getVendorId();
    const effectiveVendor = vId > 0 ? vId : 1;
    const id = pathname.split('/')[3];

    const compRes = await pool.query('SELECT id, name, code FROM companies WHERE id = $1 AND vendor_id = $2', [id, effectiveVendor]);
    if (compRes.rows.length === 0) return sendJson({ error: 'Company not found' }, 404);
    const comp = compRes.rows[0];

    const prodCheck = await pool.query(
      "SELECT COUNT(*)::int AS cnt FROM products WHERE vendor_id = $1 AND (company_id = $2 OR UPPER(COALESCE(company_code, '')) = UPPER($3))",
      [effectiveVendor, comp.id, comp.code]
    );
    const invCheck = await pool.query(
      "SELECT COUNT(*)::int AS cnt FROM invoices WHERE vendor_id = $1 AND EXISTS (SELECT 1 FROM jsonb_array_elements(items) elem WHERE UPPER(COALESCE(elem->>'name', '')) LIKE '% - ' || UPPER($2))",
      [effectiveVendor, comp.code]
    );

    const prodCount = prodCheck.rows[0].cnt;
    const invCount = invCheck.rows[0].cnt;
    if (prodCount > 0 || invCount > 0) {
      return sendJson({
        error: `Cannot delete "${comp.name}" (${comp.code}): used by ${prodCount} product(s) and ${invCount} bill(s).`
      }, 409);
    }

    await pool.query('DELETE FROM companies WHERE id = $1 AND vendor_id = $2', [id, effectiveVendor]);
    return sendJson({ success: true, deleted: comp });
  }

  // GET Reminders (Scoped to current vendor)
  if (pathname === '/api/reminders' && req.method === 'GET') {
    if (!pool) return sendJson([]);
    const vId = getVendorId();
    const effectiveVendor = vId > 0 ? vId : 1;
    const r = await pool.query(
      "SELECT id, text, TO_CHAR(due_date, 'YYYY-MM-DD') as \"dueDate\", is_done as \"isDone\", created_at FROM reminders WHERE vendor_id = $1 ORDER BY is_done ASC, due_date ASC, id DESC",
      [effectiveVendor]
    );
    return sendJson(r.rows);
  }

  // POST Create Reminder
  if (pathname === '/api/reminders' && req.method === 'POST') {
    if (!pool) return sendJson({ error: 'DB not connected' }, 500);
    const vId = getVendorId();
    const effectiveVendor = vId > 0 ? vId : 1;
    const b = await getBody(req);
    const text = (b.text || '').trim();
    const dueDate = (b.dueDate || '').trim();

    if (!text) return sendJson({ error: 'Reminder note is required' }, 400);
    if (!dueDate) return sendJson({ error: 'Due date is required' }, 400);

    const r = await pool.query(
      "INSERT INTO reminders (text, due_date, vendor_id) VALUES ($1, $2, $3) RETURNING id, text, TO_CHAR(due_date, 'YYYY-MM-DD') as \"dueDate\", is_done as \"isDone\", created_at",
      [text, dueDate, effectiveVendor]
    );
    return sendJson(r.rows[0], 201);
  }

  // PUT Toggle Reminder Done
  if (pathname.match(/^\/api\/reminders\/(\d+)\/toggle$/) && req.method === 'PUT') {
    if (!pool) return sendJson({ error: 'DB not connected' }, 500);
    const vId = getVendorId();
    const effectiveVendor = vId > 0 ? vId : 1;
    const id = pathname.split('/')[3];
    const r = await pool.query(
      "UPDATE reminders SET is_done = NOT is_done WHERE id = $1 AND vendor_id = $2 RETURNING id, text, TO_CHAR(due_date, 'YYYY-MM-DD') as \"dueDate\", is_done as \"isDone\", created_at",
      [id, effectiveVendor]
    );
    if (r.rows.length === 0) return sendJson({ error: 'Reminder not found' }, 404);
    return sendJson(r.rows[0]);
  }

  // DELETE Reminder
  if (pathname.match(/^\/api\/reminders\/(\d+)$/) && req.method === 'DELETE') {
    if (!pool) return sendJson({ error: 'DB not connected' }, 500);
    const vId = getVendorId();
    const effectiveVendor = vId > 0 ? vId : 1;
    const id = pathname.split('/')[3];
    const r = await pool.query('DELETE FROM reminders WHERE id = $1 AND vendor_id = $2 RETURNING id', [id, effectiveVendor]);
    if (r.rows.length === 0) return sendJson({ error: 'Reminder not found' }, 404);
    return sendJson({ success: true });
  }

  // GET Products (Scoped to current vendor)
  if (pathname === '/api/products' && req.method === 'GET') {
    if (!pool) return sendJson([]);
    const vId = getVendorId();
    const effectiveVendor = vId > 0 ? vId : 1;
    const q = 'SELECT id, name, category, unit, hsn, gst, purchase_price as "purchasePrice", price, stock, company_id as "companyId", company_code as "companyCode" FROM products WHERE vendor_id = $1 ORDER BY name ASC';
    const r = await pool.query(q, [effectiveVendor]);
    return sendJson(r.rows);
  }

  // POST Stock Inward (Add new or merge with existing & update prices)
  if (pathname === '/api/products/inward' && req.method === 'POST') {
    if (!pool) return sendJson({ error: 'DB not connected' }, 500);
    const vId = getVendorId();
    const effectiveVendor = vId > 0 ? vId : 1;
    const b = await getBody(req);

    const baseName = (b.baseName || b.name || '').trim();
    const companyCode = (b.companyCode || '').trim().toUpperCase();
    const companyId = b.companyId ? parseInt(b.companyId) : null;
    const category = b.category || 'Fertilizer';
    const unit = b.unit || (category === 'Fertilizer' ? 'Bag' : 'Bottle');
    const hsn = (b.hsn || '').trim() || (category === 'Fertilizer' ? '3102' : '3808');
    const gst = parseFloat(b.gst !== undefined ? b.gst : (category === 'Fertilizer' ? 5 : 18));
    const purchasePrice = parseFloat(b.purchasePrice || 0);
    const price = parseFloat(b.price || 0);
    const inwardQty = parseInt(b.inwardQty || b.stock || 0);

    if (!baseName) return sendJson({ error: 'Product name is required' }, 400);
    if (inwardQty <= 0) return sendJson({ error: 'Inward quantity must be greater than 0' }, 400);

    // Full name format: Product - CODE (e.g. Urea 45kg - PJ)
    const fullName = companyCode ? `${baseName} - ${companyCode}` : baseName;

    // Check if product with this exact full name already exists in this store
    const existing = await pool.query(
      'SELECT id, name, stock, purchase_price, price FROM products WHERE LOWER(name) = LOWER($1) AND vendor_id = $2',
      [fullName, effectiveVendor]
    );

    if (existing.rows.length > 0) {
      // Existing product: merge stock and update to latest market prices
      const existingProduct = existing.rows[0];
      const newStock = existingProduct.stock + inwardQty;
      const updateQ = `
        UPDATE products 
        SET stock = $1,
            purchase_price = $2,
            price = $3,
            hsn = COALESCE(NULLIF($4, ''), hsn),
            gst = $5,
            unit = $6,
            category = $7,
            company_id = COALESCE($8, company_id),
            company_code = COALESCE($9, company_code)
        WHERE id = $10 AND vendor_id = $11
        RETURNING id, name, category, unit, hsn, gst, purchase_price as "purchasePrice", price, stock, company_id as "companyId", company_code as "companyCode"
      `;
      const updateRes = await pool.query(updateQ, [
        newStock,
        purchasePrice,
        price,
        hsn,
        gst,
        unit,
        category,
        companyId,
        companyCode,
        existingProduct.id,
        effectiveVendor
      ]);
      await pool.query(
        'INSERT INTO stock_batches (product_id, remaining_qty, cost_price, vendor_id) VALUES ($1, $2, $3, $4)',
        [existingProduct.id, inwardQty, purchasePrice, effectiveVendor]
      );
      return sendJson({ merged: true, product: updateRes.rows[0] });
    } else {
      // New product
      const insertQ = `
        INSERT INTO products (name, category, unit, hsn, gst, purchase_price, price, stock, vendor_id, company_id, company_code)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
        RETURNING id, name, category, unit, hsn, gst, purchase_price as "purchasePrice", price, stock, company_id as "companyId", company_code as "companyCode"
      `;
      const insertRes = await pool.query(insertQ, [
        fullName,
        category,
        unit,
        hsn,
        gst,
        purchasePrice,
        price,
        inwardQty,
        effectiveVendor,
        companyId,
        companyCode
      ]);
      await pool.query(
        'INSERT INTO stock_batches (product_id, remaining_qty, cost_price, vendor_id) VALUES ($1, $2, $3, $4)',
        [insertRes.rows[0].id, inwardQty, purchasePrice, effectiveVendor]
      );
      return sendJson({ merged: false, product: insertRes.rows[0] }, 201);
    }
  }

  // PUT Update Product (Typos, HSN, Price, Unit fixes)
  if (pathname.match(/^\/api\/products\/(\d+)$/) && req.method === 'PUT') {
    if (!pool) return sendJson({ error: 'DB not connected' }, 500);
    const vId = getVendorId();
    const effectiveVendor = vId > 0 ? vId : 1;
    const id = pathname.split('/')[3];
    const b = await getBody(req);

    const q = `
      UPDATE products 
      SET name = COALESCE($1, name),
          category = COALESCE($2, category),
          unit = COALESCE($3, unit),
          hsn = COALESCE($4, hsn),
          gst = COALESCE($5, gst),
          purchase_price = COALESCE($6, purchase_price),
          price = COALESCE($7, price),
          stock = COALESCE($8, stock)
      WHERE id = $9 AND vendor_id = $10
      RETURNING id, name, category, unit, hsn, gst, purchase_price as "purchasePrice", price, stock, company_id as "companyId", company_code as "companyCode"
    `;
    const params = [
      b.name || null,
      b.category || null,
      b.unit || null,
      b.hsn || null,
      b.gst !== undefined && b.gst !== null ? parseFloat(b.gst) : null,
      b.purchasePrice !== undefined && b.purchasePrice !== null ? parseFloat(b.purchasePrice) : null,
      b.price !== undefined && b.price !== null ? parseFloat(b.price) : null,
      b.stock !== undefined && b.stock !== null ? parseInt(b.stock) : null,
      id,
      effectiveVendor
    ];
    const r = await pool.query(q, params);
    if (r.rows.length === 0) return sendJson({ error: 'Product not found' }, 404);
    return sendJson(r.rows[0]);
  }

  // DELETE Product
  if (pathname.match(/^\/api\/products\/(\d+)$/) && req.method === 'DELETE') {
    if (!pool) return sendJson({ error: 'DB not connected' }, 500);
    const vId = getVendorId();
    const effectiveVendor = vId > 0 ? vId : 1;
    const id = pathname.split('/')[3];
    const r = await pool.query('DELETE FROM products WHERE id = $1 AND vendor_id = $2 RETURNING id, name', [id, effectiveVendor]);
    if (r.rows.length === 0) return sendJson({ error: 'Product not found' }, 404);
    return sendJson({ success: true, deleted: r.rows[0] });
  }

  // POST Deduct Stock (Damage, loss, leakage with logged reason)
  if (pathname.match(/^\/api\/products\/(\d+)\/deduct-stock$/) && req.method === 'POST') {
    if (!pool) return sendJson({ error: 'DB not connected' }, 500);
    const vId = getVendorId();
    const effectiveVendor = vId > 0 ? vId : 1;
    const id = pathname.split('/')[3];
    const b = await getBody(req);
    const qty = parseInt(b.qty || 0);
    const reason = (b.reason || 'Damaged').trim();

    if (qty <= 0) return sendJson({ error: 'Quantity to deduct must be greater than 0' }, 400);

    const updateRes = await pool.query(
      'UPDATE products SET stock = GREATEST(0, stock - $1) WHERE id = $2 AND vendor_id = $3 RETURNING id, name, category, unit, hsn, gst, purchase_price as "purchasePrice", price, stock, company_id as "companyId", company_code as "companyCode"',
      [qty, id, effectiveVendor]
    );
    if (updateRes.rows.length === 0) return sendJson({ error: 'Product not found' }, 404);

    await consumeFifoBatches(pool, id, qty, updateRes.rows[0].purchasePrice, effectiveVendor);

    // Record adjustment entry in log
    await pool.query(
      'INSERT INTO stock_adjustments (product_id, qty, reason, vendor_id) VALUES ($1, $2, $3, $4)',
      [id, -qty, reason, effectiveVendor]
    );

    return sendJson({ success: true, product: updateRes.rows[0], deducted: qty, reason });
  }

  // POST Legacy Create Product (Backward compatibility)
  if (pathname === '/api/products' && req.method === 'POST') {
    if (!pool) return sendJson({ error: 'DB not connected' }, 500);
    const vId = getVendorId();
    const effectiveVendor = vId > 0 ? vId : 1;
    const b = await getBody(req);
    const q = `INSERT INTO products (name, category, unit, hsn, gst, purchase_price, price, stock, vendor_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`;
    const r = await pool.query(q, [b.name, b.category, b.unit, b.hsn, b.gst, b.purchasePrice, b.price, b.stock, effectiveVendor]);
    return sendJson(r.rows[0], 201);
  }

  // POST Adjust Stock
  if (pathname.match(/^\/api\/products\/(\d+)\/adjust-stock$/) && req.method === 'POST') {
    if (!pool) return sendJson({ error: 'DB not connected' }, 500);
    const vId = getVendorId();
    const id = pathname.split('/')[3];
    const b = await getBody(req);
    const q = vId > 0
      ? 'UPDATE products SET stock = GREATEST(0, stock + $1) WHERE id = $2 AND vendor_id = $3 RETURNING *'
      : 'UPDATE products SET stock = GREATEST(0, stock + $1) WHERE id = $2 RETURNING *';
    const params = vId > 0 ? [parseInt(b.amount || 0), id, vId] : [parseInt(b.amount || 0), id];
    const r = await pool.query(q, params);
    return sendJson(r.rows[0]);
  }

  // GET Farmers (Scoped to current vendor)
  if (pathname === '/api/farmers' && req.method === 'GET') {
    if (!pool) return sendJson([]);
    const vId = getVendorId();
    const q = vId > 0
      ? 'SELECT id, name, village, phone, outstanding, last_tx as "lastTx" FROM farmers WHERE vendor_id = $1 ORDER BY name ASC'
      : 'SELECT id, name, village, phone, outstanding, last_tx as "lastTx" FROM farmers ORDER BY id DESC';
    const params = vId > 0 ? [vId] : [];
    const r = await pool.query(q, params);
    return sendJson(r.rows);
  }

  // POST Create Farmer
  if (pathname === '/api/farmers' && req.method === 'POST') {
    if (!pool) return sendJson({ error: 'DB not connected' }, 500);
    const vId = getVendorId();
    const b = await getBody(req);
    const q = `INSERT INTO farmers (name, village, phone, outstanding, last_tx, vendor_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`;
    const r = await pool.query(q, [b.name, b.village || '', b.phone || '', parseFloat(b.outstanding || 0), 'Account Opened', vId > 0 ? vId : 1]);
    return sendJson(r.rows[0], 201);
  }

  // POST Farmer Repayment
  if (pathname.match(/^\/api\/farmers\/(\d+)\/payment$/) && req.method === 'POST') {
    if (!pool) return sendJson({ error: 'DB not connected' }, 500);
    const vId = getVendorId();
    const id = parseInt(pathname.split('/')[3]);
    const b = await getBody(req);
    const amount = parseFloat(b.amount || 0);
    const paymentMode = b.paymentMode || 'Cash';
    const notes = b.notes || '';
    const lastTx = `Today (Paid -₹${amount} via ${paymentMode})`;

    // 1. Record in farmer_payments ledger
    await pool.query(
      `INSERT INTO farmer_payments (farmer_id, amount, payment_mode, notes, vendor_id) VALUES ($1, $2, $3, $4, $5)`,
      [id, amount, paymentMode, notes, vId > 0 ? vId : 1]
    );

    // 2. Deduct from outstanding balance
    const q = vId > 0
      ? 'UPDATE farmers SET outstanding = GREATEST(0, outstanding - $1), last_tx = $2 WHERE id = $3 AND vendor_id = $4 RETURNING *'
      : 'UPDATE farmers SET outstanding = GREATEST(0, outstanding - $1), last_tx = $2 WHERE id = $3 RETURNING *';
    const params = vId > 0 ? [amount, lastTx, id, vId] : [amount, lastTx, id];
    const r = await pool.query(q, params);
    return sendJson(r.rows[0]);
  }

  // PUT Farmer Manual Balance Adjustment
  if (pathname.match(/^\/api\/farmers\/(\d+)\/balance$/) && req.method === 'PUT') {
    if (!pool) return sendJson({ error: 'DB not connected' }, 500);
    const vId = getVendorId();
    const id = parseInt(pathname.split('/')[3]);
    const b = await getBody(req);
    const amount = Math.max(0, parseFloat(b.amount ?? b.outstanding ?? 0));
    const reason = b.reason || 'Manual Adjustment';
    const lastTx = `Adjusted to ₹${amount.toFixed(2)} (${reason})`;

    const q = vId > 0
      ? 'UPDATE farmers SET outstanding = $1, last_tx = $2 WHERE id = $3 AND vendor_id = $4 RETURNING *'
      : 'UPDATE farmers SET outstanding = $1, last_tx = $2 WHERE id = $3 RETURNING *';
    const params = vId > 0 ? [amount, lastTx, id, vId] : [amount, lastTx, id];
    const r = await pool.query(q, params);
    if (r.rows.length === 0) return sendJson({ error: 'Farmer not found' }, 404);
    return sendJson(r.rows[0]);
  }

  // GET Farmer Statement & Passbook Transactions (Chronological Newest -> Oldest)
  if (pathname.match(/^\/api\/farmers\/(\d+)\/statement$/) && req.method === 'GET') {
    if (!pool) return sendJson({ error: 'DB not connected' }, 500);
    const vId = getVendorId();
    const id = parseInt(pathname.split('/')[3]);

    // 1. Get farmer profile
    const fQuery = vId > 0
      ? 'SELECT id, name, village, phone, outstanding, created_at FROM farmers WHERE id = $1 AND vendor_id = $2'
      : 'SELECT id, name, village, phone, outstanding, created_at FROM farmers WHERE id = $1';
    const fParams = vId > 0 ? [id, vId] : [id];
    const fRes = await pool.query(fQuery, fParams);
    if (fRes.rows.length === 0) return sendJson({ error: 'Farmer not found' }, 404);
    const farmer = fRes.rows[0];

    // 2. Get all ACTIVE invoices for this farmer (Udhar & Paid, exclude CANCELLED/deleted)
    const invQuery = vId > 0
      ? `SELECT id, invoice_no, payment_mode, customer_type, subtotal, cgst, sgst, grand_total, items, status, created_at 
         FROM invoices 
         WHERE (TRIM(customer_name) ILIKE TRIM($1)) 
           AND COALESCE(status, 'ACTIVE') = 'ACTIVE'
           AND vendor_id = $2 
         ORDER BY id DESC`
      : `SELECT id, invoice_no, payment_mode, customer_type, subtotal, cgst, sgst, grand_total, items, status, created_at 
         FROM invoices 
         WHERE (TRIM(customer_name) ILIKE TRIM($1)) 
           AND COALESCE(status, 'ACTIVE') = 'ACTIVE'
         ORDER BY id DESC`;
    const invParams = vId > 0 ? [farmer.name, vId] : [farmer.name];
    const invRes = await pool.query(invQuery, invParams);

    // 3. Get all repayments for this farmer
    const payQuery = vId > 0
      ? 'SELECT id, amount, payment_mode, notes, created_at FROM farmer_payments WHERE farmer_id = $1 AND vendor_id = $2 ORDER BY id DESC'
      : 'SELECT id, amount, payment_mode, notes, created_at FROM farmer_payments WHERE farmer_id = $1 ORDER BY id DESC';
    const payParams = vId > 0 ? [id, vId] : [id];
    const payRes = await pool.query(payQuery, payParams);

    // 4. Combine into unified ledger statement
    const transactions = [];

    invRes.rows.forEach(inv => {
      const isCredit = (inv.payment_mode === 'Credit' || !inv.payment_mode);
      transactions.push({
        type: 'BILL',
        id: inv.id,
        invoiceNo: inv.invoice_no,
        amount: parseFloat(inv.grand_total || 0),
        paymentMode: inv.payment_mode || 'Cash',
        isCredit: isCredit,
        status: inv.status || 'ACTIVE',
        items: typeof inv.items === 'string' ? JSON.parse(inv.items || '[]') : (inv.items || []),
        createdAt: inv.created_at,
        date: inv.created_at
      });
    });

    payRes.rows.forEach(p => {
      transactions.push({
        type: 'PAYMENT',
        id: p.id,
        amount: parseFloat(p.amount || 0),
        paymentMode: p.payment_mode || 'Cash',
        notes: p.notes || '',
        status: 'PAID',
        createdAt: p.created_at,
        date: p.created_at
      });
    });

    // Sort newest to oldest
    transactions.sort((a, b) => new Date(b.date) - new Date(a.date));

    return sendJson({
      farmer,
      transactions
    });
  }

  // GET Invoices (Scoped to current vendor)
  if (pathname === '/api/invoices' && req.method === 'GET') {
    if (!pool) return sendJson([]);
    const vId = getVendorId();
    const q = vId > 0
      ? 'SELECT * FROM invoices WHERE vendor_id = $1 ORDER BY id DESC LIMIT 50'
      : 'SELECT * FROM invoices ORDER BY id DESC LIMIT 50';
    const params = vId > 0 ? [vId] : [];
    const r = await pool.query(q, params);
    return sendJson(r.rows);
  }

  // POST Save Invoice (Scoped to current vendor)
  if (pathname === '/api/invoices' && req.method === 'POST') {
    if (!pool) return sendJson({ error: 'DB not connected' }, 500);
    const vId = getVendorId();
    const currentVendor = vId > 0 ? vId : 1;
    const b = await getBody(req);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      
      // Strict per-vendor serialization lock to guarantee sequential gapless invoice numbers
      await client.query('SELECT pg_advisory_xact_lock($1)', [currentVendor]);

      // Calculate next permanent sequential invoice number for this vendor (e.g. INV-001, INV-002, etc.)
      const seqRes = await client.query(`
        SELECT COALESCE(
          MAX(
            CASE 
              WHEN invoice_no ~ '^INV-[0-9]+$' THEN (SUBSTRING(invoice_no FROM 5))::INT 
              ELSE 0 
            END
          ), 0
        ) + 1 AS next_seq 
        FROM invoices 
        WHERE vendor_id = $1
      `, [currentVendor]);
      const nextSeq = parseInt(seqRes.rows[0].next_seq, 10);
      const invoiceNo = `INV-${String(nextSeq).padStart(3, '0')}`;

      // Consume FIFO stock batches and attach costTotal to each item snapshot
      const enrichedItems = [];
      for (const item of (b.items || [])) {
        const qty = parseInt(item.qty || 0, 10);
        let prodRow = null;
        if (item.id) {
          const pr = await client.query('SELECT id, purchase_price FROM products WHERE id = $1 AND vendor_id = $2', [item.id, currentVendor]);
          prodRow = pr.rows[0] || null;
        } else if (item.name) {
          const pr = await client.query('SELECT id, purchase_price FROM products WHERE LOWER(name) = LOWER($1) AND vendor_id = $2', [item.name, currentVendor]);
          prodRow = pr.rows[0] || null;
        }

        let costTotal = 0;
        if (prodRow && qty > 0) {
          costTotal = await consumeFifoBatches(client, prodRow.id, qty, prodRow.purchase_price, currentVendor);
          await client.query('UPDATE products SET stock = GREATEST(0, stock - $1) WHERE id = $2 AND vendor_id = $3', [qty, prodRow.id, currentVendor]);
        }
        enrichedItems.push({
          ...item,
          costTotal,
          purchasePrice: qty > 0 ? parseFloat((costTotal / qty).toFixed(2)) : 0
        });
      }

      const invQuery = `
        INSERT INTO invoices (invoice_no, customer_type, customer_name, customer_phone, payment_mode, subtotal, cgst, sgst, grand_total, items, vendor_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *
      `;
      const invRes = await client.query(invQuery, [
        invoiceNo, b.customerType, b.customerName, b.customerPhone,
        b.paymentMode, b.subtotal, b.cgst, b.sgst, b.grandTotal, JSON.stringify(enrichedItems),
        currentVendor
      ]);

      if (b.paymentMode === 'Credit' && b.customerType === 'khata') {
        const lastTx = `Today (Credit +₹${b.grandTotal})`;
        await client.query('UPDATE farmers SET outstanding = outstanding + $1, last_tx = $2 WHERE name = $3 AND vendor_id = $4', [b.grandTotal, lastTx, b.customerName, currentVendor]);
      }

      await client.query('COMMIT');
      client.release();
      return sendJson(invRes.rows[0], 201);
    } catch (e) {
      await client.query('ROLLBACK');
      client.release();
      return sendJson({ error: e.message }, 500);
    }
  }

  // DELETE / Cancel Unwanted Invoice & Reverse Stock + Khata
  if (pathname.startsWith('/api/invoices/') && req.method === 'DELETE') {
    if (!pool) return sendJson({ error: 'DB not connected' }, 500);
    const vId = getVendorId();
    const parts = pathname.split('/');
    const id = parseInt(parts[3]);
    if (!id) return sendJson({ error: 'Invalid invoice ID' }, 400);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const invQuery = vId > 0
        ? 'SELECT * FROM invoices WHERE id = $1 AND vendor_id = $2 FOR UPDATE'
        : 'SELECT * FROM invoices WHERE id = $1 FOR UPDATE';
      const invParams = vId > 0 ? [id, vId] : [id];
      const invRes = await client.query(invQuery, invParams);
      if (invRes.rows.length === 0) {
        await client.query('ROLLBACK');
        client.release();
        return sendJson({ error: 'Invoice not found or access denied' }, 404);
      }

      const inv = invRes.rows[0];
      if (inv.status === 'CANCELLED') {
        await client.query('ROLLBACK');
        client.release();
        return sendJson({ error: 'Invoice is already cancelled' }, 400);
      }

      // 1. Mark status as CANCELLED
      await client.query("UPDATE invoices SET status = 'CANCELLED' WHERE id = $1", [id]);

      // 2. Reverse stock deductions back to products & FIFO batches
      const items = Array.isArray(inv.items) ? inv.items : JSON.parse(inv.items || '[]');
      const invVendor = inv.vendor_id || (vId > 0 ? vId : 1);
      for (const item of items) {
        if (item.id && item.qty) {
          await client.query('UPDATE products SET stock = stock + $1 WHERE id = $2 AND vendor_id = $3', [item.qty, item.id, invVendor]);
          await client.query(
            'INSERT INTO stock_batches (product_id, remaining_qty, cost_price, vendor_id) VALUES ($1, $2, $3, $4)',
            [item.id, item.qty, parseFloat(item.purchasePrice || 0), invVendor]
          );
        }
      }

      // 3. Reverse Khata debt if this was an Udhar bill
      if (inv.payment_mode === 'Credit') {
        const revertTx = `Bill ${inv.invoice_no} Cancelled (-₹${inv.grand_total})`;
        if (vId > 0) {
          await client.query(
            'UPDATE farmers SET outstanding = GREATEST(0, outstanding - $1), last_tx = $2 WHERE (TRIM(name) ILIKE TRIM($3)) AND vendor_id = $4',
            [inv.grand_total, revertTx, inv.customer_name, vId]
          );
        } else {
          await client.query(
            'UPDATE farmers SET outstanding = GREATEST(0, outstanding - $1), last_tx = $2 WHERE (TRIM(name) ILIKE TRIM($3))',
            [inv.grand_total, revertTx, inv.customer_name]
          );
        }
      }

      await client.query('COMMIT');
      client.release();
      return sendJson({ success: true, message: `Invoice ${inv.invoice_no} cancelled. Stock and Khata reversed successfully.` });
    } catch (e) {
      await client.query('ROLLBACK');
      client.release();
      return sendJson({ error: e.message }, 500);
    }
  }

  // GET Real Reports (Scoped to current vendor)
  if (pathname === '/api/reports' && req.method === 'GET') {
    if (!pool) return sendJson({ totalSales: 0, totalGst: 0, totalProfit: 0, cash: 0, upi: 0, card: 0, credit: 0, count: 0 });
    try {
      const vId = getVendorId();
      const whereClause = vId > 0
        ? `WHERE vendor_id = $1 AND COALESCE(status, 'ACTIVE') = 'ACTIVE' AND DATE(created_at AT TIME ZONE 'Asia/Kolkata') = (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::DATE`
        : `WHERE COALESCE(status, 'ACTIVE') = 'ACTIVE' AND DATE(created_at AT TIME ZONE 'Asia/Kolkata') = (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::DATE`;
      const params = vId > 0 ? [vId] : [];
      const invRes = await pool.query(`
        SELECT 
          COALESCE(SUM(grand_total), 0) as total_sales,
          COALESCE(SUM(cgst + sgst), 0) as total_gst,
          COALESCE(SUM(CASE WHEN payment_mode = 'Cash' THEN grand_total ELSE 0 END), 0) as cash,
          COALESCE(SUM(CASE WHEN payment_mode = 'UPI' THEN grand_total ELSE 0 END), 0) as upi,
          COALESCE(SUM(CASE WHEN payment_mode = 'Card' THEN grand_total ELSE 0 END), 0) as card,
          COALESCE(SUM(CASE WHEN payment_mode = 'Credit' THEN grand_total ELSE 0 END), 0) as credit,
          COUNT(*) as count
        FROM invoices ${whereClause};
      `, params);

      const itemsRes = await pool.query(`SELECT items FROM invoices ${whereClause};`, params);
      let totalProfit = 0;
      for (const r of itemsRes.rows) {
        const list = Array.isArray(r.items) ? r.items : JSON.parse(r.items || '[]');
        for (const item of list) {
          const rev = (parseFloat(item.rate) || 0) * (parseFloat(item.qty) || 0);
          const cost = item.costTotal !== undefined
            ? parseFloat(item.costTotal || 0)
            : (parseFloat(item.purchasePrice || 0) * (parseFloat(item.qty) || 0));
          totalProfit += (rev - cost);
        }
      }

      const row = invRes.rows[0];
      return sendJson({
        totalSales: parseFloat(row.total_sales || 0),
        totalGst: parseFloat(row.total_gst || 0),
        totalProfit: parseFloat(totalProfit.toFixed(2)),
        cash: parseFloat(row.cash || 0),
        upi: parseFloat(row.upi || 0),
        card: parseFloat(row.card || 0),
        credit: parseFloat(row.credit || 0),
        count: parseInt(row.count || 0)
      });
    } catch (err) {
      console.error('Reports query error:', err.message);
      return sendJson({ totalSales: 0, totalGst: 0, totalProfit: 0, cash: 0, upi: 0, card: 0, credit: 0, count: 0 });
    }
  }

  // --- STATIC FILE SERVING & CLEAN ROUTING ---
  const cleanRoutes = {
    '/': 'index.html',
    '/admin': 'admin.html',
    '/billing': 'billing.html',
    '/stock': 'stock.html',
    '/khata': 'khata.html',
    '/reports': 'reports.html',
    '/settings': 'settings.html'
  };

  let resolvedPath;
  if (cleanRoutes[pathname]) {
    resolvedPath = path.join(__dirname, cleanRoutes[pathname]);
  } else {
    resolvedPath = path.join(__dirname, pathname);
    if (!path.extname(resolvedPath) && fs.existsSync(resolvedPath + '.html')) {
      resolvedPath = resolvedPath + '.html';
    }
  }

  const ext = path.extname(resolvedPath);
  const contentTypeMap = {
    '.html': 'text/html',
    '.css': 'text/css',
    '.js': 'text/javascript',
    '.json': 'application/json',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon'
  };

  const contentType = contentTypeMap[ext] || 'text/html';

  fs.readFile(resolvedPath, (err, content) => {
    if (err) {
      fs.readFile(path.join(__dirname, 'index.html'), (err404, defaultContent) => {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(defaultContent, 'utf-8');
      });
    } else {
      res.writeHead(200, { 'Content-Type': contentType });
      res.end(content, 'utf-8');
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Dattareya Enterprises Server running on port ${PORT}`);
});

// Graceful shutdown to prevent Render false-alarm exit 1 alerts during deploys
process.on('SIGTERM', () => {
  console.log('Received SIGTERM, shutting down cleanly.');
  server.close(() => {
    if (pool) pool.end();
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  server.close(() => {
    if (pool) pool.end();
    process.exit(0);
  });
});
