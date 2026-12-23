/**
 * HoloFram Media & Profile API — Cloudflare Worker
 *
 * - Authenticates every write request against DarkChat Supabase Auth JWT
 * - Streams 100% original-quality images & videos directly into bound R2 bucket (zero compression/re-encoding)
 * - Syncs profiles & media metadata with HoloFram Supabase via secret-protected RPCs
 */

const ALLOWED_ORIGINS = new Set([
  'https://bossrachun9696-stack.github.io',
  'http://localhost:3000',
  'http://localhost:5173',
  'http://localhost:8080',
  'http://127.0.0.1:5500',
  'http://127.0.0.1:8080',
]);

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB (Cloudflare Workers Free/Pro request body cap)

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
};

function getCorsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const extraOrigin = env.ALLOWED_ORIGIN || '';
  const isAllowed =
    ALLOWED_ORIGINS.has(origin) ||
    (extraOrigin && origin === extraOrigin);

  return {
    'Access-Control-Allow-Origin': isAllowed ? origin : 'https://bossrachun9696-stack.github.io',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-File-Name, X-Caption',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function jsonResponse(data, status, corsHeaders) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders,
    },
  });
}

function safeDecodeHeader(value, fallback = '') {
  if (!value) return fallback;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function pickExtension(fileName, contentType, fileType) {
  const cleanType = (contentType || '').split(';')[0].trim().toLowerCase();
  if (MIME_TO_EXT[cleanType]) return MIME_TO_EXT[cleanType];

  const dotIdx = (fileName || '').lastIndexOf('.');
  if (dotIdx !== -1) {
    const ext = fileName.slice(dotIdx + 1).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (ext.length >= 2 && ext.length <= 5) return ext;
  }
  return fileType === 'video' ? 'mp4' : 'jpg';
}

function isValidUuid(str) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str || '');
}

async function verifyDarkChatUser(request, env) {
  const authHeader = request.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    return { error: 'Missing Bearer token', status: 401 };
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return { error: 'Empty Bearer token', status: 401 };
  }

  const res = await fetch(`${env.DARKCHAT_SUPABASE_URL}/auth/v1/user`, {
    method: 'GET',
    headers: {
      apikey: env.DARKCHAT_ANON_KEY,
      Authorization: `Bearer ${token}`,
    },
  });

  if (!res.ok) {
    return { error: 'Invalid or expired DarkChat session', status: 401 };
  }

  const user = await res.json();
  if (!user || !isValidUuid(user.id)) {
    return { error: 'Invalid user payload from DarkChat Auth', status: 401 };
  }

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
    body: JSON.stringify({
      p_worker_secret: env.HOLOFRAM_WORKER_SECRET,
      ...payload,
    }),
  });

  const text = await res.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = { message: text };
  }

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
  const res = await fetch(url, {
    headers: {
      apikey: env.HOLOFRAM_ANON_KEY,
      Authorization: `Bearer ${env.HOLOFRAM_ANON_KEY}`,
    },
  });
  if (!res.ok) return null;
  const rows = await res.json();
  return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
}

async function fetchDarkChatProfile(env, userId, token) {
  try {
    const url = `${env.DARKCHAT_SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=username,nickname,avatar_url,avatar&limit=1`;
    const res = await fetch(url, {
      headers: {
        apikey: env.DARKCHAT_ANON_KEY,
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) return null;
    const rows = await res.json();
    return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
  } catch {
    return null;
  }
}

async function streamUploadToR2(request, env, storageKey, contentType, originalFileName) {
  const contentLengthHeader = request.headers.get('Content-Length');
  const declaredBytes = contentLengthHeader ? Number(contentLengthHeader) : null;

  if (declaredBytes !== null && (!Number.isFinite(declaredBytes) || declaredBytes <= 0)) {
    throw Object.assign(new Error('Empty file payload'), { status: 400 });
  }
  if (declaredBytes !== null && declaredBytes > MAX_UPLOAD_BYTES) {
    throw Object.assign(new Error('ไฟล์มีขนาดเกิน 100 MB'), { status: 413 });
  }

  const putOptions = {
    httpMetadata: {
      contentType,
      cacheControl: 'public, max-age=31536000, immutable',
    },
    customMetadata: {
      originalFilename: (originalFileName || '').slice(0, 200),
      quality: 'original-100',
    },
  };

  // Stream raw bytes directly to R2 with zero compression / zero re-encoding
  if (declaredBytes !== null && request.body) {
    const obj = await env.R2_BUCKET.put(storageKey, request.body, putOptions);
    return obj?.size ?? declaredBytes;
  }

  // Fallback when Content-Length header is omitted
  const buf = await request.arrayBuffer();
  if (!buf.byteLength) {
    throw Object.assign(new Error('Empty file payload'), { status: 400 });
  }
  if (buf.byteLength > MAX_UPLOAD_BYTES) {
    throw Object.assign(new Error('ไฟล์มีขนาดเกิน 100 MB'), { status: 413 });
  }
  const obj = await env.R2_BUCKET.put(storageKey, buf, putOptions);
  return obj?.size ?? buf.byteLength;
}

export default {
  async fetch(request, env, ctx) {
    const corsHeaders = getCorsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    try {
      // Health check (public)
      if (request.method === 'GET' && pathname === '/health') {
        return jsonResponse({ ok: true, service: 'holofram-api', storage: 'r2-original-100' }, 200, corsHeaders);
      }

      // All /api/* endpoints require a valid DarkChat Auth JWT
      const auth = await verifyDarkChatUser(request, env);
      if (auth.error) {
        return jsonResponse({ error: auth.error }, auth.status, corsHeaders);
      }
      const { user, token } = auth;

      // -----------------------------------------------------------------------
      // POST /api/profile/ensure — Ensure user has a HoloFram profile
      // -----------------------------------------------------------------------
      if (request.method === 'POST' && pathname === '/api/profile/ensure') {
        let body = {};
        try {
          body = await request.json();
        } catch {
          body = {};
        }

        // Pull DarkChat profile defaults if user is logging into HoloFram for the first time
        const existing = await fetchHoloFramProfile(env, user.id);
        if (existing) {
          return jsonResponse({ profile: existing }, 200, corsHeaders);
        }

        const dcProfile = await fetchDarkChatProfile(env, user.id, token);
        const preferredUsername =
          body.username ||
          user.user_metadata?.username ||
          dcProfile?.username ||
          (user.email ? user.email.split('@')[0] : '');
        const preferredDisplay =
          body.display_name ||
          user.user_metadata?.display_name ||
          dcProfile?.nickname ||
          dcProfile?.username ||
          preferredUsername;
        const preferredAvatar =
          body.avatar_url ||
          dcProfile?.avatar_url ||
          dcProfile?.avatar ||
          '';

        const profile = await callHoloFramRpc(env, 'worker_ensure_profile', {
          p_user_id: user.id,
          p_username: preferredUsername,
          p_display_name: preferredDisplay,
          p_avatar_url: preferredAvatar,
        });

        return jsonResponse({ profile }, 200, corsHeaders);
      }

      // -----------------------------------------------------------------------
      // PATCH /api/profile — Update HoloFram profile settings
      // -----------------------------------------------------------------------
      if (request.method === 'PATCH' && pathname === '/api/profile') {
        const body = await request.json();
        const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : null;
        if (username !== null && !/^[a-z0-9_-]{2,32}$/.test(username)) {
          return jsonResponse(
            { error: 'Username ต้องเป็นภาษาอังกฤษตัวเล็ก ตัวเลข _ หรือ - (2-32 ตัวอักษร)' },
            400,
            corsHeaders
          );
        }

        const accentColor = typeof body.accent_color === 'string' ? body.accent_color.trim() : null;
        if (accentColor !== null && !/^#[0-9A-Fa-f]{6}$/.test(accentColor)) {
          return jsonResponse({ error: 'รูปแบบสี Hex ไม่ถูกต้อง' }, 400, corsHeaders);
        }

        try {
          const profile = await callHoloFramRpc(env, 'worker_update_profile', {
            p_user_id: user.id,
            p_username: username,
            p_display_name: typeof body.display_name === 'string' ? body.display_name.trim().slice(0, 60) : null,
            p_bio: typeof body.bio === 'string' ? body.bio.trim().slice(0, 200) : null,
            p_accent_color: accentColor,
            p_qr_caption: typeof body.qr_caption === 'string' ? body.qr_caption.trim().slice(0, 120) : null,
          });
          return jsonResponse({ profile }, 200, corsHeaders);
        } catch (err) {
          if (err.code === '23505') {
            return jsonResponse({ error: 'Username นี้มีผู้ใช้งานแล้ว กรุณาเลือกชื่ออื่น', code: '23505' }, 409, corsHeaders);
          }
          throw err;
        }
      }

      // -----------------------------------------------------------------------
      // POST /api/profile/avatar — Stream 100% original avatar image to R2
      // -----------------------------------------------------------------------
      if (request.method === 'POST' && pathname === '/api/profile/avatar') {
        const contentType = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
        if (!contentType.startsWith('image/')) {
          return jsonResponse({ error: 'กรุณาอัปโหลดไฟล์รูปภาพเท่านั้น' }, 400, corsHeaders);
        }

        const fileName = safeDecodeHeader(request.headers.get('X-File-Name'), 'avatar.jpg');
        const ext = pickExtension(fileName, contentType, 'image');
        const storagePath = `${user.id}/avatar/${Date.now()}_${crypto.randomUUID().slice(0, 8)}.${ext}`;

        const currentProfile = await fetchHoloFramProfile(env, user.id);
        const oldAvatarPath = currentProfile?.avatar_storage_path || null;

        await streamUploadToR2(request, env, storagePath, contentType, fileName);

        const baseUrl = env.R2_PUBLIC_BASE_URL.replace(/\/+$/, '');
        const publicUrl = `${baseUrl}/${storagePath}`;

        try {
          const profile = await callHoloFramRpc(env, 'worker_update_profile', {
            p_user_id: user.id,
            p_avatar_url: publicUrl,
            p_avatar_storage_path: storagePath,
          });

          // Clean up previous R2 avatar in background without blocking response
          if (oldAvatarPath && oldAvatarPath.startsWith(`${user.id}/avatar/`) && oldAvatarPath !== storagePath) {
            ctx.waitUntil(
              env.R2_BUCKET.delete(oldAvatarPath).catch((e) =>
                console.error(JSON.stringify({ event: 'old_avatar_cleanup_failed', key: oldAvatarPath, error: e.message }))
              )
            );
          }

          return jsonResponse({ profile, file_url: publicUrl, storage_path: storagePath }, 200, corsHeaders);
        } catch (dbErr) {
          ctx.waitUntil(env.R2_BUCKET.delete(storagePath).catch(() => {}));
          throw dbErr;
        }
      }

      // -----------------------------------------------------------------------
      // POST /api/media/upload — Stream 100% original image/video to R2 + DB
      // -----------------------------------------------------------------------
      if (request.method === 'POST' && pathname === '/api/media/upload') {
        const contentType = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
        const isImage = contentType.startsWith('image/');
        const isVideo = contentType.startsWith('video/');
        if (!isImage && !isVideo) {
          return jsonResponse({ error: 'รองรับเฉพาะไฟล์รูปภาพ (image/*) และวิดีโอ (video/*) เท่านั้น' }, 400, corsHeaders);
        }

        const fileType = isVideo ? 'video' : 'image';
        const fileName = safeDecodeHeader(request.headers.get('X-File-Name'), `memory.${fileType === 'video' ? 'mp4' : 'jpg'}`);
        const caption = safeDecodeHeader(request.headers.get('X-Caption'), '').trim().slice(0, 300);
        const ext = pickExtension(fileName, contentType, fileType);
        const storagePath = `${user.id}/${fileType}s/${Date.now()}_${crypto.randomUUID().slice(0, 8)}.${ext}`;

        const uploadedBytes = await streamUploadToR2(request, env, storagePath, contentType, fileName);

        const baseUrl = env.R2_PUBLIC_BASE_URL.replace(/\/+$/, '');
        const publicUrl = `${baseUrl}/${storagePath}`;

        try {
          const media = await callHoloFramRpc(env, 'worker_insert_media', {
            p_user_id: user.id,
            p_file_url: publicUrl,
            p_storage_path: storagePath,
            p_file_type: fileType,
            p_caption: caption,
            p_mime_type: contentType,
            p_file_size: uploadedBytes,
          });

          return jsonResponse({ media }, 201, corsHeaders);
        } catch (dbErr) {
          ctx.waitUntil(env.R2_BUCKET.delete(storagePath).catch(() => {}));
          throw dbErr;
        }
      }

      // -----------------------------------------------------------------------
      // PATCH /api/media/:id — Update caption
      // -----------------------------------------------------------------------
      const mediaMatch = pathname.match(/^\/api\/media\/([0-9a-f-]{36})$/i);
      if (mediaMatch && request.method === 'PATCH') {
        const mediaId = mediaMatch[1];
        const body = await request.json();
        const caption = typeof body.caption === 'string' ? body.caption.trim().slice(0, 300) : '';

        const media = await callHoloFramRpc(env, 'worker_update_media_caption', {
          p_user_id: user.id,
          p_media_id: mediaId,
          p_caption: caption,
        });

        return jsonResponse({ media }, 200, corsHeaders);
      }

      // -----------------------------------------------------------------------
      // DELETE /api/media/:id — Verify ownership in DB, delete DB row + R2 file
      // -----------------------------------------------------------------------
      if (mediaMatch && request.method === 'DELETE') {
        const mediaId = mediaMatch[1];

        const deleted = await callHoloFramRpc(env, 'worker_delete_media', {
          p_user_id: user.id,
          p_media_id: mediaId,
        });

        if (deleted?.storage_path && deleted.storage_path.startsWith(`${user.id}/`)) {
          await env.R2_BUCKET.delete(deleted.storage_path);
        }

        return jsonResponse({ deleted: true, id: mediaId, storage_path: deleted?.storage_path || null }, 200, corsHeaders);
      }

      return jsonResponse({ error: 'Not Found' }, 404, corsHeaders);
    } catch (err) {
      console.error(JSON.stringify({ event: 'worker_error', path: pathname, method: request.method, error: err.message }));
      const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
      return jsonResponse({ error: err.message || 'Internal Server Error' }, status, corsHeaders);
    }
  },
};
