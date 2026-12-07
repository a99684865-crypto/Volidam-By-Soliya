try {
    require('dotenv').config();
} catch (_) {}

const express = require('express');
const { Telegraf, Markup } = require('telegraf');
const path = require('path');
const fs = require('fs');
const mongoose = require('mongoose');

const BOT_TOKEN = (process.env.BOT_TOKEN || '9249664241:AAE6UV6fpEA6t8cQtiEW2ysvY0CNYwLL3Mk').trim();
const SECRET_PASS = (process.env.SECRET_PASS || 'volidam777').trim();
const ADMIN_PASS = (process.env.ADMIN_PASS || 'adminvolidam').trim();
const GOOGLE_VERIFICATION = (process.env.GOOGLE_VERIFICATION || '').trim();
const MONGODB_URI = process.env.MONGODB_URI ? process.env.MONGODB_URI.trim() : '';
const PORT = Number(process.env.PORT) || 3000;

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true, limit: '15mb' }));

// Maxfiy fayllarni tashqaridan yopish
app.use((req, res, next) => {
    const blocked = /^\/(\.env|\.git|server\.js|package(-lock)?\.json|admins\.json|GITHUB_PUSH_INSTRUCTIONS\.txt|node_modules)/i;
    if (blocked.test(req.path)) {
        return res.status(404).send('Not found');
    }
    next();
});

// index: false — asosiy sahifa (/) dinamik SEO bilan yuborilishi uchun
app.use(express.static(__dirname, { index: false }));

let dbConnected = false;
let botRunning = false;
let botStarting = false;
let retryTimer = null;
let shuttingDown = false;
const memoryProducts = [];
const memoryOrders = [];
const admins = new Set();

// Admin chat ID'lar: 1) ADMIN_CHAT_ID env (vergul bilan bir nechta), 2) admins.json fayl, 3) MongoDB
const ADMINS_FILE = path.join(__dirname, 'admins.json');
(process.env.ADMIN_CHAT_ID || '')
    .split(',')
    .map(s => Number(s.trim()))
    .filter(n => Number.isFinite(n) && n !== 0)
    .forEach(n => admins.add(n));
try {
    JSON.parse(fs.readFileSync(ADMINS_FILE, 'utf8')).forEach(id => admins.add(Number(id)));
} catch (_) {}

function saveAdminsToFile() {
    try { fs.writeFileSync(ADMINS_FILE, JSON.stringify([...admins])); } catch (_) {}
}

// --- MONGODB MODELLARI ---
const productSchema = new mongoose.Schema({
    name: { type: String, required: true, trim: true },
    priceNum: { type: Number, required: true, default: 0 },
    priceStr: { type: String, required: true },
    description: { type: String, default: '' },
    category: { type: String, default: 'Kolleksiya' },
    images: { type: [String], default: [] },
    inStock: { type: Boolean, default: true }
}, { timestamps: true });

const orderSchema = new mongoose.Schema({
    orderCode: { type: String, index: true },
    name: { type: String, default: '' },
    phone: { type: String, default: '' },
    address: { type: String, default: '' },
    items: { type: Array, default: [] },
    total: { type: Number, default: 0 },
    totalStr: { type: String, default: '' },
    status: { type: String, default: 'Yangi' },
    message: { type: String, required: true },
    timestamp: { type: Date, default: Date.now }
});

const telegramAdminSchema = new mongoose.Schema({
    chatId: { type: Number, required: true, unique: true }
});

const settingSchema = new mongoose.Schema({
    key: { type: String, required: true, unique: true },
    value: { type: mongoose.Schema.Types.Mixed }
});

const Product = mongoose.models.Product || mongoose.model('Product', productSchema);
const Order = mongoose.models.Order || mongoose.model('Order', orderSchema);
const TelegramAdmin = mongoose.models.TelegramAdmin || mongoose.model('TelegramAdmin', telegramAdminSchema);
const Setting = mongoose.models.Setting || mongoose.model('Setting', settingSchema);

const STARTER_PRODUCTS = [
    { name: "Bordo Dvoyka Kostyum", priceNum: 450000, priceStr: "450.000 so'm", description: "Yuqori sifatli materialdan ishlangan zamonaviy bordo rangli ayollar dvoykasi.", category: "Kostyumlar", images: [] },
    { name: "Qora Dvoyka Kostyum", priceNum: 450000, priceStr: "450.000 so'm", description: "Jozibali va qulay qora rangdagi eksklyuziv model.", category: "Kostyumlar", images: [] },
    { name: "Kulrang Yubka Komplekt", priceNum: 580000, priceStr: "580.000 so'm", description: "Hashamatli uslubdagi sviter va yubka jamlanmasi.", category: "Komplektlar", images: [] },
    { name: "Bej rangli Kostyum-Yubka", priceNum: 550000, priceStr: "550.000 so'm", description: "Kamar bilan bezatilgan nafis bej rangdagi libos.", category: "Komplektlar", images: [] },
    { name: "Bordo Mexli Pancho", priceNum: 420000, priceStr: "420.000 so'm", description: "Issiq va hashamatli mexli yoqaga ega pancho dizayni.", category: "Pancho", images: [] },
    { name: "Kulrang Mexli Pancho", priceNum: 420000, priceStr: "420.000 so'm", description: "Sovuq kunlar uchun qulay va jozibali mexli pancho.", category: "Pancho", images: [] },
    { name: "Gulli Naqshli Uzun Ko'ylak", priceNum: 480000, priceStr: "480.000 so'm", description: "Naqshinkor gullar bilan bezatilgan nafis ayollar libosi.", category: "Ko'ylaklar", images: [] },
    { name: "Xaki rangli Kardigan", priceNum: 450000, priceStr: "450.000 so'm", description: "Zamonaviy va keng bichimdagi yumshoq kardigan.", category: "Kardiganlar", images: [] },
    { name: "Oq Kardigan va Yubka", priceNum: 520000, priceStr: "520.000 so'm", description: "Yengil va nafis uslubdagi oq kardigan hamda yubka to'plami.", category: "Komplektlar", images: [] },
    { name: "Qora Naqshinkor Abaya", priceNum: 620000, priceStr: "620.000 so'm", description: "O'ziga xos naqshlar bilan bezatilgan hashamatli qora abaya.", category: "Abayalar", images: [] },
    { name: "Premium Klass Abaya", priceNum: 650000, priceStr: "650.000 so'm", description: "Nozik ishlov berilgan yeng qismiga ega premium abaya.", category: "Abayalar", images: [] },
    { name: "Qahva rangli Sharf va Shapka", priceNum: 280000, priceStr: "280.000 so'm", description: "Brend logotipli issiq bosh kiyim va sharf to'plami.", category: "Aksessuarlar", images: [] }
];

function isDbReady() {
    return dbConnected && mongoose.connection.readyState === 1;
}

function getBaseUrl(req) {
    const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
    return `${proto}://${req.get('host')}`;
}

function escapeHtml(str) {
    const map = {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    };
    return String(str ?? '').replace(/[&<>"']/g, c => map[c]);
}

function formatPrice(num) {
    return `${Math.round(Number(num) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')} so'm`;
}

function parsePrice(val) {
    if (typeof val === 'number' && Number.isFinite(val)) return Math.round(val);
    const digits = String(val || '').replace(/[^\d]/g, '');
    return Number(digits) || 0;
}

function splitTelegramMessage(text, maxLen = 3900) {
    if (!text || text.length <= maxLen) return [text || ''];
    const parts = [];
    let current = '';
    for (const line of text.split('\n')) {
        if ((current + '\n' + line).length > maxLen) {
            if (current) parts.push(current);
            current = line.length > maxLen ? line.slice(0, maxLen) : line;
        } else {
            current = current ? `${current}\n${line}` : line;
        }
    }
    if (current) parts.push(current);
    return parts;
}

async function sendLongReply(ctx, text, extra) {
    const chunks = splitTelegramMessage(text);
    for (let i = 0; i < chunks.length; i++) {
        if (i === chunks.length - 1 && extra) {
            await ctx.reply(chunks[i], extra);
        } else {
            await ctx.reply(chunks[i]);
        }
    }
}

function serializeProduct(doc) {
    const obj = doc.toObject ? doc.toObject() : doc;
    return {
        id: String(obj._id || obj.id),
        name: obj.name,
        priceNum: obj.priceNum || parsePrice(obj.priceStr),
        priceStr: obj.priceStr || formatPrice(obj.priceNum),
        description: obj.description || '',
        category: obj.category || 'Kolleksiya',
        images: Array.isArray(obj.images) ? obj.images : [],
        inStock: obj.inStock !== false
    };
}

function serializeOrder(doc) {
    const obj = doc.toObject ? doc.toObject() : doc;
    return {
        id: String(obj._id || obj.id),
        orderCode: obj.orderCode || `VL-${String(obj._id || '').slice(-6).toUpperCase()}`,
        name: obj.name || 'Mijoz',
        phone: obj.phone || '',
        address: obj.address || '',
        items: Array.isArray(obj.items) ? obj.items : [],
        total: obj.total || 0,
        totalStr: obj.totalStr || formatPrice(obj.total),
        status: obj.status || 'Yangi',
        message: obj.message || '',
        date: new Date(obj.timestamp || Date.now()).toLocaleString('uz-UZ')
    };
}

async function getAllProductsList() {
    if (isDbReady()) {
        const list = await Product.find().sort({ createdAt: -1 });
        return list.map(serializeProduct);
    }
    return memoryProducts;
}

function requireAdmin(req, res, next) {
    const pass = req.headers['x-admin-password'];
    if (!pass || pass !== ADMIN_PASS) {
        return res.status(401).json({ success: false, error: "Admin ruxsati yo'q!" });
    }
    next();
}

// --- GOOGLE SEO: ROBOTS.TXT & SITEMAP.XML ---
app.get('/robots.txt', (req, res) => {
    const baseUrl = getBaseUrl(req);
    res.type('text/plain').send(
        `User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: ${baseUrl}/sitemap.xml\n`
    );
});

app.get('/sitemap.xml', (req, res) => {
    const baseUrl = getBaseUrl(req);
    const today = new Date().toISOString().split('T')[0];
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${baseUrl}/</loc>
    <lastmod>${today}</lastmod>
    <changefreq>daily</changefreq>
    <priority>1.0</priority>
  </url>
</urlset>`);
});

// --- ASOSIY SAHIFA (GOOGLE UCHUN DINAMIK SEO INJECTION) ---
const indexPath = path.join(__dirname, 'index.html');

app.get(['/', '/index.html'], async (req, res) => {
    try {
        let html = fs.readFileSync(indexPath, 'utf8');
        const baseUrl = getBaseUrl(req);
        const products = await getAllProductsList().catch(() => []);

        const storeSchema = {
            "@context": "https://schema.org",
            "@type": "ClothingStore",
            "name": "VOLIDAM by Soliya",
            "url": `${baseUrl}/`,
            "description": "Toshkentdagi premium ayollar kiyimlari onlayn butigi — dvoyka kostyumlar, abayalar, kardiganlar va aksessuarlar.",
            "address": {
                "@type": "PostalAddress",
                "streetAddress": "Tinchlik, Jahon School to'g'risida",
                "addressLocality": "Toshkent",
                "addressCountry": "UZ"
            },
            "priceRange": "150000-650000 UZS",
            "currenciesAccepted": "UZS",
            "sameAs": [
                "https://t.me/volidambysoliya",
                "https://t.me/azibek017"
            ]
        };

        const catalogSchema = {
            "@context": "https://schema.org",
            "@type": "ItemList",
            "name": "VOLIDAM by Soliya Ayollar Kiyimlari Katalogi",
            "numberOfItems": products.length,
            "itemListElement": products.slice(0, 40).map((p, idx) => ({
                "@type": "ListItem",
                "position": idx + 1,
                "item": {
                    "@type": "Product",
                    "name": p.name,
                    "description": p.description || `${p.name} — VOLIDAM by Soliya`,
                    "brand": { "@type": "Brand", "name": "VOLIDAM by Soliya" },
                    "offers": {
                        "@type": "Offer",
                        "url": `${baseUrl}/#catalog`,
                        "priceCurrency": "UZS",
                        "price": p.priceNum || 0,
                        "availability": "https://schema.org/InStock"
                    }
                }
            }))
        };

        const safeStoreJson = JSON.stringify(storeSchema).replace(/</g, '\\u003c');
        const safeCatalogJson = JSON.stringify(catalogSchema).replace(/</g, '\\u003c');

        const seoHead = [
            `<link rel="canonical" href="${baseUrl}/">`,
            `<meta property="og:url" content="${baseUrl}/">`,
            GOOGLE_VERIFICATION ? `<meta name="google-site-verification" content="${escapeHtml(GOOGLE_VERIFICATION)}">` : '',
            `<script type="application/ld+json">${safeStoreJson}</script>`,
            `<script id="catalog-jsonld" type="application/ld+json">${safeCatalogJson}</script>`
        ].filter(Boolean).join('\n    ');

        const seoNoscript = products.length
            ? `<noscript><div style="padding:20px;"><h2>VOLIDAM by Soliya — Mahsulotlar</h2><ul>${products.map(p => `<li><strong>${escapeHtml(p.name)}</strong> — ${escapeHtml(p.priceStr)}: ${escapeHtml(p.description)}</li>`).join('')}</ul></div></noscript>`
            : '';

        html = html.replace('<!-- SEO_HEAD_INJECT -->', seoHead);
        html = html.replace('<!-- SEO_NOSCRIPT_PRODUCTS -->', seoNoscript);

        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.send(html);
    } catch (err) {
        console.error('index.html yuborishda xato:', err);
        return res.sendFile(indexPath);
    }
});

// --- ADMIN AUTH API ---
app.post('/api/admin/login', (req, res) => {
    const { password } = req.body || {};
    if (password === ADMIN_PASS) {
        return res.json({ success: true });
    }
    return res.status(401).json({ success: false, error: "Parol noto'g'ri!" });
});

// --- MAHSULOTLAR API ---
app.get('/api/products', async (req, res) => {
    try {
        const products = await getAllProductsList();
        return res.json({ success: true, products });
    } catch (err) {
        console.error('Mahsulotlarni olishda xato:', err);
        return res.status(500).json({ success: false, error: 'Mahsulotlarni yuklashda xato' });
    }
});

app.post('/api/products', requireAdmin, async (req, res) => {
    try {
        const { name, priceStr, priceNum, description, images, category } = req.body || {};
        if (!name || (!priceStr && priceNum === undefined)) {
            return res.status(400).json({ success: false, error: "Nomi va narxini kiriting!" });
        }

        const parsedNum = parsePrice(priceNum !== undefined ? priceNum : priceStr);
        const cleanImages = Array.isArray(images) ? images.filter(Boolean).slice(0, 5) : [];
        const data = {
            name: String(name).trim(),
            priceNum: parsedNum,
            priceStr: priceStr && String(priceStr).includes("so'm") ? String(priceStr).trim() : formatPrice(parsedNum),
            description: String(description || '').trim(),
            category: String(category || 'Kolleksiya').trim(),
            images: cleanImages
        };

        if (isDbReady()) {
            const created = await Product.create(data);
            return res.status(201).json({ success: true, product: serializeProduct(created) });
        }

        const memItem = { ...data, id: String(Date.now()), inStock: true };
        memoryProducts.unshift(memItem);
        return res.status(201).json({ success: true, product: memItem });
    } catch (err) {
        console.error("Mahsulot qo'shishda xato:", err);
        return res.status(500).json({ success: false, error: "Saqlashda xatolik yuz berdi" });
    }
});

app.put('/api/products/:id', requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const { name, priceStr, priceNum, description, images, category } = req.body || {};
        const parsedNum = parsePrice(priceNum !== undefined ? priceNum : priceStr);

        const update = {
            ...(name ? { name: String(name).trim() } : {}),
            ...(priceStr || priceNum !== undefined ? {
                priceNum: parsedNum,
                priceStr: priceStr && String(priceStr).includes("so'm") ? String(priceStr).trim() : formatPrice(parsedNum)
            } : {}),
            ...(description !== undefined ? { description: String(description).trim() } : {}),
            ...(category ? { category: String(category).trim() } : {}),
            ...(Array.isArray(images) ? { images: images.filter(Boolean).slice(0, 5) } : {})
        };

        if (isDbReady()) {
            const updated = await Product.findByIdAndUpdate(id, update, { new: true });
            if (!updated) return res.status(404).json({ success: false, error: 'Mahsulot topilmadi' });
            return res.json({ success: true, product: serializeProduct(updated) });
        }

        const idx = memoryProducts.findIndex(p => p.id === id);
        if (idx === -1) return res.status(404).json({ success: false, error: 'Mahsulot topilmadi' });
        memoryProducts[idx] = { ...memoryProducts[idx], ...update };
        return res.json({ success: true, product: memoryProducts[idx] });
    } catch (err) {
        console.error('Mahsulot tahrirlashda xato:', err);
        return res.status(500).json({ success: false, error: 'Tahrirlashda xato' });
    }
});

app.delete('/api/products/:id', requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        if (isDbReady()) {
            await Product.findByIdAndDelete(id);
            return res.json({ success: true });
        }
        const idx = memoryProducts.findIndex(p => p.id === id);
        if (idx !== -1) memoryProducts.splice(idx, 1);
        return res.json({ success: true });
    } catch (err) {
        console.error("Mahsulot o'chirishda xato:", err);
        return res.status(500).json({ success: false, error: "O'chirishda xato" });
    }
});

// --- BUYURTMALAR API ---
app.get('/api/orders', requireAdmin, async (req, res) => {
    try {
        if (isDbReady()) {
            const list = await Order.find().sort({ timestamp: -1 }).limit(100);
            return res.json({ success: true, orders: list.map(serializeOrder) });
        }
        return res.json({ success: true, orders: memoryOrders.map(serializeOrder) });
    } catch (err) {
        return res.status(500).json({ success: false, error: 'Buyurtmalarni yuklashda xato' });
    }
});

app.patch('/api/orders/:id', requireAdmin, async (req, res) => {
    try {
        const { status } = req.body || {};
        const allowed = ['Yangi', 'Tasdiqlandi', 'Yetkazildi', 'Bekor qilindi'];
        if (!allowed.includes(status)) {
            return res.status(400).json({ success: false, error: "Noto'g'ri holat" });
        }
        if (isDbReady()) {
            const updated = await Order.findByIdAndUpdate(req.params.id, { status }, { new: true });
            if (!updated) return res.status(404).json({ success: false, error: 'Buyurtma topilmadi' });
            return res.json({ success: true, order: serializeOrder(updated) });
        }
        const ord = memoryOrders.find(o => o.id === req.params.id);
        if (ord) ord.status = status;
        return res.json({ success: true });
    } catch (err) {
        return res.status(500).json({ success: false, error: 'Holatni yangilashda xato' });
    }
});

app.delete('/api/orders/:id', requireAdmin, async (req, res) => {
    try {
        if (isDbReady()) {
            await Order.findByIdAndDelete(req.params.id);
        } else {
            const idx = memoryOrders.findIndex(o => o.id === req.params.id);
            if (idx !== -1) memoryOrders.splice(idx, 1);
        }
        return res.json({ success: true });
    } catch (err) {
        return res.status(500).json({ success: false, error: "O'chirishda xato" });
    }
});

app.post('/api/order', async (req, res) => {
    try {
        const { name, phone, address, total, cart, items } = req.body || {};
        const cleanName = typeof name === 'string' ? name.trim() : '';
        const cleanPhone = typeof phone === 'string' ? phone.trim() : '';
        const cleanAddress = typeof address === 'string' ? address.trim() : '';
        const orderItems = Array.isArray(cart) ? cart : Array.isArray(items) ? items : [];

        if (!cleanName || !cleanPhone || !cleanAddress || orderItems.length === 0) {
            return res.status(400).json({ success: false, error: "Ma'lumotlar to'liq emas!" });
        }

        const orderCode = 'VL-' + Date.now().toString().slice(-6);
        const now = new Date();
        const dateStr = now.toLocaleString('uz-UZ');
        const totalNum = parsePrice(total);
        const formattedTotal = totalNum ? formatPrice(totalNum) : String(total || "0 so'm");

        let msg = `🚨 YANGI BUYURTMA #${orderCode}\n`;
        msg += `🕒 Vaqt: ${dateStr}\n\n`;
        msg += `👤 Mijoz: ${cleanName}\n`;
        msg += `📞 Telefon: ${cleanPhone}\n`;
        msg += `📍 Manzil: ${cleanAddress}\n\n`;
        msg += `🛍 Kiyimlar:\n`;

        orderItems.forEach((item, index) => {
            const title = typeof item === 'string' ? item : (item?.name || item?.title || 'Mahsulot');
            const sizeText = item?.size ? ` [${item.size}]` : '';
            const qty = item?.qty ?? item?.quantity ?? 1;
            const rawPrice = item?.price ?? item?.priceNum;
            const priceText = rawPrice !== undefined && rawPrice !== null && rawPrice !== ''
                ? (typeof rawPrice === 'number' || !String(rawPrice).includes("so'm") ? formatPrice(rawPrice) : String(rawPrice))
                : '';
            msg += `${index + 1}. ${title}${sizeText}${priceText ? ` — ${priceText}` : ''} (${qty} ta)\n`;
        });

        msg += `\n💰 Jami: ${formattedTotal}`;

        const orderPayload = {
            orderCode,
            name: cleanName,
            phone: cleanPhone,
            address: cleanAddress,
            items: orderItems,
            total: totalNum,
            totalStr: formattedTotal,
            status: 'Yangi',
            message: msg,
            timestamp: now
        };

        if (isDbReady()) {
            await Order.create(orderPayload);
        } else {
            memoryOrders.unshift({ ...orderPayload, id: String(Date.now()) });
        }

        let sentCount = 0;
        if (!bot) {
            console.warn('⚠️ Zakaz tushdi, lekin bot o\'chiq (BOT_TOKEN yo\'q).');
        } else if (admins.size === 0) {
            console.warn('⚠️ Zakaz tushdi, lekin birorta admin ulanmagan. Botga /start yuboring yoki ADMIN_CHAT_ID o\'rnating.');
        }
        if (bot) {
            for (const adminId of admins) {
                try {
                    const chunks = splitTelegramMessage(msg);
                    for (const part of chunks) {
                        await bot.telegram.sendMessage(adminId, part);
                    }
                    sentCount++;
                } catch (error) {
                    console.error(`Telegramga (${adminId}) yuborishda xato:`, error?.message || error);
                }
            }
        }

        return res.json({
            success: true,
            orderCode,
            notifiedAdmins: sentCount,
            message: `Buyurtma #${orderCode} qabul qilindi!`
        });
    } catch (error) {
        console.error('Buyurtma API xatosi:', error);
        return res.status(500).json({ success: false, error: 'Server xatosi' });
    }
});

// --- TELEGRAM BOT ---
let bot = null;
if (BOT_TOKEN) {
    bot = new Telegraf(BOT_TOKEN);

    bot.catch((err, ctx) => {
        console.error(`Telegram bot xatosi (${ctx?.updateType || 'unknown'}):`, err?.message || err);
    });

    const adminKeyboard = Markup.keyboard([
        ['📦 Oxirgi zakazlar', '🗑 Tozalash'],
        ['🚪 Chiqish']
    ]).resize();

    async function registerAdminChat(chatId) {
        if (!chatId) return;
        admins.add(chatId);
        saveAdminsToFile();
        console.log(`👤 Admin qo'shildi: ${chatId} (jami: ${admins.size})`);
        if (isDbReady()) {
            await TelegramAdmin.updateOne(
                { chatId },
                { chatId },
                { upsert: true }
            ).catch(() => {});
        }
    }

    bot.start(async (ctx) => {
        const chatId = ctx.chat?.id;
        await registerAdminChat(chatId);
        return ctx.reply(
            '✅ VOLIDAM by Soliya buyurtmalar boti faollashtirildi!\n\nSaytdan yangi zakaz tushganda darhol shu yerga xabar keladi.',
            adminKeyboard
        );
    });

    // /id — chat ID ni ko'rsatadi (ADMIN_CHAT_ID env uchun kerak bo'lsa)
    bot.command('id', (ctx) => ctx.reply(`Sizning chat ID: ${ctx.chat?.id}`));

    // /test — bot zakaz xabarlarini yubora olishini tekshiradi
    bot.command('test', async (ctx) => {
        const chatId = ctx.chat?.id;
        if (!admins.has(chatId)) return ctx.reply("⛔ Avval /start bosing.");
        return ctx.reply(`✅ Bot ishlayapti. Ulangan adminlar soni: ${admins.size}`);
    });

    bot.on('text', async (ctx, next) => {
        const text = (ctx.message?.text || '').trim();
        const chatId = ctx.chat?.id;

        if (chatId && (text === SECRET_PASS || text === ADMIN_PASS)) {
            await registerAdminChat(chatId);
            try { await ctx.deleteMessage(); } catch (_) {}
            return ctx.reply('✅ Admin sifatida ulandingiz! Yangi zakazlar shu yerga yuboriladi.', adminKeyboard);
        }
        return next();
    });

    bot.hears('📦 Oxirgi zakazlar', async (ctx) => {
        if (!admins.has(ctx.chat.id)) return ctx.reply("⛔ Botni faollashtirish uchun /start bosing.");
        try {
            const list = isDbReady()
                ? await Order.find().sort({ timestamp: -1 }).limit(10).lean()
                : memoryOrders.slice(0, 10);

            if (!list.length) return ctx.reply("📭 Hozircha zakazlar yo'q.", adminKeyboard);
            const message = list.map(o => o.message).reverse().join('\n\n-------------------\n\n');
            return sendLongReply(ctx, `📋 Oxirgi zakazlar:\n\n${message}`, adminKeyboard);
        } catch (err) {
            return ctx.reply('❌ Xatolik yuz berdi.', adminKeyboard);
        }
    });

    bot.hears('🗑 Tozalash', async (ctx) => {
        if (!admins.has(ctx.chat.id)) return ctx.reply("⛔ Botni faollashtirish uchun /start bosing.");
        try {
            if (isDbReady()) {
                await Order.deleteMany({});
            } else {
                memoryOrders.length = 0;
            }
            return ctx.reply('🗑 Zakazlar tarixi tozalandi!', adminKeyboard);
        } catch (err) {
            return ctx.reply('❌ Xatolik!', adminKeyboard);
        }
    });

    bot.hears('🚪 Chiqish', async (ctx) => {
        const chatId = ctx.chat?.id;
        if (chatId) {
            admins.delete(chatId);
            saveAdminsToFile();
            if (isDbReady()) {
                await TelegramAdmin.deleteOne({ chatId }).catch(() => {});
            }
        }
        return ctx.reply('🔒 Bildirishnomalar to‘xtatildi. Qayta ulanish uchun /start bosing.', Markup.removeKeyboard());
    });
} else {
    console.warn('⚠️ BOT_TOKEN kiritilmagan. Telegram bot ishga tushmaydi.');
}

// --- BAZAGA ULANISH VA ISHGA TUSHIRISH ---
async function connectDatabase() {
    if (!MONGODB_URI || MONGODB_URI.includes('<username>')) {
        console.warn("⚠️ MONGODB_URI kiritilmagan. Ma'lumotlar vaqtincha xotirada saqlanadi.");
        memoryProducts.push(...STARTER_PRODUCTS.map((p, i) => ({ ...p, id: String(i + 1), inStock: true })));
        return;
    }

    try {
        await mongoose.connect(MONGODB_URI);
        dbConnected = true;
        console.log('✅ MongoDB ulandi');

        const savedAdmins = await TelegramAdmin.find();
        savedAdmins.forEach(a => admins.add(a.chatId));

        const seeded = await Setting.findOne({ key: 'products_seeded' });
        const count = await Product.countDocuments();
        if (!seeded && count === 0) {
            await Product.insertMany(STARTER_PRODUCTS);
            await Setting.create({ key: 'products_seeded', value: true });
            console.log(`📦 ${STARTER_PRODUCTS.length} ta boshlang'ich mahsulot bazaga qo'shildi`);
        }
    } catch (err) {
        console.error('⚠️ MongoDB ulanmadi:', err?.message || err);
        memoryProducts.push(...STARTER_PRODUCTS.map((p, i) => ({ ...p, id: String(i + 1), inStock: true })));
    }
}

function scheduleBotRetry(delayMs) {
    if (shuttingDown || retryTimer) return;
    retryTimer = setTimeout(() => {
        retryTimer = null;
        launchBotOnce().catch(() => {});
    }, delayMs);
}

// 409 xatosi: bir xil token bilan ikkinchi nusxa (boshqa server/kompyuter/eski deploy) ishlayapti.
// Kod bitta jarayonda faqat bitta polling ishga tushiradi va xato bo'lsa, to'xtatib qayta urinadi.
async function launchBotOnce() {
    if (!bot || botRunning || botStarting || shuttingDown) return;
    botStarting = true;

    try {
        await bot.telegram.deleteWebhook({ drop_pending_updates: true }).catch(() => {});

        // MUHIM: Telegraf v4 da launch() polling davomida tugamaydi, shuning uchun await QILINMAYDI.
        bot.launch({ dropPendingUpdates: true }, () => {
            botRunning = true;
            botStarting = false;
            console.log('🤖 Telegram bot ishga tushdi!');
        }).catch(async (err) => {
            const msg = err?.message || String(err);
            console.error('Bot xatosi:', msg);
            botRunning = false;
            botStarting = false;

            // Eski polling siklini to'liq to'xtatamiz, so'ng qayta uramiz
            try { bot.stop('retry'); } catch (_) {}

            if (!shuttingDown) {
                const is409 = msg.includes('409');
                scheduleBotRetry(is409 ? 20000 : 10000);
            }
        });
    } catch (err) {
        botRunning = false;
        botStarting = false;
        console.error('Bot ishga tushirishda xato:', err?.message || err);
        scheduleBotRetry(10000);
    }
}

async function startServer() {
    await connectDatabase();
    app.listen(PORT, '0.0.0.0', () => console.log(`🌐 Server ishlayapti: http://localhost:${PORT}`));
    await launchBotOnce();
}

async function shutdown(signal) {
    shuttingDown = true;
    if (retryTimer) clearTimeout(retryTimer);
    try {
        if (bot && botRunning) bot.stop(signal);
    } catch (_) {}
    setTimeout(() => process.exit(0), 500);
}

process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));

process.on('unhandledRejection', (reason) => {
    console.error('Unhandled rejection:', reason?.message || reason);
});

startServer().catch(err => {
    console.error('Server xatosi:', err);
    process.exit(1);
});
