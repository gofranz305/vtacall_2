const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');

const { PORT, NODE_ENV, IS_PROD, CORS_ORIGIN } = require('./lib/config');
const { encryptField, decryptField, generateHmac } = require('./lib/crypto');
const logger = require('./lib/logger');
const { createScheduledDiskBackup, syncNowToFirestore } = require('./lib/db');
const { csrfProtection } = require('./lib/middleware');
const createAuthRouter = require('./lib/routes/auth');
const createClinicalRouter = require('./lib/routes/clinical');
const createAdminRouter = require('./lib/routes/admin');

const app = express();
app.set('trust proxy', 1);

// Security Headers via Helmet + Strict CSP (self-hosted vendor scripts, no unsafe-inline scripts, no third-party QR CDN)
// Note: disable upgrade-insecure-requests & HSTS outside production so phones connecting over plain HTTP LAN
// (http://192.168.x.x:3000) do not get their CSS/JS/images broken by forced https:// upgrades.
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      scriptSrcAttr: ["'none'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
      imgSrc: ["'self'", 'data:', 'blob:'],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
      baseUri: ["'self'"],
      upgradeInsecureRequests: IS_PROD ? [] : null
    }
  },
  strictTransportSecurity: IS_PROD ? undefined : false,
  crossOriginOpenerPolicy: IS_PROD ? { policy: 'same-origin' } : false,
  crossOriginEmbedderPolicy: false
}));

// Restricted CORS (LAN private IPv4 / localhost allowed ONLY outside production;
// in production, allows explicit CORS_ORIGIN, platform URL env vars, or exact same-origin requests when CORS_ORIGIN is unset)
const explicitCorsOrigins = CORS_ORIGIN
  ? CORS_ORIGIN.split(',').map(s => s.trim()).filter(Boolean)
  : [];

const platformOrigins = [
  process.env.RENDER_EXTERNAL_URL,
  process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : '',
  process.env.FLY_APP_NAME ? `https://${process.env.FLY_APP_NAME}.fly.dev` : ''
].filter(Boolean);

const allowedOrigins = explicitCorsOrigins.length > 0
  ? [...new Set([...explicitCorsOrigins, ...platformOrigins])]
  : [...new Set(['http://localhost:3000', 'http://127.0.0.1:3000', ...platformOrigins])];

app.use(cors((req, callback) => {
  const origin = req.headers && req.headers.origin;
  if (!origin) return callback(null, { origin: true, credentials: true });

  if (allowedOrigins.includes(origin)) {
    return callback(null, { origin: true, credentials: true });
  }

  const host = req.get && req.get('host');
  if (explicitCorsOrigins.length === 0 && host) {
    const sameOriginUrl = `${req.protocol || 'http'}://${host}`;
    if (origin === sameOriginUrl) {
      return callback(null, { origin: true, credentials: true });
    }
  }

  if (!IS_PROD && /^http:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+)(:\d+)?$/.test(origin)) {
    return callback(null, { origin: true, credentials: true });
  }

  return callback(new Error('CORS origin not allowed'));
}));

// Allow up to 4mb JSON exclusively for base64-encoded 2MB COR upload; keep 2mb everywhere else
app.use('/api/verification/cor', express.json({ limit: '4mb' }));

// Reduced body size limit (2 MB)
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// Rate Limiters
const isTestEnv = NODE_ENV === 'test' || process.argv.some(a => a.includes('test'));

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isTestEnv ? 5000 : 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests from this IP, please try again later.' }
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isTestEnv ? 5000 : 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please wait 15 minutes before trying again.' }
});

const verifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isTestEnv ? 5000 : 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many certificate verification queries. Please slow down.' }
});

app.use('/api/', apiLimiter);
app.use('/api/', csrfProtection);

// Health check endpoint for cloud hosts (Render, Railway, Fly.io)
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', env: NODE_ENV, uptime: Math.floor(process.uptime()) });
});

// Static Frontend
app.use(express.static(path.join(__dirname, 'public')));

// Modular API Routers
app.use(createAuthRouter({ authLimiter }));
app.use(createClinicalRouter({ verifyLimiter }));
app.use(createAdminRouter());

// Fallback route to safely serve index.html for client-side routing
app.use((req, res, next) => {
  if (req.method === 'GET' && !req.path.startsWith('/api')) {
    const indexPath = path.resolve(__dirname, 'public', 'index.html');
    return res.sendFile(indexPath, (err) => {
      if (err && !res.headersSent) res.status(404).end();
    });
  }
  res.status(404).json({ error: 'Endpoint not found' });
});

// Centralized Error Handler
app.use((err, req, res, next) => {
  logger.error('UNHANDLED_SERVER_ERROR', {
    method: req.method,
    path: req.originalUrl,
    error: err.message
  });
  if (!res.headersSent) {
    res.status(err.status || 500).json({ error: err.message || 'Internal server error' });
  }
});

// Scheduled Automatic Backups (every 6 hours, unref'd so test runner exits cleanly)
const backupInterval = setInterval(() => {
  createScheduledDiskBackup();
}, 6 * 60 * 60 * 1000);
if (backupInterval.unref) backupInterval.unref();

// Start Server (binds to 0.0.0.0 so phones on the same Wi-Fi/hotspot can connect)
if (require.main === module) {
  const os = require('os');
  app.listen(PORT, '0.0.0.0', () => {
    const nets = os.networkInterfaces();
    const lanUrls = [];
    for (const name of Object.keys(nets)) {
      for (const net of nets[name] || []) {
        if (net.family === 'IPv4' && !net.internal) {
          lanUrls.push(`http://${net.address}:${PORT}`);
        }
      }
    }
    logger.info('SERVER_STARTED', { port: PORT, env: NODE_ENV, lanUrls });
    console.log(`=======================================================`);
    console.log(` VitaCall Server running!`);
    console.log(` • Local PC:       http://localhost:${PORT}`);
    lanUrls.forEach(url => console.log(` • Phone / Wi-Fi:  ${url}`));
    console.log(` USTP Villanueva Campus - Health Request & Monitoring`);
    console.log(`=======================================================`);
    syncNowToFirestore().then((synced) => {
      if (synced) logger.info('FIREBASE_INITIAL_SYNC_COMPLETE', {});
    });
  });
}

app.encryptField = encryptField;
app.decryptField = decryptField;
app.generateHmac = generateHmac;
module.exports = app;
