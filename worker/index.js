/**
 * HoloFram Studio & Media API — Cloudflare Worker v3
 *
 * - DarkChat Auth JWT validation & DarkChat user search for photo tagging
 * - 100% original-quality binary streaming directly into bound R2 bucket
 * - Gallery Studio settings (Themes, Shapes, 3D Drift, Full-Bleed QR), Music, PIN,
 *   Collections, Pin/Reorder, People Tags + Saved Contacts, Reactions, Guestbook & Pings
 */

const ALLOWED_ORIGINS = new Set([
  'https://bossrachun9696-stack.github.io',
  'http://localhost:3000',
  'http://localhost:5173',
  'http://localhost:8080',
  'http://127.0.0.1:5500',
  'http://127.0.0.1:8080',
]);

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

const MIME_TO_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'image/tiff': 'tiff',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-m4v': 'm4v',
  'video/ogg': 'ogv',
  'video/3gpp': '3gp',
  'video/x-matroska': 'mkv',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/webm': 'weba',
  'audio/flac': 'flac',
};

function getCorsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const extraOrigin = env.ALLOWED_ORIGIN || '';
  const isAllowed = ALLOWED_ORIGINS.has(origin) || (extraOrigin && origin === extraOrigin);
  return {
    'Access-Control-Allow-Origin': isAllowed ? origin : 'https://bossrachun9696-stack.github.io',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-File-Name, X-Caption, X-Album-Tag',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function jsonResponse(data, status, corsHeaders) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders },
  });
}

function safeDecodeHeader(value, fallback = '') {
  if (!value) return fallback;
  try { return decodeURIComponent(value); } catch { return value; }
}

function pickExtension(fileName, contentType, fallbackExt = 'bin') {
  const cleanType = (contentType || '').split(';')[0].trim().toLowerCase();
  if (MIME_TO_EXT[cleanType]) return MIME_TO_EXT[cleanType];
  const dotIdx = (fileName || '').lastIndexOf('.');
  if (dotIdx !== -1) {
    const ext = fileName.slice(dotIdx + 1).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (ext.length >= 2 && ext.length <= 5) return ext;
  }
  return fallbackExt;
}

function isValidUuid(str) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str || '');
}

function normalizeSocialUrl(raw) {
  const s = (raw || '').trim();
  if (!s) return { url: '', type: '' };
  let url = s;
  if (!/^https?:\/\//i.test(url)) {
    if (url.startsWith('@')) url = `https://www.instagram.com/${url.slice(1)}`;
    else url = `https://${url}`;
  }
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return { url: '', type: '' };
    const host = u.hostname.toLowerCase();
    let type = 'link';
    if (host.includes('m.me') || host.includes('messenger.com')) type = 'messenger';
    else if (host.includes('facebook.com') || host.includes('fb.com') || host.includes('fb.me')) type = 'facebook';
    else if (host.includes('instagram.com') || host.includes('instagr.am')) type = 'instagram';
    else if (host.includes('line.me')) type = 'line';
    return { url: u.toString().slice(0, 300), type };
  } catch {
    return { url: '', type: '' };
  }
}

function sanitizePeopleTags(input) {
  if (!Array.isArray(input)) return null;
  const cleaned = [];
  for (const item of input.slice(0, 20)) {
    if (!item || typeof item !== 'object') continue;
    const name = typeof item.name === 'string' ? item.name.trim().slice(0, 60) : '';
    if (!name) continue;
    const x = Number.isFinite(Number(item.x)) ? Math.max(5, Math.min(95, Number(item.x))) : 50;
    const y = Number.isFinite(Number(item.y)) ? Math.max(8, Math.min(92, Number(item.y))) : 50;
    const social = normalizeSocialUrl(item.social_url || '');
    const avatarUrl = typeof item.avatar_url === 'string' && /^https?:\/\//i.test(item.avatar_url.trim())
      ? item.avatar_url.trim().slice(0, 500)
      : '';
    cleaned.push({
      id: typeof item.id === 'string' && item.id.length <= 48 ? item.id : crypto.randomUUID(),
      name,
      avatar_url: avatarUrl,
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
      darkchat_user_id: isValidUuid(item.darkchat_user_id) ? item.darkchat_user_id : null,
      holofram_username: typeof item.holofram_username === 'string'
        ? item.holofram_username.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32)
        : '',
      social_url: social.url,
      social_type: social.type,
    });
  }
  return cleaned;
}

function sanitizeGallerySettings(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const out = {};

  const validBgModes = new Set(['space', 'pure_black', 'light', 'custom_image', 'custom_video']);
  if (typeof input.bg_mode === 'string' && validBgModes.has(input.bg_mode)) out.bg_mode = input.bg_mode;
  if (typeof input.bg_dim === 'number' && Number.isFinite(input.bg_dim)) out.bg_dim = Math.max(0, Math.min(90, Math.round(input.bg_dim)));
  if (typeof input.bg_blur === 'number' && Number.isFinite(input.bg_blur)) out.bg_blur = Math.max(0, Math.min(30, Math.round(input.bg_blur)));

  const validShapes = new Set(['rounded', 'circle', 'hexagon', 'heart', 'diamond', 'polaroid', 'mixed']);
  if (typeof input.card_shape === 'string' && validShapes.has(input.card_shape)) out.card_shape = input.card_shape;

  const validFrames = new Set(['neon', 'glass', 'frameless']);
  if (typeof input.frame_style === 'string' && validFrames.has(input.frame_style)) out.frame_style = input.frame_style;

  const validViews = new Set(['spatial', 'slideshow', 'grid']);
  if (typeof input.default_view === 'string' && validViews.has(input.default_view)) out.default_view = input.default_view;

  if (typeof input.slideshow_interval === 'number' && Number.isFinite(input.slideshow_interval)) {
    out.slideshow_interval = Math.max(2, Math.min(20, Math.round(input.slideshow_interval)));
  }

  const validDriftModes = new Set(['left', 'diagonal', 'up']);
  if (typeof input.drift_mode === 'string' && validDriftModes.has(input.drift_mode)) out.drift_mode = input.drift_mode;

  const validDriftSpeeds = new Set(['off', 'slow', 'normal', 'fast']);
  if (typeof input.drift_speed === 'string' && validDriftSpeeds.has(input.drift_speed)) out.drift_speed = input.drift_speed;

  const validQrTemplates = new Set(['glass_overlay', 'floating_corner', 'magazine', 'cyber_full', 'white', 'oled_dark', 'polaroid', 'cyber_neon']);
  if (typeof input.qr_template === 'string' && validQrTemplates.has(input.qr_template)) out.qr_template = input.qr_template;

  if (typeof input.guestbook_enabled === 'boolean') out.guestbook_enabled = input.guestbook_enabled;
  if (typeof input.reactions_enabled === 'boolean') out.reactions_enabled = input.reactions_enabled;
  if (typeof input.music_title === 'string') out.music_title = input.music_title.trim().slice(0, 80);

  // WebAR Welcome Settings
  if (typeof input.ar_enabled === 'boolean') out.ar_enabled = input.ar_enabled;
  const validArKeyModes = new Set(['green', 'blue', 'hologram']);
  if (typeof input.ar_key_mode === 'string' && validArKeyModes.has(input.ar_key_mode)) out.ar_key_mode = input.ar_key_mode;
  if (typeof input.ar_cta_text === 'string') out.ar_cta_text = input.ar_cta_text.trim().slice(0, 80);

  return Object.keys(out).length ? out : null;
}

async function verifyDarkChatUser(request, env) {
  const authHeader = request.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) return { error: 'Missing Bearer token', status: 401 };
  const token = authHeader.slice(7).trim();
  if (!token) return { error: 'Empty Bearer token', status: 401 };

  const res = await fetch(`${env.DARKCHAT_SUPABASE_URL}/auth/v1/user`, {
    method: 'GET',
    headers: { apikey: env.DARKCHAT_ANON_KEY, Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return { error: 'Invalid or expired DarkChat session', status: 401 };

  const user = await res.json();
  if (!user || !isValidUuid(user.id)) return { error: 'Invalid user payload from DarkChat Auth', status: 401 };
  return { user, token };
}

async function callHoloFramRpc(env, rpcName, payload) {
  const res = await fetch(`${env.HOLOFRAM_SUPABASE_URL}/rest/v1/rpc/${rpcName}`, {
    method: 'POST',
    headers: {
      apikey: env.HOLOFRAM_ANON_KEY,
      Authorization: `Bearer ${env.HOLOFRAM_ANON_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ p_worker_secret: env.HOLOFRAM_WORKER_SECRET, ...payload }),
  });
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = { message: text }; }
  if (!res.ok) {
    const err = new Error(parsed?.message || `Supabase RPC ${rpcName} failed (${res.status})`);
    err.code = parsed?.code || '';
    err.status = res.status;
    throw err;
  }
  return parsed;
}

async function fetchHoloFramProfile(env, userId) {
  const url = `${env.HOLOFRAM_SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=*`;
  const res = await fetch(url, { headers: { apikey: env.HOLOFRAM_ANON_KEY, Authorization: `Bearer ${env.HOLOFRAM_ANON_KEY}` } });
  if (!res.ok) return null;
  const rows = await res.json();
  return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
}

async function fetchDarkChatProfile(env, userId, token) {
  try {
    const url = `${env.DARKCHAT_SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=username,nickname,avatar_url,avatar&limit=1`;
    const res = await fetch(url, { headers: { apikey: env.DARKCHAT_ANON_KEY, Authorization: `Bearer ${token}` } });
    if (!res.ok) return null;
    const rows = await res.json();
    return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
  } catch { return null; }
}

async function streamUploadToR2(request, env, storageKey, contentType, originalFileName, qualityTag = 'original-100') {
  const contentLengthHeader = request.headers.get('Content-Length');
  const declaredBytes = contentLengthHeader ? Number(contentLengthHeader) : null;
  if (declaredBytes !== null && (!Number.isFinite(declaredBytes) || declaredBytes <= 0)) {
    throw Object.assign(new Error('Empty file payload'), { status: 400 });
  }
  if (declaredBytes !== null && declaredBytes > MAX_UPLOAD_BYTES) {
    throw Object.assign(new Error('ไฟล์มีขนาดเกิน 100 MB'), { status: 413 });
  }
  const putOptions = {
    httpMetadata: { contentType, cacheControl: 'public, max-age=31536000, immutable' },
    customMetadata: { originalFilename: (originalFileName || '').slice(0, 200), quality: qualityTag },
  };
  if (declaredBytes !== null && request.body) {
    const obj = await env.R2_BUCKET.put(storageKey, request.body, putOptions);
    return obj?.size ?? declaredBytes;
  }
  const buf = await request.arrayBuffer();
  if (!buf.byteLength) throw Object.assign(new Error('Empty file payload'), { status: 400 });
  if (buf.byteLength > MAX_UPLOAD_BYTES) throw Object.assign(new Error('ไฟล์มีขนาดเกิน 100 MB'), { status: 413 });
  const obj = await env.R2_BUCKET.put(storageKey, buf, putOptions);
  return obj?.size ?? buf.byteLength;
}

export default {
  async fetch(request, env, ctx) {
    const corsHeaders = getCorsHeaders(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders });

    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    try {
      // =======================================================================
      // PUBLIC ENDPOINTS
      // =======================================================================
      if (request.method === 'GET' && pathname === '/health') {
        return jsonResponse({ ok: true, service: 'holofram-api', version: '3.2', storage: 'r2-original-100-plus-webp-thumbs', webar: true }, 200, corsHeaders);
      }

      if (request.method === 'POST' && pathname === '/api/public/verify-pin') {
        const body = await request.json().catch(() => ({}));
        const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
        const pin = typeof body.pin === 'string' ? body.pin.trim() : '';
        if (!username || !/^[0-9]{4,6}$/.test(pin)) {
          return jsonResponse({ valid: false, error: 'กรุณากรอกรหัส PIN 4-6 หลัก' }, 400, corsHeaders);
        }
        const result = await callHoloFramRpc(env, 'worker_verify_album_pin', { p_username: username, p_pin: pin });
        if (!result?.valid) return jsonResponse({ valid: false, error: result?.error || 'รหัส PIN ไม่ถูกต้อง' }, 403, corsHeaders);
        return jsonResponse(result, 200, corsHeaders);
      }

      const publicLikeMatch = pathname.match(/^\/api\/public\/media\/([0-9a-f-]{36})\/like$/i);
      if (publicLikeMatch && request.method === 'POST') {
        const mediaId = publicLikeMatch[1];
        const likesCount = await callHoloFramRpc(env, 'worker_like_media', { p_media_id: mediaId });
        return jsonResponse({ id: mediaId, likes_count: likesCount }, 200, corsHeaders);
      }

      if (request.method === 'POST' && pathname === '/api/public/guestbook') {
        const body = await request.json().catch(() => ({}));
        const ownerId = typeof body.owner_id === 'string' ? body.owner_id.trim() : '';
        const authorName = typeof body.author_name === 'string' ? body.author_name.trim() : '';
        const message = typeof body.message === 'string' ? body.message.trim() : '';
        if (!isValidUuid(ownerId)) return jsonResponse({ error: 'Invalid album owner' }, 400, corsHeaders);
        if (authorName.length < 1 || authorName.length > 60) return jsonResponse({ error: 'กรุณาใส่ชื่อของคุณ (1-60 ตัวอักษร)' }, 400, corsHeaders);
        if (message.length < 1 || message.length > 300) return jsonResponse({ error: 'กรุณาใส่ข้อความ (1-300 ตัวอักษร)' }, 400, corsHeaders);
        const entry = await callHoloFramRpc(env, 'worker_add_guestbook', {
          p_owner_id: ownerId, p_author_name: authorName, p_message: message,
        });
        return jsonResponse({ entry }, 201, corsHeaders);
      }

      // POST /api/public/ping — Visitor sends quick message to a tagged person / owner (no DarkChat login required)
      if (request.method === 'POST' && pathname === '/api/public/ping') {
        const body = await request.json().catch(() => ({}));
        const ownerId = typeof body.owner_id === 'string' ? body.owner_id.trim() : '';
        const mediaId = isValidUuid(body.media_id) ? body.media_id : null;
        const targetUserId = isValidUuid(body.target_user_id) ? body.target_user_id : null;
        const targetName = typeof body.target_name === 'string' ? body.target_name.trim() : '';
        const senderName = typeof body.sender_name === 'string' ? body.sender_name.trim() : '';
        const message = typeof body.message === 'string' ? body.message.trim() : '';
        if (!isValidUuid(ownerId)) return jsonResponse({ error: 'Invalid album owner' }, 400, corsHeaders);
        if (!targetName || !senderName || !message) return jsonResponse({ error: 'กรุณากรอกชื่อและข้อความให้ครบถ้วน' }, 400, corsHeaders);

        const ping = await callHoloFramRpc(env, 'worker_add_photo_ping', {
          p_owner_id: ownerId,
          p_media_id: mediaId,
          p_target_user_id: targetUserId,
          p_target_name: targetName,
          p_sender_name: senderName,
          p_message: message,
        });
        return jsonResponse({ ping }, 201, corsHeaders);
      }

      // =======================================================================
      // AUTHENTICATED OWNER ENDPOINTS (DarkChat JWT required)
      // =======================================================================
      const auth = await verifyDarkChatUser(request, env);
      if (auth.error) return jsonResponse({ error: auth.error }, auth.status, corsHeaders);
      const { user, token } = auth;

      // GET /api/darkchat/search?q=... — Search DarkChat profiles to tag on photos
      if (request.method === 'GET' && pathname === '/api/darkchat/search') {
        const qRaw = (url.searchParams.get('q') || '').trim();
        const qSafe = qRaw.replace(/[(),*"'\\]/g, '').slice(0, 40);
        if (!qSafe) return jsonResponse({ users: [] }, 200, corsHeaders);

        const dcUrl =
          `${env.DARKCHAT_SUPABASE_URL}/rest/v1/profiles` +
          `?or=(username.ilike.*${encodeURIComponent(qSafe)}*,nickname.ilike.*${encodeURIComponent(qSafe)}*)` +
          `&select=id,username,nickname,avatar_url,avatar&limit=10`;
        const dcRes = await fetch(dcUrl, {
          headers: { apikey: env.DARKCHAT_ANON_KEY, Authorization: `Bearer ${token}` },
        });
        const dcRows = dcRes.ok ? await dcRes.json() : [];
        const list = Array.isArray(dcRows) ? dcRows : [];

        // Cross-check if any matched DarkChat users also have HoloFram galleries
        const ids = list.map((r) => r.id).filter(isValidUuid);
        const hfMap = new Map();
        if (ids.length) {
          const hfUrl = `${env.HOLOFRAM_SUPABASE_URL}/rest/v1/profiles?id=in.(${ids.join(',')})&select=id,username,display_name,avatar_url`;
          const hfRes = await fetch(hfUrl, {
            headers: { apikey: env.HOLOFRAM_ANON_KEY, Authorization: `Bearer ${env.HOLOFRAM_ANON_KEY}` },
          });
          if (hfRes.ok) {
            const hfRows = await hfRes.json();
            if (Array.isArray(hfRows)) hfRows.forEach((h) => hfMap.set(h.id, h));
          }
        }

        const users = list.map((r) => {
          const hf = hfMap.get(r.id);
          const avatarCandidate = hf?.avatar_url || r.avatar_url || (typeof r.avatar === 'string' && /^https?:\/\//i.test(r.avatar) ? r.avatar : '');
          return {
            id: r.id,
            name: hf?.display_name || r.nickname || r.username || 'ผู้ใช้ DarkChat',
            username: r.username || '',
            avatar_url: avatarCandidate,
            holofram_username: hf?.username || '',
          };
        });
        return jsonResponse({ users }, 200, corsHeaders);
      }

      // GET /api/owner/data
      if (request.method === 'GET' && pathname === '/api/owner/data') {
        const data = await callHoloFramRpc(env, 'worker_list_owner_data', { p_user_id: user.id });
        return jsonResponse(
          data || { media: [], guestbook: [], saved_people: [], pings: [], tagged_in_media: [] },
          200,
          corsHeaders
        );
      }

      // POST /api/profile/ensure
      if (request.method === 'POST' && pathname === '/api/profile/ensure') {
        let body = {};
        try { body = await request.json(); } catch {}
        const existing = await fetchHoloFramProfile(env, user.id);
        if (existing) return jsonResponse({ profile: existing }, 200, corsHeaders);

        const dcProfile = await fetchDarkChatProfile(env, user.id, token);
        const preferredUsername = body.username || user.user_metadata?.username || dcProfile?.username || (user.email ? user.email.split('@')[0] : '');
        const preferredDisplay = body.display_name || user.user_metadata?.display_name || dcProfile?.nickname || dcProfile?.username || preferredUsername;
        const preferredAvatar = body.avatar_url || dcProfile?.avatar_url || (typeof dcProfile?.avatar === 'string' && /^https?:\/\//i.test(dcProfile.avatar) ? dcProfile.avatar : '');

        const profile = await callHoloFramRpc(env, 'worker_ensure_profile', {
          p_user_id: user.id, p_username: preferredUsername, p_display_name: preferredDisplay, p_avatar_url: preferredAvatar,
        });
        return jsonResponse({ profile }, 200, corsHeaders);
      }

      // PATCH /api/profile
      if (request.method === 'PATCH' && pathname === '/api/profile') {
        const body = await request.json();
        const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : null;
        if (username !== null && !/^[a-z0-9_-]{2,32}$/.test(username)) {
          return jsonResponse({ error: 'Username ต้องเป็นภาษาอังกฤษตัวเล็ก ตัวเลข _ หรือ - (2-32 ตัวอักษร)' }, 400, corsHeaders);
        }
        const accentColor = typeof body.accent_color === 'string' ? body.accent_color.trim() : null;
        if (accentColor !== null && !/^#[0-9A-Fa-f]{6}$/.test(accentColor)) {
          return jsonResponse({ error: 'รูปแบบสี Hex ไม่ถูกต้อง' }, 400, corsHeaders);
        }
        const gallerySettings = sanitizeGallerySettings(body.gallery_settings);
        try {
          const profile = await callHoloFramRpc(env, 'worker_update_profile', {
            p_user_id: user.id,
            p_username: username,
            p_display_name: typeof body.display_name === 'string' ? body.display_name.trim().slice(0, 60) : null,
            p_bio: typeof body.bio === 'string' ? body.bio.trim().slice(0, 200) : null,
            p_accent_color: accentColor,
            p_qr_caption: typeof body.qr_caption === 'string' ? body.qr_caption.trim().slice(0, 120) : null,
            p_gallery_settings: gallerySettings,
          });
          return jsonResponse({ profile }, 200, corsHeaders);
        } catch (err) {
          if (err.code === '23505') return jsonResponse({ error: 'Username นี้มีผู้ใช้งานแล้ว กรุณาเลือกชื่ออื่น', code: '23505' }, 409, corsHeaders);
          throw err;
        }
      }

      // POST /api/profile/pin
      if (request.method === 'POST' && pathname === '/api/profile/pin') {
        const body = await request.json().catch(() => ({}));
        const enabled = Boolean(body.enabled);
        const pin = typeof body.pin === 'string' ? body.pin.trim() : null;
        if (enabled && pin && !/^[0-9]{4,6}$/.test(pin)) {
          return jsonResponse({ error: 'รหัส PIN ต้องเป็นตัวเลข 4-6 หลักเท่านั้น' }, 400, corsHeaders);
        }
        const profile = await callHoloFramRpc(env, 'worker_set_album_pin', {
          p_user_id: user.id, p_enabled: enabled, p_pin: pin || null,
        });
        return jsonResponse({ profile }, 200, corsHeaders);
      }

      // POST /api/profile/avatar
      if (request.method === 'POST' && pathname === '/api/profile/avatar') {
        const contentType = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
        if (!contentType.startsWith('image/')) return jsonResponse({ error: 'กรุณาอัปโหลดไฟล์รูปภาพเท่านั้น' }, 400, corsHeaders);
        const fileName = safeDecodeHeader(request.headers.get('X-File-Name'), 'avatar.jpg');
        const ext = pickExtension(fileName, contentType, 'jpg');
        const storagePath = `${user.id}/avatar/${Date.now()}_${crypto.randomUUID().slice(0, 8)}.${ext}`;
        const currentProfile = await fetchHoloFramProfile(env, user.id);
        const oldAvatarPath = currentProfile?.avatar_storage_path || null;
        await streamUploadToR2(request, env, storagePath, contentType, fileName);
        const publicUrl = `${env.R2_PUBLIC_BASE_URL.replace(/\/+$/, '')}/${storagePath}`;
        try {
          const profile = await callHoloFramRpc(env, 'worker_update_profile', {
            p_user_id: user.id, p_avatar_url: publicUrl, p_avatar_storage_path: storagePath,
          });
          if (oldAvatarPath && oldAvatarPath.startsWith(`${user.id}/avatar/`) && oldAvatarPath !== storagePath) {
            ctx.waitUntil(env.R2_BUCKET.delete(oldAvatarPath).catch(() => {}));
          }
          return jsonResponse({ profile, file_url: publicUrl, storage_path: storagePath }, 200, corsHeaders);
        } catch (dbErr) {
          ctx.waitUntil(env.R2_BUCKET.delete(storagePath).catch(() => {}));
          throw dbErr;
        }
      }

      // POST/DELETE /api/profile/asset/:kind (bg, music, qr_cover, tag_avatar, ar_video, ar_mind)
      const assetMatch = pathname.match(/^\/api\/profile\/asset\/(bg|music|qr_cover|tag_avatar|ar_video|ar_mind)$/);
      if (assetMatch && request.method === 'POST') {
        const kind = assetMatch[1];
        const contentType = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
        const fileName = safeDecodeHeader(request.headers.get('X-File-Name'), kind);

        if (kind === 'bg' && !contentType.startsWith('image/') && !contentType.startsWith('video/')) {
          return jsonResponse({ error: 'พื้นหลังรองรับเฉพาะไฟล์รูปภาพหรือวิดีโอเท่านั้น' }, 400, corsHeaders);
        }
        if (kind === 'music' && !contentType.startsWith('audio/')) {
          return jsonResponse({ error: 'เพลงประกอบรองรับเฉพาะไฟล์เสียงเท่านั้น' }, 400, corsHeaders);
        }
        if (kind === 'ar_video' && !contentType.startsWith('video/')) {
          return jsonResponse({ error: 'วิดีโอ WebAR รองรับเฉพาะไฟล์วิดีโอ (MP4/WEBM/MOV) เท่านั้น' }, 400, corsHeaders);
        }
        if ((kind === 'qr_cover' || kind === 'tag_avatar') && !contentType.startsWith('image/')) {
          return jsonResponse({ error: 'รองรับเฉพาะไฟล์รูปภาพเท่านั้น' }, 400, corsHeaders);
        }

        const fallbackExt = kind === 'music' ? 'mp3' : kind === 'ar_mind' ? 'mind' : (kind === 'ar_video' || contentType.startsWith('video/')) ? 'mp4' : 'jpg';
        const ext = kind === 'ar_mind' ? 'mind' : pickExtension(fileName, contentType, fallbackExt);
        const effectiveContentType = kind === 'ar_mind' ? 'application/octet-stream' : contentType;
        const storagePath = `${user.id}/assets/${kind}_${Date.now()}_${crypto.randomUUID().slice(0, 8)}.${ext}`;
        await streamUploadToR2(request, env, storagePath, effectiveContentType, fileName);
        const publicUrl = `${env.R2_PUBLIC_BASE_URL.replace(/\/+$/, '')}/${storagePath}`;

        if (kind === 'tag_avatar') {
          return jsonResponse({ file_url: publicUrl, storage_path: storagePath }, 200, corsHeaders);
        }

        const currentProfile = await fetchHoloFramProfile(env, user.id);
        const curSettings = currentProfile?.gallery_settings || {};
        const oldPathKey =
          kind === 'bg' ? 'bg_storage_path'
          : kind === 'music' ? 'music_storage_path'
          : kind === 'qr_cover' ? 'qr_cover_storage_path'
          : kind === 'ar_video' ? 'ar_video_storage_path'
          : 'ar_mind_storage_path';
        const oldAssetPath = curSettings[oldPathKey] || null;

        const settingsPatch =
          kind === 'bg'
            ? { bg_mode: contentType.startsWith('video/') ? 'custom_video' : 'custom_image', bg_url: publicUrl, bg_storage_path: storagePath }
            : kind === 'music'
              ? { music_url: publicUrl, music_storage_path: storagePath, music_title: fileName.replace(/\.[^/.]+$/, '').slice(0, 80) }
              : kind === 'qr_cover'
                ? { qr_cover_url: publicUrl, qr_cover_storage_path: storagePath }
                : kind === 'ar_video'
                  ? { ar_video_url: publicUrl, ar_video_storage_path: storagePath }
                  : { ar_mind_url: publicUrl, ar_mind_storage_path: storagePath, ar_enabled: true };

        try {
          const profile = await callHoloFramRpc(env, 'worker_update_profile', { p_user_id: user.id, p_gallery_settings: settingsPatch });
          if (oldAssetPath && oldAssetPath.startsWith(`${user.id}/assets/`) && oldAssetPath !== storagePath) {
            ctx.waitUntil(env.R2_BUCKET.delete(oldAssetPath).catch(() => {}));
          }
          return jsonResponse({ profile, file_url: publicUrl, storage_path: storagePath }, 200, corsHeaders);
        } catch (dbErr) {
          ctx.waitUntil(env.R2_BUCKET.delete(storagePath).catch(() => {}));
          throw dbErr;
        }
      }

      if (assetMatch && request.method === 'DELETE' && assetMatch[1] !== 'tag_avatar') {
        const kind = assetMatch[1];
        const currentProfile = await fetchHoloFramProfile(env, user.id);
        const curSettings = currentProfile?.gallery_settings || {};
        const oldPathKey =
          kind === 'bg' ? 'bg_storage_path'
          : kind === 'music' ? 'music_storage_path'
          : kind === 'qr_cover' ? 'qr_cover_storage_path'
          : kind === 'ar_video' ? 'ar_video_storage_path'
          : 'ar_mind_storage_path';
        const oldAssetPath = curSettings[oldPathKey] || null;
        const settingsPatch =
          kind === 'bg' ? { bg_mode: 'pure_black', bg_url: '', bg_storage_path: '' }
          : kind === 'music' ? { music_url: '', music_storage_path: '', music_title: '' }
          : kind === 'qr_cover' ? { qr_cover_url: '', qr_cover_storage_path: '' }
          : kind === 'ar_video' ? { ar_video_url: '', ar_video_storage_path: '' }
          : { ar_mind_url: '', ar_mind_storage_path: '' };
        const profile = await callHoloFramRpc(env, 'worker_update_profile', { p_user_id: user.id, p_gallery_settings: settingsPatch });
        if (oldAssetPath && oldAssetPath.startsWith(`${user.id}/assets/`)) {
          ctx.waitUntil(env.R2_BUCKET.delete(oldAssetPath).catch(() => {}));
        }
        return jsonResponse({ profile }, 200, corsHeaders);
      }

      // POST /api/saved-people — Save/remember a tagged person for 1-click reuse
      if (request.method === 'POST' && pathname === '/api/saved-people') {
        const body = await request.json().catch(() => ({}));
        const name = typeof body.name === 'string' ? body.name.trim().slice(0, 60) : '';
        if (!name) return jsonResponse({ error: 'กรุณาระบุชื่อบุคคล' }, 400, corsHeaders);
        const social = normalizeSocialUrl(body.social_url || '');
        const person = await callHoloFramRpc(env, 'worker_upsert_saved_person', {
          p_owner_id: user.id,
          p_name: name,
          p_avatar_url: typeof body.avatar_url === 'string' ? body.avatar_url.trim().slice(0, 500) : '',
          p_avatar_storage_path: typeof body.avatar_storage_path === 'string' ? body.avatar_storage_path.trim().slice(0, 300) : null,
          p_darkchat_user_id: isValidUuid(body.darkchat_user_id) ? body.darkchat_user_id : null,
          p_holofram_username: typeof body.holofram_username === 'string' ? body.holofram_username.trim().toLowerCase().slice(0, 32) : '',
          p_social_url: social.url,
          p_social_type: social.type,
        });
        return jsonResponse({ person }, 200, corsHeaders);
      }

      const savedPersonMatch = pathname.match(/^\/api\/saved-people\/([0-9a-f-]{36})$/i);
      if (savedPersonMatch && request.method === 'DELETE') {
        const deleted = await callHoloFramRpc(env, 'worker_delete_saved_person', {
          p_owner_id: user.id, p_person_id: savedPersonMatch[1],
        });
        if (deleted?.avatar_storage_path && deleted.avatar_storage_path.startsWith(`${user.id}/assets/tag_avatar_`)) {
          ctx.waitUntil(env.R2_BUCKET.delete(deleted.avatar_storage_path).catch(() => {}));
        }
        return jsonResponse({ deleted: true, id: savedPersonMatch[1] }, 200, corsHeaders);
      }

      // POST /api/media/upload
      if (request.method === 'POST' && pathname === '/api/media/upload') {
        const contentType = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
        const isImage = contentType.startsWith('image/');
        const isVideo = contentType.startsWith('video/');
        if (!isImage && !isVideo) return jsonResponse({ error: 'รองรับเฉพาะไฟล์รูปภาพและวิดีโอเท่านั้น' }, 400, corsHeaders);
        const fileType = isVideo ? 'video' : 'image';
        const fileName = safeDecodeHeader(request.headers.get('X-File-Name'), `memory.${fileType === 'video' ? 'mp4' : 'jpg'}`);
        const caption = safeDecodeHeader(request.headers.get('X-Caption'), '').trim().slice(0, 300);
        const albumTag = safeDecodeHeader(request.headers.get('X-Album-Tag'), '').trim().slice(0, 40);
        const ext = pickExtension(fileName, contentType, fileType === 'video' ? 'mp4' : 'jpg');
        const storagePath = `${user.id}/${fileType}s/${Date.now()}_${crypto.randomUUID().slice(0, 8)}.${ext}`;
        const uploadedBytes = await streamUploadToR2(request, env, storagePath, contentType, fileName);
        const publicUrl = `${env.R2_PUBLIC_BASE_URL.replace(/\/+$/, '')}/${storagePath}`;
        try {
          const media = await callHoloFramRpc(env, 'worker_insert_media', {
            p_user_id: user.id, p_file_url: publicUrl, p_storage_path: storagePath, p_file_type: fileType,
            p_caption: caption, p_mime_type: contentType, p_file_size: uploadedBytes, p_album_tag: albumTag,
          });
          return jsonResponse({ media }, 201, corsHeaders);
        } catch (dbErr) {
          ctx.waitUntil(env.R2_BUCKET.delete(storagePath).catch(() => {}));
          throw dbErr;
        }
      }

      // POST /api/media/:id/thumb — Attach lightweight WebP preview / video poster (keeps 100% original untouched!)
      const mediaThumbMatch = pathname.match(/^\/api\/media\/([0-9a-f-]{36})\/thumb$/i);
      if (mediaThumbMatch && request.method === 'POST') {
        const mediaId = mediaThumbMatch[1];
        const contentType = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
        if (!contentType.startsWith('image/')) {
          return jsonResponse({ error: 'ภาพพรีวิวต้องเป็นไฟล์รูปภาพ (WebP/JPEG/PNG) เท่านั้น' }, 400, corsHeaders);
        }
        const fileName = safeDecodeHeader(request.headers.get('X-File-Name'), `thumb_${mediaId}.webp`);
        const ext = pickExtension(fileName, contentType, 'webp');
        const thumbPath = `${user.id}/thumbs/${mediaId}_${Date.now()}.${ext}`;
        await streamUploadToR2(request, env, thumbPath, contentType, fileName, 'preview-webp');
        const thumbUrl = `${env.R2_PUBLIC_BASE_URL.replace(/\/+$/, '')}/${thumbPath}`;
        try {
          const result = await callHoloFramRpc(env, 'worker_set_media_thumb', {
            p_user_id: user.id,
            p_media_id: mediaId,
            p_thumb_url: thumbUrl,
            p_thumb_storage_path: thumbPath,
          });
          if (result?.old_thumb_path && result.old_thumb_path.startsWith(`${user.id}/thumbs/`) && result.old_thumb_path !== thumbPath) {
            ctx.waitUntil(env.R2_BUCKET.delete(result.old_thumb_path).catch(() => {}));
          }
          return jsonResponse({ media: result?.media || null, thumb_url: thumbUrl, thumb_storage_path: thumbPath }, 200, corsHeaders);
        } catch (dbErr) {
          ctx.waitUntil(env.R2_BUCKET.delete(thumbPath).catch(() => {}));
          throw dbErr;
        }
      }

      // POST /api/media/reorder
      if (request.method === 'POST' && pathname === '/api/media/reorder') {
        const body = await request.json().catch(() => ({}));
        const ids = Array.isArray(body.ordered_ids) ? body.ordered_ids.filter(isValidUuid) : [];
        if (!ids.length) return jsonResponse({ error: 'Invalid ordered_ids array' }, 400, corsHeaders);
        const updated = await callHoloFramRpc(env, 'worker_reorder_media', { p_user_id: user.id, p_ordered_ids: ids });
        return jsonResponse({ updated }, 200, corsHeaders);
      }

      // PATCH /api/media/:id (caption, album_tag, is_pinned, sort_order, people_tags)
      const mediaMatch = pathname.match(/^\/api\/media\/([0-9a-f-]{36})$/i);
      if (mediaMatch && request.method === 'PATCH') {
        const mediaId = mediaMatch[1];
        const body = await request.json();
        const peopleTags = body.people_tags !== undefined ? sanitizePeopleTags(body.people_tags) : null;
        const media = await callHoloFramRpc(env, 'worker_update_media_meta', {
          p_user_id: user.id,
          p_media_id: mediaId,
          p_caption: typeof body.caption === 'string' ? body.caption.trim().slice(0, 300) : null,
          p_album_tag: typeof body.album_tag === 'string' ? body.album_tag.trim().slice(0, 40) : null,
          p_is_pinned: typeof body.is_pinned === 'boolean' ? body.is_pinned : null,
          p_sort_order: typeof body.sort_order === 'number' && Number.isFinite(body.sort_order) ? Math.round(body.sort_order) : null,
          p_people_tags: peopleTags,
        });
        return jsonResponse({ media }, 200, corsHeaders);
      }

      // DELETE /api/media/:id
      if (mediaMatch && request.method === 'DELETE') {
        const mediaId = mediaMatch[1];
        const deleted = await callHoloFramRpc(env, 'worker_delete_media', { p_user_id: user.id, p_media_id: mediaId });
        if (deleted?.storage_path && deleted.storage_path.startsWith(`${user.id}/`)) {
          await env.R2_BUCKET.delete(deleted.storage_path);
        }
        if (deleted?.thumb_storage_path && deleted.thumb_storage_path.startsWith(`${user.id}/thumbs/`)) {
          ctx.waitUntil(env.R2_BUCKET.delete(deleted.thumb_storage_path).catch(() => {}));
        }
        return jsonResponse({ deleted: true, id: mediaId }, 200, corsHeaders);
      }

      // DELETE /api/guestbook/:id
      const gbMatch = pathname.match(/^\/api\/guestbook\/([0-9a-f-]{36})$/i);
      if (gbMatch && request.method === 'DELETE') {
        await callHoloFramRpc(env, 'worker_delete_guestbook', { p_owner_id: user.id, p_entry_id: gbMatch[1] });
        return jsonResponse({ deleted: true, id: gbMatch[1] }, 200, corsHeaders);
      }

      // DELETE /api/pings/:id
      const pingMatch = pathname.match(/^\/api\/pings\/([0-9a-f-]{36})$/i);
      if (pingMatch && request.method === 'DELETE') {
        await callHoloFramRpc(env, 'worker_delete_photo_ping', { p_user_id: user.id, p_ping_id: pingMatch[1] });
        return jsonResponse({ deleted: true, id: pingMatch[1] }, 200, corsHeaders);
      }

      return jsonResponse({ error: 'Not Found' }, 404, corsHeaders);
    } catch (err) {
      console.error(JSON.stringify({ event: 'worker_error', path: pathname, method: request.method, error: err.message }));
      const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
      return jsonResponse({ error: err.message || 'Internal Server Error' }, status, corsHeaders);
    }
  },
};
