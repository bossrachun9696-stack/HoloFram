-- ============================================================================
-- QR Memory Gallery (HoloFram) - Supabase Database, Storage & RLS Schema
-- วิธีใช้งาน: คัดลอกไฟล์นี้ทั้งหมดไปวางใน Supabase Dashboard > SQL Editor แล้วกด Run
-- ============================================================================

-- 1. เปิดใช้งาน Extension ที่จำเป็น (มีอยู่แล้วใน Supabase โดยปกติ)
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- 2. ตาราง profiles (ข้อมูลเจ้าของอัลบั้ม เชื่อมกับ auth.users)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.profiles (
  id            UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  username      TEXT NOT NULL UNIQUE,
  display_name  TEXT NOT NULL DEFAULT '',
  bio           TEXT NOT NULL DEFAULT '',
  avatar_url    TEXT NOT NULL DEFAULT '',
  accent_color  TEXT NOT NULL DEFAULT '#22d3ee',
  qr_caption    TEXT NOT NULL DEFAULT 'สแกนดูรูปและวิดีโอทั้งหมด',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- บังคับให้ username เป็นภาษาอังกฤษตัวเล็ก ตัวเลข _ หรือ - ความยาว 2-32 ตัวอักษร
  CONSTRAINT profiles_username_format CHECK (username ~ '^[a-z0-9_-]{2,32}$'),
  -- ตรวจสอบรูปแบบสี Hex (#rrggbb)
  CONSTRAINT profiles_accent_color_hex CHECK (accent_color ~ '^#[0-9A-Fa-f]{6}$')
);

-- ============================================================================
-- 3. ตาราง media (เก็บรูปภาพและวิดีโอของแต่ละยูเซอร์)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.media (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  file_url      TEXT NOT NULL,
  storage_path  TEXT,
  file_type     TEXT NOT NULL CHECK (file_type IN ('image', 'video')),
  caption       TEXT NOT NULL DEFAULT '',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Indexes สำหรับความเร็วในการโหลดแกลเลอรี (ครอบคลุม FK user_id + เรียงตามเวลาล่าสุด)
CREATE INDEX IF NOT EXISTS idx_media_user_id_created_at
  ON public.media (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_media_user_id_type
  ON public.media (user_id, file_type, created_at DESC);

-- ============================================================================
-- 4. ฟังก์ชันอัปเดต updated_at อัตโนมัติ และสร้างโปรไฟล์อัตโนมัติเมื่อสมัครสมาชิก
-- ============================================================================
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

-- Trigger สร้างแถวใน public.profiles อัตโนมัติจาก user metadata ตอนสมัครสมาชิก
-- (ช่วยให้รองรับทั้งกรณีเปิดและปิด Email Confirmation ใน Supabase Auth)
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_raw_username TEXT;
  v_clean_username TEXT;
  v_display_name TEXT;
BEGIN
  v_raw_username := lower(trim(COALESCE(NEW.raw_user_meta_data ->> 'username', '')));
  v_clean_username := regexp_replace(v_raw_username, '[^a-z0-9_-]', '', 'g');

  IF length(v_clean_username) < 2 THEN
    v_clean_username := 'user_' || substr(replace(NEW.id::text, '-', ''), 1, 8);
  ELSE
    v_clean_username := substr(v_clean_username, 1, 32);
  END IF;

  v_display_name := NULLIF(trim(COALESCE(NEW.raw_user_meta_data ->> 'display_name', '')), '');
  IF v_display_name IS NULL THEN
    v_display_name := v_clean_username;
  END IF;

  INSERT INTO public.profiles (id, username, display_name)
  VALUES (NEW.id, v_clean_username, v_display_name)
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
EXCEPTION
  WHEN unique_violation THEN
    -- กรณี username ชน ให้ต่อท้ายด้วยรหัสสั้นๆ เพื่อให้สมัครผ่านได้ไม่ติดขัด
    INSERT INTO public.profiles (id, username, display_name)
    VALUES (
      NEW.id,
      substr(v_clean_username, 1, 24) || '_' || substr(replace(NEW.id::text, '-', ''), 1, 6),
      v_display_name
    )
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$;

-- ปิดสิทธิ์การเรียกใช้ SECURITY DEFINER function โดยตรงจาก client
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- ============================================================================
-- 5. สิทธิ์การใช้งาน Data API (Grants) และ Row Level Security (RLS)
-- ============================================================================
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT ON public.profiles, public.media TO anon, authenticated;
GRANT INSERT, UPDATE ON public.profiles TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.media TO authenticated;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media ENABLE ROW LEVEL SECURITY;

-- ลบ policy เก่า (ถ้ามี) เพื่อให้รันซ้ำได้ปลอดภัย (Idempotent)
DROP POLICY IF EXISTS "Public profiles are viewable by everyone" ON public.profiles;
DROP POLICY IF EXISTS "Users can insert their own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can update their own profile" ON public.profiles;

DROP POLICY IF EXISTS "Public media are viewable by everyone" ON public.media;
DROP POLICY IF EXISTS "Users can insert their own media" ON public.media;
DROP POLICY IF EXISTS "Users can update their own media" ON public.media;
DROP POLICY IF EXISTS "Users can delete their own media" ON public.media;

-- RLS สำหรับตาราง profiles
CREATE POLICY "Public profiles are viewable by everyone"
  ON public.profiles
  FOR SELECT
  TO anon, authenticated
  USING (true);

CREATE POLICY "Users can insert their own profile"
  ON public.profiles
  FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT auth.uid()) = id);

CREATE POLICY "Users can update their own profile"
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING ((SELECT auth.uid()) = id)
  WITH CHECK ((SELECT auth.uid()) = id);

-- RLS สำหรับตาราง media
CREATE POLICY "Public media are viewable by everyone"
  ON public.media
  FOR SELECT
  TO anon, authenticated
  USING (true);

CREATE POLICY "Users can insert their own media"
  ON public.media
  FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT auth.uid()) = user_id);

CREATE POLICY "Users can update their own media"
  ON public.media
  FOR UPDATE
  TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

CREATE POLICY "Users can delete their own media"
  ON public.media
  FOR DELETE
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

-- ============================================================================
-- 6. Storage Bucket: memories (Public Read, แยกโฟลเดอร์ตาม user_id/)
-- ============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'memories',
  'memories',
  true,
  104857600, -- จำกัดขนาดสูงสุด 100 MB ต่อไฟล์ (รองรับวิดีโอความละเอียดสูง)
  ARRAY[
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'image/heic',
    'image/avif',
    'video/mp4',
    'video/webm',
    'video/quicktime'
  ]
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Storage RLS Policies บน storage.objects
DROP POLICY IF EXISTS "Public read access for memories bucket" ON storage.objects;
DROP POLICY IF EXISTS "Users can upload to their own folder in memories" ON storage.objects;
DROP POLICY IF EXISTS "Users can update their own files in memories" ON storage.objects;
DROP POLICY IF EXISTS "Users can delete their own files in memories" ON storage.objects;

-- ทุกคน (รวมคนสแกน QR ที่ไม่ล็อกอิน) สามารถดูรูป/วิดีโอใน bucket 'memories' ได้
CREATE POLICY "Public read access for memories bucket"
  ON storage.objects
  FOR SELECT
  TO anon, authenticated
  USING (bucket_id = 'memories');

-- เจ้าของล็อกอินแล้วอัปโหลดได้เฉพาะในโฟลเดอร์ {auth.uid()}/...
CREATE POLICY "Users can upload to their own folder in memories"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'memories'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );

-- เจ้าของสามารถเขียนทับ/อัปเดตไฟล์ (เช่น เปลี่ยนรูปโปรไฟล์ upsert) ได้เฉพาะในโฟลเดอร์ตัวเอง
CREATE POLICY "Users can update their own files in memories"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'memories'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  )
  WITH CHECK (
    bucket_id = 'memories'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );

-- เจ้าของลบไฟล์ได้เฉพาะในโฟลเดอร์ตัวเอง
CREATE POLICY "Users can delete their own files in memories"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'memories'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );
