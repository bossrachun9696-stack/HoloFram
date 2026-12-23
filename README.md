# HoloFram — QR Memory Gallery (Infinite 3D Spatial Photo & Video Album)

เปลี่ยนกรอบรูปธรรมดาให้เป็นแกลเลอรีความทรงจำ 3 มิติส่วนตัวแบบ Multi-User ด้วย HTML/CSS/JS, Tailwind CSS, DarkChat SSO, Supabase และ Cloudflare Workers + R2 (เก็บไฟล์รูปและวิดีโอคุณภาพต้นฉบับ 100%)

## สถาปัตยกรรมระบบ
- **Authentication (SSO):** DarkChat Supabase Project (`https://ealxfgjuiwoewwxxyppu.supabase.co`)
- **Database:** HoloFram Supabase Project (`https://jberkejmqimcqwhspyqk.supabase.co`) — ตาราง `public.profiles` (ถอด FK `auth.users` เพื่อเก็บ DarkChat `user_id`) และ `public.media`
- **Media Storage (100% Original Quality):** Cloudflare R2 Bucket `holofram-memories` (APAC) • Public URL `https://pub-8f692663e1e741c7ba03abc30beada8b.r2.dev`
- **API Proxy:** Cloudflare Worker `holofram-api` (`https://holofram-api.bossrachun96.workers.dev`) ผูก R2 Bucket โดยตรง ตรวจ DarkChat JWT และอัปเดตฐานข้อมูล HoloFram

## โครงสร้างไฟล์
- `index.html` — หน้าเข้าสู่ระบบและสมัครสมาชิกด้วยบัญชี DarkChat
- `admin.html` — หน้าจัดการหลังบ้าน: แต่งโปรไฟล์, เปลี่ยนสีนีออน, อัปโหลดรูป/วิดีโอคุณภาพ 100% ขึ้น R2 (Bulk Upload พร้อมแถบความคืบหน้า) และสร้างการ์ด QR Code พร้อมปริ้นความละเอียดสูง (PNG 1200×1600)
- `gallery.html` — หน้าแกลเลอรีสาธารณะ (`gallery.html?u={username}`) ไม่ต้องล็อกอิน พร้อม Infinite 3D Spatial Canvas 60fps + Lightbox เต็มจอ + ดาวน์โหลดไฟล์ต้นฉบับ
- `schema.sql` — สคริปต์ฐานข้อมูล HoloFram (RLS + Private Worker Secret + Scoped RPCs)
- `worker/index.js` & `worker/wrangler.jsonc` — โค้ดและการตั้งค่า Cloudflare Worker (`holofram-api`)

## ลิงก์ใช้งานจริง
- หน้าเว็บหลัก (GitHub Pages): https://bossrachun9696-stack.github.io/HoloFram/
- หน้าแกลเลอรี 3D ตัวอย่าง: https://bossrachun9696-stack.github.io/HoloFram/gallery.html
