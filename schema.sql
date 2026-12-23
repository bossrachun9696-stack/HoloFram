-- ============================================================================
-- QR Memory Gallery (HoloFram) - Supabase Database & RLS Schema
-- Architecture: DarkChat Auth SSO + HoloFram DB + Cloudflare Worker & R2 (100% Original Quality)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- 1. ตาราง profiles (เก็บ user_id จาก DarkChat Auth โดยไม่ผูก FK กับ auth.users ของ HoloFram)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.profiles (
  id                  UUID PRIMARY KEY,
  username            TEXT NOT NULL UNIQUE,
  display_name        TEXT NOT NULL DEFAULT '',
  bio                 TEXT NOT NULL DEFAULT '',
  avatar_url          TEXT NOT NULL DEFAULT '',
  avatar_storage_path TEXT,
  accent_color        TEXT NOT NULL DEFAULT '#22d3ee',
  qr_caption          TEXT NOT NULL DEFAULT 'สแกนดูรูปและวิดีโอทั้งหมด',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT profiles_username_format CHECK (username ~ '^[a-z0-9_-]{2,32}$'),
  CONSTRAINT profiles_accent_color_hex CHECK (accent_color ~ '^#[0-9A-Fa-f]{6}$')
);

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_id_fkey;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS avatar_storage_path TEXT;

-- ============================================================================
-- 2. ตาราง media (เก็บรูปภาพและวิดีโอคุณภาพเต็ม 100% บน Cloudflare R2)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.media (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  file_url         TEXT NOT NULL,
  storage_path     TEXT,
  file_type        TEXT NOT NULL CHECK (file_type IN ('image', 'video')),
  caption          TEXT NOT NULL DEFAULT '',
  mime_type        TEXT,
  file_size        BIGINT,
  storage_provider TEXT NOT NULL DEFAULT 'r2',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.media
  ADD COLUMN IF NOT EXISTS mime_type TEXT,
  ADD COLUMN IF NOT EXISTS file_size BIGINT,
  ADD COLUMN IF NOT EXISTS storage_provider TEXT NOT NULL DEFAULT 'r2';

CREATE INDEX IF NOT EXISTS idx_media_user_id_created_at
  ON public.media (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_media_user_id_type
  ON public.media (user_id, file_type, created_at DESC);

-- ============================================================================
-- 3. Trigger อัปเดต updated_at อัตโนมัติ (ลบ trigger เก่าบน auth.users)
-- ============================================================================
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
DROP FUNCTION IF EXISTS public.handle_new_user();

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 4. Grants & RLS (Public Read-Only; ทุกการเขียนข้อมูลผ่าน Cloudflare Worker เท่านั้น)
-- ============================================================================
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT ON public.profiles, public.media TO anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.profiles FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.media FROM anon, authenticated;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public profiles are viewable by everyone" ON public.profiles;
DROP POLICY IF EXISTS "Users can insert their own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can update their own profile" ON public.profiles;
DROP POLICY IF EXISTS "Public media are viewable by everyone" ON public.media;
DROP POLICY IF EXISTS "Users can insert their own media" ON public.media;
DROP POLICY IF EXISTS "Users can update their own media" ON public.media;
DROP POLICY IF EXISTS "Users can delete their own media" ON public.media;

CREATE POLICY "Public profiles are viewable by everyone"
  ON public.profiles
  FOR SELECT
  TO anon, authenticated
  USING (true);

CREATE POLICY "Public media are viewable by everyone"
  ON public.media
  FOR SELECT
  TO anon, authenticated
  USING (true);

-- ============================================================================
-- 5. Private Worker Secret & Scoped RPCs สำหรับ Cloudflare Worker
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS private.worker_config (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE private.worker_config FROM PUBLIC, anon, authenticated;

INSERT INTO private.worker_config (key, value)
VALUES ('worker_secret', encode(extensions.gen_random_bytes(32), 'hex'))
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION private.assert_worker_secret(p_secret TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_expected TEXT;
BEGIN
  IF p_secret IS NULL OR length(p_secret) < 32 THEN
    RAISE EXCEPTION 'Unauthorized worker request' USING ERRCODE = '42501';
  END IF;

  SELECT value INTO v_expected
  FROM private.worker_config
  WHERE key = 'worker_secret';

  IF v_expected IS NULL OR extensions.digest(p_secret, 'sha256') <> extensions.digest(v_expected, 'sha256') THEN
    RAISE EXCEPTION 'Unauthorized worker request' USING ERRCODE = '42501';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION private.assert_worker_secret(TEXT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.worker_ensure_profile(
  p_worker_secret TEXT,
  p_user_id UUID,
  p_username TEXT DEFAULT NULL,
  p_display_name TEXT DEFAULT NULL,
  p_avatar_url TEXT DEFAULT NULL
)
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_profile public.profiles;
  v_clean_username TEXT;
  v_display TEXT;
BEGIN
  PERFORM private.assert_worker_secret(p_worker_secret);

  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id;
  IF FOUND THEN
    RETURN v_profile;
  END IF;

  v_clean_username := regexp_replace(lower(trim(COALESCE(p_username, ''))), '[^a-z0-9_-]', '', 'g');
  IF length(v_clean_username) < 2 THEN
    v_clean_username := 'user_' || substr(replace(p_user_id::text, '-', ''), 1, 8);
  ELSE
    v_clean_username := substr(v_clean_username, 1, 32);
  END IF;

  v_display := NULLIF(trim(COALESCE(p_display_name, '')), '');
  IF v_display IS NULL THEN
    v_display := v_clean_username;
  END IF;

  BEGIN
    INSERT INTO public.profiles (id, username, display_name, avatar_url)
    VALUES (p_user_id, v_clean_username, v_display, COALESCE(p_avatar_url, ''))
    RETURNING * INTO v_profile;
  EXCEPTION
    WHEN unique_violation THEN
      INSERT INTO public.profiles (id, username, display_name, avatar_url)
      VALUES (
        p_user_id,
        substr(v_clean_username, 1, 24) || '_' || substr(replace(p_user_id::text, '-', ''), 1, 6),
        v_display,
        COALESCE(p_avatar_url, '')
      )
      ON CONFLICT (id) DO UPDATE SET updated_at = now()
      RETURNING * INTO v_profile;
  END;

  RETURN v_profile;
END;
$$;

CREATE OR REPLACE FUNCTION public.worker_update_profile(
  p_worker_secret TEXT,
  p_user_id UUID,
  p_username TEXT DEFAULT NULL,
  p_display_name TEXT DEFAULT NULL,
  p_bio TEXT DEFAULT NULL,
  p_avatar_url TEXT DEFAULT NULL,
  p_avatar_storage_path TEXT DEFAULT NULL,
  p_accent_color TEXT DEFAULT NULL,
  p_qr_caption TEXT DEFAULT NULL
)
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_profile public.profiles;
BEGIN
  PERFORM private.assert_worker_secret(p_worker_secret);

  UPDATE public.profiles
  SET
    username = COALESCE(NULLIF(lower(trim(p_username)), ''), username),
    display_name = COALESCE(p_display_name, display_name),
    bio = COALESCE(p_bio, bio),
    avatar_url = COALESCE(p_avatar_url, avatar_url),
    avatar_storage_path = COALESCE(p_avatar_storage_path, avatar_storage_path),
    accent_color = COALESCE(p_accent_color, accent_color),
    qr_caption = COALESCE(p_qr_caption, qr_caption)
  WHERE id = p_user_id
  RETURNING * INTO v_profile;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profile not found' USING ERRCODE = 'P0002';
  END IF;

  RETURN v_profile;
END;
$$;

CREATE OR REPLACE FUNCTION public.worker_insert_media(
  p_worker_secret TEXT,
  p_user_id UUID,
  p_file_url TEXT,
  p_storage_path TEXT,
  p_file_type TEXT,
  p_caption TEXT DEFAULT '',
  p_mime_type TEXT DEFAULT NULL,
  p_file_size BIGINT DEFAULT NULL
)
RETURNS public.media
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_media public.media;
BEGIN
  PERFORM private.assert_worker_secret(p_worker_secret);

  INSERT INTO public.media (user_id, file_url, storage_path, file_type, caption, mime_type, file_size, storage_provider)
  VALUES (p_user_id, p_file_url, p_storage_path, p_file_type, COALESCE(p_caption, ''), p_mime_type, p_file_size, 'r2')
  RETURNING * INTO v_media;

  RETURN v_media;
END;
$$;

CREATE OR REPLACE FUNCTION public.worker_update_media_caption(
  p_worker_secret TEXT,
  p_user_id UUID,
  p_media_id UUID,
  p_caption TEXT
)
RETURNS public.media
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_media public.media;
BEGIN
  PERFORM private.assert_worker_secret(p_worker_secret);

  UPDATE public.media
  SET caption = COALESCE(p_caption, '')
  WHERE id = p_media_id AND user_id = p_user_id
  RETURNING * INTO v_media;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Media not found or forbidden' USING ERRCODE = 'P0002';
  END IF;

  RETURN v_media;
END;
$$;

CREATE OR REPLACE FUNCTION public.worker_delete_media(
  p_worker_secret TEXT,
  p_user_id UUID,
  p_media_id UUID
)
RETURNS public.media
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_media public.media;
BEGIN
  PERFORM private.assert_worker_secret(p_worker_secret);

  DELETE FROM public.media
  WHERE id = p_media_id AND user_id = p_user_id
  RETURNING * INTO v_media;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Media not found or forbidden' USING ERRCODE = 'P0002';
  END IF;

  RETURN v_media;
END;
$$;

REVOKE ALL ON FUNCTION public.worker_ensure_profile(TEXT, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, authenticated;
REVOKE ALL ON FUNCTION public.worker_update_profile(TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, authenticated;
REVOKE ALL ON FUNCTION public.worker_insert_media(TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, BIGINT) FROM PUBLIC, authenticated;
REVOKE ALL ON FUNCTION public.worker_update_media_caption(TEXT, UUID, UUID, TEXT) FROM PUBLIC, authenticated;
REVOKE ALL ON FUNCTION public.worker_delete_media(TEXT, UUID, UUID) FROM PUBLIC, authenticated;

GRANT EXECUTE ON FUNCTION public.worker_ensure_profile(TEXT, UUID, TEXT, TEXT, TEXT) TO anon, service_role;
GRANT EXECUTE ON FUNCTION public.worker_update_profile(TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO anon, service_role;
GRANT EXECUTE ON FUNCTION public.worker_insert_media(TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, BIGINT) TO anon, service_role;
GRANT EXECUTE ON FUNCTION public.worker_update_media_caption(TEXT, UUID, UUID, TEXT) TO anon, service_role;
GRANT EXECUTE ON FUNCTION public.worker_delete_media(TEXT, UUID, UUID) TO anon, service_role;
