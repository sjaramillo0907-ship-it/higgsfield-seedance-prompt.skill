// Galería de clientes — servidor principal
// Las fotos originales se guardan byte a byte, sin recomprimir. Las miniaturas
// y vistas previas son copias aparte que solo se usan para mostrar la galería.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const sharp = require('sharp');
const archiver = require('archiver');
const cookieSession = require('cookie-session');
const bcrypt = require('bcryptjs');
const { customAlphabet } = require('nanoid');
const Store = require('./lib/db');

// ---------- Configuración ----------
const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const SESSION_SECRET = process.env.SESSION_SECRET || '';
const STUDIO_NAME = process.env.STUDIO_NAME || 'Mi Estudio';
const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB) || 300;

if (!ADMIN_PASSWORD || !SESSION_SECRET) {
  console.error(
    '\n  Falta configuración. Define ADMIN_PASSWORD y SESSION_SECRET.\n' +
      '  Ejemplo:  ADMIN_PASSWORD=miClave SESSION_SECRET=$(openssl rand -hex 32) npm start\n'
  );
  process.exit(1);
}

const ORIGINALS = path.join(DATA_DIR, 'originals');
const CACHE = path.join(DATA_DIR, 'cache');
const TMP = path.join(DATA_DIR, 'tmp');
for (const d of [ORIGINALS, CACHE, TMP]) fs.mkdirSync(d, { recursive: true });

const db = new Store(path.join(DATA_DIR, 'db.json'));
const newId = customAlphabet('0123456789abcdefghijklmnopqrstuvwxyz', 12);
const newSlug = customAlphabet('23456789abcdefghjkmnpqrstuvwxyz', 10);

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.tif', '.tiff', '.gif', '.avif']);
const SIZES = { thumb: 700, preview: 2400 };

// ---------- App ----------
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use(
  cookieSession({
    name: 'gal',
    keys: [SESSION_SECRET],
    maxAge: 30 * 24 * 3600 * 1000,
    sameSite: 'lax',
    httpOnly: true,
  })
);

// ---------- Utilidades ----------
const originalPath = (g, p) => path.join(ORIGINALS, g.id, p.file);
const cachePath = (g, p, size) => path.join(CACHE, g.id, `${p.id}_${size}.webp`);

function isExpired(g) {
  if (!g.expiresAt) return false;
  const end = g.expiresAt.length === 10 ? g.expiresAt + 'T23:59:59' : g.expiresAt;
  return new Date(end).getTime() < Date.now();
}

function safeName(name) {
  return String(name).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 200) || 'foto';
}

async function buildDerivatives(g, p) {
  const src = originalPath(g, p);
  fs.mkdirSync(path.join(CACHE, g.id), { recursive: true });
  try {
    const meta = await sharp(src).metadata();
    // EXIF orientation: ancho/alto visibles
    const rotated = meta.orientation && meta.orientation >= 5;
    p.width = rotated ? meta.height : meta.width;
    p.height = rotated ? meta.width : meta.height;
    for (const [size, px] of Object.entries(SIZES)) {
      await sharp(src)
        .rotate()
        .resize({ width: px, height: px, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: size === 'thumb' ? 78 : 86 })
        .toFile(cachePath(g, p, size));
    }
    p.previewable = true;
  } catch (e) {
    // Formato que no se puede previsualizar (RAW, HEIC…): igual se puede descargar
    p.previewable = false;
  }
}

function publicGallery(g) {
  return {
    slug: g.slug,
    title: g.title,
    client: g.client,
    eventDate: g.eventDate,
    allowDownload: g.allowDownload,
    coverId: g.coverId || (g.photos[0] && g.photos[0].id) || null,
    favorites: g.favorites,
    submission: g.submission ? { submittedAt: g.submission.submittedAt } : null,
    photos: g.photos.map((p) => ({
      id: p.id,
      name: p.name,
      width: p.width,
      height: p.height,
      size: p.size,
      previewable: p.previewable,
    })),
  };
}

function adminGallery(g) {
  return {
    ...publicGallery(g),
    id: g.id,
    hasPassword: !!g.passwordHash,
    expiresAt: g.expiresAt,
    createdAt: g.createdAt,
    downloads: g.downloads || 0,
    views: g.views || 0,
    submission: g.submission || null,
    totalSize: g.photos.reduce((s, p) => s + (p.size || 0), 0),
  };
}

// ---------- Autenticación de administrador ----------
function timingSafeEqualStr(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

const attempts = new Map(); // límite simple de intentos por IP
function tooManyAttempts(key) {
  const now = Date.now();
  const list = (attempts.get(key) || []).filter((t) => now - t < 15 * 60 * 1000);
  attempts.set(key, list);
  return list.length >= 10;
}
function recordAttempt(key) {
  attempts.get(key).push(Date.now());
}

app.post('/api/admin/login', (req, res) => {
  const key = 'admin:' + req.ip;
  if (tooManyAttempts(key)) return res.status(429).json({ error: 'Demasiados intentos. Espera 15 minutos.' });
  if (!timingSafeEqualStr(req.body.password || '', ADMIN_PASSWORD)) {
    recordAttempt(key);
    return res.status(401).json({ error: 'Contraseña incorrecta' });
  }
  req.session.admin = true;
  res.json({ ok: true });
});

app.post('/api/admin/logout', (req, res) => {
  req.session.admin = false;
  res.json({ ok: true });
});

function requireAdmin(req, res, next) {
  if (req.session && req.session.admin) return next();
  res.status(401).json({ error: 'No autorizado' });
}

function loadGallery(req, res, next) {
  const g = db.byId(req.params.id);
  if (!g) return res.status(404).json({ error: 'Galería no encontrada' });
  req.gallery = g;
  next();
}

// ---------- API de administrador ----------
app.get('/api/admin/me', (req, res) => res.json({ admin: !!(req.session && req.session.admin), studio: STUDIO_NAME }));

app.get('/api/admin/galleries', requireAdmin, (req, res) => {
  const list = [...db.galleries].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json(list.map(adminGallery));
});

app.post('/api/admin/galleries', requireAdmin, async (req, res) => {
  const { title, client, eventDate, password, allowDownload = true, expiresAt } = req.body;
  if (!title || !String(title).trim()) return res.status(400).json({ error: 'El título es obligatorio' });
  const g = {
    id: newId(),
    slug: newSlug(),
    title: String(title).trim().slice(0, 140),
    client: String(client || '').trim().slice(0, 140),
    eventDate: eventDate || null,
    passwordHash: password ? await bcrypt.hash(String(password), 10) : null,
    allowDownload: !!allowDownload,
    expiresAt: expiresAt || null,
    coverId: null,
    photos: [],
    favorites: [],
    submission: null,
    downloads: 0,
    views: 0,
    createdAt: new Date().toISOString(),
  };
  db.galleries.push(g);
  db.save();
  res.json(adminGallery(g));
});

app.patch('/api/admin/galleries/:id', requireAdmin, loadGallery, async (req, res) => {
  const g = req.gallery;
  const b = req.body;
  if (b.title !== undefined) g.title = String(b.title).trim().slice(0, 140) || g.title;
  if (b.client !== undefined) g.client = String(b.client).trim().slice(0, 140);
  if (b.eventDate !== undefined) g.eventDate = b.eventDate || null;
  if (b.allowDownload !== undefined) g.allowDownload = !!b.allowDownload;
  if (b.expiresAt !== undefined) g.expiresAt = b.expiresAt || null;
  if (b.coverId !== undefined && g.photos.some((p) => p.id === b.coverId)) g.coverId = b.coverId;
  if (b.removePassword) g.passwordHash = null;
  if (b.password) g.passwordHash = await bcrypt.hash(String(b.password), 10);
  if (b.resetSelection) {
    g.favorites = [];
    g.submission = null;
  }
  if (Array.isArray(b.order)) {
    const pos = new Map(b.order.map((id, i) => [id, i]));
    g.photos.sort((x, y) => (pos.get(x.id) ?? 1e9) - (pos.get(y.id) ?? 1e9));
  }
  db.save();
  res.json(adminGallery(g));
});

app.delete('/api/admin/galleries/:id', requireAdmin, loadGallery, (req, res) => {
  const g = req.gallery;
  fs.rmSync(path.join(ORIGINALS, g.id), { recursive: true, force: true });
  fs.rmSync(path.join(CACHE, g.id), { recursive: true, force: true });
  db.data.galleries = db.galleries.filter((x) => x.id !== g.id);
  db.save();
  res.json({ ok: true });
});

const upload = multer({
  storage: multer.diskStorage({ destination: TMP }),
  limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024, files: 50 },
});

app.post('/api/admin/galleries/:id/photos', requireAdmin, loadGallery, upload.array('photos'), async (req, res) => {
  const g = req.gallery;
  const added = [];
  fs.mkdirSync(path.join(ORIGINALS, g.id), { recursive: true });
  for (const f of req.files || []) {
    // multer entrega el nombre en latin1; lo pasamos a UTF-8 para conservar tildes y ñ
    const name = safeName(Buffer.from(f.originalname, 'latin1').toString('utf8'));
    const ext = path.extname(name).toLowerCase();
    const p = {
      id: newId(),
      name,
      file: '',
      size: f.size,
      width: null,
      height: null,
      previewable: false,
      uploadedAt: new Date().toISOString(),
    };
    p.file = p.id + (ext || '');
    // Se mueve el archivo tal cual: cero recompresión
    fs.renameSync(f.path, originalPath(g, p));
    if (IMAGE_EXT.has(ext) || !ext) await buildDerivatives(g, p);
    g.photos.push(p);
    added.push(p);
  }
  db.save();
  res.json(adminGallery(g));
});

app.delete('/api/admin/galleries/:id/photos/:pid', requireAdmin, loadGallery, (req, res) => {
  const g = req.gallery;
  const p = g.photos.find((x) => x.id === req.params.pid);
  if (!p) return res.status(404).json({ error: 'Foto no encontrada' });
  fs.rmSync(originalPath(g, p), { force: true });
  for (const s of Object.keys(SIZES)) fs.rmSync(cachePath(g, p, s), { force: true });
  g.photos = g.photos.filter((x) => x.id !== p.id);
  g.favorites = g.favorites.filter((id) => id !== p.id);
  if (g.coverId === p.id) g.coverId = null;
  db.save();
  res.json(adminGallery(g));
});

// Lista de la selección del cliente en texto (para buscarla en Lightroom, etc.)
app.get('/api/admin/galleries/:id/selection.txt', requireAdmin, loadGallery, (req, res) => {
  const g = req.gallery;
  const names = g.photos.filter((p) => g.favorites.includes(p.id)).map((p) => p.name);
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="seleccion-${g.slug}.txt"`);
  res.send(names.join('\n') + '\n');
});

// Imágenes para el panel (no pasan por la contraseña del cliente)
app.get('/api/admin/galleries/:id/photos/:pid/:size', requireAdmin, loadGallery, (req, res) => {
  sendDerivative(req.gallery, req.params.pid, req.params.size, res);
});

// ---------- API pública (clientes) ----------
function loadPublic(req, res, next) {
  const g = db.bySlug(req.params.slug);
  if (!g) return res.status(404).json({ error: 'Galería no encontrada' });
  if (isExpired(g) && !(req.session && req.session.admin))
    return res.status(410).json({ error: 'Esta galería ha expirado. Contacta a tu fotógrafo.' });
  req.gallery = g;
  next();
}

function isUnlocked(req, g) {
  if (!g.passwordHash) return true;
  if (req.session && req.session.admin) return true;
  return !!(req.session && req.session.unlocked && req.session.unlocked.includes(g.id));
}

function requireUnlocked(req, res, next) {
  if (isUnlocked(req, req.gallery)) return next();
  res.status(401).json({ error: 'locked' });
}

app.get('/api/g/:slug', loadPublic, (req, res) => {
  const g = req.gallery;
  if (!isUnlocked(req, g)) {
    return res.json({ locked: true, title: g.title, client: g.client, studio: STUDIO_NAME });
  }
  if (!(req.session && req.session.admin)) {
    g.views = (g.views || 0) + 1;
    db.save();
  }
  res.json({ locked: false, studio: STUDIO_NAME, ...publicGallery(g) });
});

app.post('/api/g/:slug/unlock', loadPublic, async (req, res) => {
  const g = req.gallery;
  const key = 'g:' + g.id + ':' + req.ip;
  if (tooManyAttempts(key)) return res.status(429).json({ error: 'Demasiados intentos. Espera 15 minutos.' });
  if (!g.passwordHash || (await bcrypt.compare(String(req.body.password || ''), g.passwordHash))) {
    req.session.unlocked = [...new Set([...(req.session.unlocked || []), g.id])];
    return res.json({ ok: true });
  }
  recordAttempt(key);
  res.status(401).json({ error: 'Contraseña incorrecta' });
});

function sendDerivative(g, pid, size, res) {
  if (!SIZES[size]) return res.status(404).end();
  const p = g.photos.find((x) => x.id === pid);
  if (!p) return res.status(404).end();
  const file = cachePath(g, p, size);
  if (!p.previewable || !fs.existsSync(file)) return res.status(404).end();
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  res.sendFile(file);
}

app.get('/api/g/:slug/photos/:pid/:size', loadPublic, requireUnlocked, (req, res, next) => {
  if (!SIZES[req.params.size]) return next();
  sendDerivative(req.gallery, req.params.pid, req.params.size, res);
});

// Descarga del ORIGINAL, exactamente los mismos bytes que se subieron
app.get('/api/g/:slug/photos/:pid/original', loadPublic, requireUnlocked, (req, res) => {
  const g = req.gallery;
  const isAdmin = req.session && req.session.admin;
  if (!g.allowDownload && !isAdmin) return res.status(403).json({ error: 'Descargas desactivadas' });
  const p = g.photos.find((x) => x.id === req.params.pid);
  if (!p) return res.status(404).end();
  if (!isAdmin) {
    g.downloads = (g.downloads || 0) + 1;
    db.save();
  }
  res.download(originalPath(g, p), p.name);
});

// ZIP con los originales. Se usa "store" (sin compresión): los JPG ya están
// comprimidos, así que el ZIP es más rápido y los archivos quedan intactos.
app.get('/api/g/:slug/download.zip', loadPublic, requireUnlocked, (req, res) => {
  const g = req.gallery;
  const isAdmin = req.session && req.session.admin;
  if (!g.allowDownload && !isAdmin) return res.status(403).json({ error: 'Descargas desactivadas' });
  let photos = g.photos;
  if (req.query.set === 'favorites') photos = photos.filter((p) => g.favorites.includes(p.id));
  else if (req.query.ids) {
    const ids = new Set(String(req.query.ids).split(','));
    photos = photos.filter((p) => ids.has(p.id));
  }
  if (!photos.length) return res.status(400).json({ error: 'No hay fotos para descargar' });
  if (!isAdmin) {
    g.downloads = (g.downloads || 0) + photos.length;
    db.save();
  }
  const zipName = safeName(`${g.title}${req.query.set === 'favorites' ? ' - favoritas' : ''}`) + '.zip';
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(zipName)}`);
  const zip = archiver('zip', { store: true });
  zip.on('error', () => res.destroy());
  zip.pipe(res);
  const used = new Set();
  for (const p of photos) {
    let n = p.name;
    let i = 1;
    while (used.has(n.toLowerCase())) {
      const ext = path.extname(p.name);
      n = `${path.basename(p.name, ext)} (${i++})${ext}`;
    }
    used.add(n.toLowerCase());
    zip.file(originalPath(g, p), { name: n });
  }
  zip.finalize();
});

// Favoritas (corazones) — se guardan en el servidor para que el fotógrafo las vea
app.post('/api/g/:slug/favorites', loadPublic, requireUnlocked, (req, res) => {
  const g = req.gallery;
  const { photoId, value } = req.body;
  if (!g.photos.some((p) => p.id === photoId)) return res.status(404).json({ error: 'Foto no encontrada' });
  const set = new Set(g.favorites);
  value ? set.add(photoId) : set.delete(photoId);
  g.favorites = g.photos.map((p) => p.id).filter((id) => set.has(id));
  db.save();
  res.json({ favorites: g.favorites });
});

// El cliente confirma su selección (con nombre y comentario opcional)
app.post('/api/g/:slug/submit', loadPublic, requireUnlocked, (req, res) => {
  const g = req.gallery;
  g.submission = {
    name: String(req.body.name || '').slice(0, 140),
    note: String(req.body.note || '').slice(0, 2000),
    count: g.favorites.length,
    submittedAt: new Date().toISOString(),
  };
  db.save();
  res.json({ ok: true });
});

// ---------- Páginas ----------
const PUBLIC = path.join(__dirname, 'public');
app.use('/assets', express.static(path.join(PUBLIC, 'assets'), { maxAge: '1h' }));
app.get('/', (req, res) => res.redirect('/admin'));
app.get('/admin', (req, res) => res.sendFile(path.join(PUBLIC, 'admin.html')));
app.get('/g/:slug', (req, res) => res.sendFile(path.join(PUBLIC, 'gallery.html')));

app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    return res.status(413).json({ error: err.code === 'LIMIT_FILE_SIZE' ? `Archivo mayor a ${MAX_UPLOAD_MB} MB` : err.message });
  }
  console.error(err);
  res.status(500).json({ error: 'Error interno' });
});

app.listen(PORT, () => {
  console.log(`\n  ${STUDIO_NAME} — galería de clientes`);
  console.log(`  Panel:  http://localhost:${PORT}/admin\n`);
});
